// Migration in progress. Real-app testing on macOS 27 is pending.
// See doc/migration-hammerspoon2.md for the verification checklist.

const { assign, defaults, keys, symbols, validate } = require("./settings.js");

const SETTINGS = "hotswitch-hs";
const PREFERENCES = "hotswitch-hs-display";
const FINDER = "com.apple.finder";
const readSettings = () => hs.userdefaults.get(SETTINGS) ?? [];
const readPreferences = () => hs.userdefaults.get(PREFERENCES) ?? {};
let preferences;
let automatic = defaults;
let allSpaces = false;
let japanese = false;
let extraModifiers = false;
let logLevel = "nothing";
let session;
let filter;

function windows(order) {
    filter ??= (allSpaces ? hs.windowfilter.defaultFilter : hs.windowfilter.currentSpaceFilter).duplicate();
    filter.sortOrder = order;
    const result = [];
    let insertedFinder = false;
    for (const window of filter.windows()) {
        if (!window.application || window.id <= 0) continue;
        if (window.application.bundleID === FINDER) {
            if (!insertedFinder) {
                insertedFinder = true;
                result.push(...window.application.allWindows
                    .filter(item => item.id > 0 && item.subrole === "AXStandardWindow")
                    .sort((a, b) => a.id - b.id));
            }
        } else if (!["AXUnknown", "AXSystemDialog", "AXFloatingWindow", ""].includes(window.subrole) &&
                   !(window.subrole === "AXDialog" && !window.title)) {
            result.push(window);
        }
    }
    return result;
}

function focus(window) {
    if (!window) return;
    try {
        const current = window.application?.allWindows.find(item => item.id === window.id);
        if (!current || current.pid !== window.pid) return;
        if (current.application.bundleID === FINDER || !current.isStandard) {
            current.raise();
            current.application.activate(true);
        } else {
            current.focus();
        }
    } catch (error) {
        if (logLevel !== "nothing") console.warn(String(error));
    }
}

function finish(target) {
    const closing = session;
    session = undefined;
    if (closing) {
        closing.timer?.stop();
        if (closing.tap) hs.eventtap.removeWatcher(closing.tap);
        if (closing.onActivate) hs.application.off("didActivate", closing.onActivate);
        closing.modal?.destroy();
        closing.canvas?.destroy();
    }
    focus(target);
}

function render() {
    const active = session;
    const display = preferences ??= readPreferences();
    const screen = display.primary ? hs.screen.primary() : hs.screen.main();
    if (!screen) return;
    const frame = screen.frame;
    const width = Math.min(display.appName ? 300 : 520, frame.w);
    const rowHeight = 28;
    const count = Math.min(active.list.length, Math.max(1, Math.floor((frame.h - 44) / rowHeight)));
    const height = count * rowHeight + 36;
    const first = Math.min(Math.max(0, active.index - Math.floor(count / 2)), active.list.length - count);
    const bounds = { x: frame.x + (frame.w - width) / 2, y: frame.y + (frame.h - height) / 2, w: width, h: height };
    const white = { red: 1, green: 1, blue: 1, alpha: 1 };
    const elements = [
        { type: "rectangle", action: "fill", roundedRectRadii: 10,
            fillColor: { red: 0.09, green: 0.09, blue: 0.11, alpha: 0.96 } },
        { type: "text", text: active.message || (active.registering ? "Press a key to assign it" : "Tab to select  ·  Space to assign  ·  Esc to close"),
            textColor: white, textSize: 12, frame: { x: 12, y: 8, w: width - 24, h: 23 } },
    ];
    const totals = new Map();
    for (const window of active.list) {
        const pid = window.pid;
        totals.set(pid, (totals.get(pid) ?? 0) + 1);
    }
    active.list.slice(first, first + count).forEach((window, offset) => {
        const y = 32 + offset * rowHeight;
        const index = first + offset;
        if (index === active.index) {
            elements.push({ type: "rectangle", action: "fill", roundedRectRadii: 5,
                fillColor: { red: 0.19, green: 0.38, blue: 0.71, alpha: 1 },
                frame: { x: 6, y, w: width - 12, h: rowHeight } });
        }
        const assignment = active.assignments.get(window.id);
        const app = window.application;
        const title = display.titles?.[app.bundleID] ??
            (display.appName || totals.get(window.pid) === 1 ? app.name : window.title || app.name);
        elements.push(
            { type: "text", text: assignment?.key ?? "", textColor: white, textSize: 14,
                frame: { x: 14, y: y + 4, w: 25, h: 22 } },
            { type: "text", text: title ?? "", textColor: white, textSize: 14,
                textLineBreak: "truncateTail", frame: { x: 46, y: y + 4, w: width - 60, h: 22 } },
        );
    });
    if (!active.canvas) {
        active.canvas = hs.canvas.create(bounds);
        active.canvas.levelValue(hs.canvas.windowLevels.overlay);
        active.canvas.canvasMouseEvents(false, true, false, false);
        active.canvas.mouseCallback((_canvas, message, _id, _x, y) => {
            const row = Math.floor((y - 32) / rowHeight);
            if (message === "mouseUp" && row >= 0 && row < active.visibleCount) {
                finish(active.list[active.firstVisible + row]);
            }
        });
    }
    active.firstVisible = first;
    active.visibleCount = count;
    active.canvas.setFrame(bounds);
    active.canvas.replaceElements(elements);
    active.canvas.show();
}

function updateRegistration(key) {
    const active = session;
    const window = active.list[active.index];
    const bundle = window.application.bundleID;
    if (!bundle) return;
    const current = active.assignments.get(window.id);
    const settings = readSettings();
    if (key && settings.some(entry => entry.keys.includes(key)) && current?.key !== key) {
        active.message = "That key is already assigned";
        render();
        return;
    }
    const entry = settings.find(item => item.app === bundle) ?? { app: bundle, keys: [] };
    if (!settings.includes(entry)) settings.push(entry);
    if (current?.registered) {
        const index = entry.keys.indexOf(current.key);
        if (index !== -1) entry.keys.splice(index, 1, ...(key ? [key] : []));
    } else if (key) {
        entry.keys.push(key);
    }
    hs.userdefaults.set(SETTINGS, settings.filter(item => item.keys.length));
    active.assignments = assign(active.created, readSettings(), automatic);
    active.registering = false;
    active.message = "";
    render();
}

function move(delta) {
    const count = session.list.length;
    session.index = (session.index + delta + count) % count;
    session.message = "";
    if (session.canvas) render();
}

function start(cycling) {
    const list = windows("focusedLast");
    if (!list.length) return false;
    const created = windows("created");
    const active = { list, created, index: 0, cycling, assignments: assign(created, readSettings(), automatic) };
    session = active;
    try {
        const modal = active.modal = hs.hotkey.createModal([], null);
        const bind = (mods, key, action, repeat = null) => modal.bind(mods, key, action, null, repeat);
        bind([], "escape", () => finish());
        bind([], "return", () => finish(active.list[active.index]));
        bind([], "space", () => { active.registering = !active.registering; active.message = ""; render(); });
        bind([], "delete", () => updateRegistration());
        for (const [mods, key, delta] of [[[], "tab", 1], [["shift"], "tab", -1], [[], "down", 1], [[], "up", -1]]) {
            const step = () => move(delta);
            bind(mods, key, step, step);
        }
        for (const [mods, key, character] of japanese ? [...keys, ...symbols] : keys) {
            const action = () => {
                if (active.registering) return updateRegistration(character);
                const target = active.list.find(window => active.assignments.get(window.id)?.key === character);
                if (target) finish(target);
            };
            bind(mods, key, action);
            if (extraModifiers) bind([...mods, "alt", "cmd", "ctrl"], key, action);
        }
        modal.enter();
        active.onActivate = () => finish();
        hs.application.on("didActivate", active.onActivate);
        if (cycling) active.timer = hs.timer.doAfter(0.05, render);
        else render();
        return true;
    } catch (error) {
        finish();
        throw error;
    }
}

function togglePanel() {
    if (session) finish();
    else start(false);
}

function cycle(delta) {
    if (session && !session.cycling) finish();
    if (session || start(true)) move(delta);
}

function commitCycle() {
    if (session?.cycling) finish(session.list[session.index]);
}

function cycleWithModifier(modifiers, key) {
    const aliases = { command: "cmd", option: "alt", control: "ctrl", "⌘": "cmd", "⌥": "alt", "⌃": "ctrl", "⇧": "shift" };
    const mods = modifiers.map(mod => aliases[mod] ?? mod);
    const flags = hs.eventtap.modifierFlags;
    const mask = mods.filter(mod => mod !== "shift").reduce((bits, mod) => bits | flags[mod], 0);
    const keyCode = typeof key === "number" ? key : hs.keycodes.map[key];
    if (!mask || keyCode == null) throw new Error("Cycling requires a non-Shift modifier and a valid key");
    cycle(mods.includes("shift") ? -1 : 1);
    if (!session || session.tap) return;
    const { eventTypes, emit, consume } = hs.eventtap;
    try {
        session.tap = hs.eventtap.addWatcher([eventTypes.flagsChanged, eventTypes.keyDown], event => {
            if (event.code === eventTypes.flagsChanged && !(event.rawFlags & mask)) {
                commitCycle();
            } else if (event.code === eventTypes.keyDown && (event.rawFlags & mask)) {
                const shifted = Boolean(event.rawFlags & flags.shift);
                if (event.keyCode === keyCode) {
                    move(shifted ? -1 : 1);
                    return consume;
                }
                const binding = (japanese ? [...keys, ...symbols] : keys).find(([mods, key]) =>
                    mods.includes("shift") === shifted &&
                    (typeof key === "number" ? key : hs.keycodes.map[key]) === event.keyCode);
                if (binding) {
                    const target = session.list.find(window => session.assignments.get(window.id)?.key === binding[2]);
                    if (target) {
                        finish(target);
                        return consume;
                    }
                }
            }
            return emit;
        });
        session.tap.start();
    } catch (error) {
        finish();
        throw error;
    }
}

function setDisplay(update) {
    preferences = { ...(preferences ?? readPreferences()), ...update };
    hs.userdefaults.set(PREFERENCES, preferences);
}

module.exports = {
    togglePanel,
    openOrClose: togglePanel,
    cycleWithModifier,
    cycleNext: () => cycle(1),
    cyclePrevious: () => cycle(-1),
    commitCycle,
    switchToNextWindow: () => focus(windows("focusedLast")[1]),
    switchToPreviousWindow: () => focus(windows("focusedLast").at(-1)),
    setAutoGeneratedKeys: values => { automatic = values.slice(); },
    enableAllSpaceWindows: () => { allSpaces = true; filter = undefined; },
    addJapaneseKeyboardLayoutSymbolKeys: () => { japanese = true; },
    setPanelToAlwaysShowOnPrimaryScreen: () => setDisplay({ primary: true }),
    setPanelToAlwaysShowAppName: () => setDisplay({ appName: true }),
    setCustomAppTitle: (bundle, title) => setDisplay({ titles: { ...(preferences ?? readPreferences()).titles, [bundle]: title } }),
    clearSettings: () => hs.userdefaults.clear(SETTINGS),
    clearPreferences: () => { hs.userdefaults.clear(PREFERENCES); preferences = undefined; },
    addKeyModifier: () => { extraModifiers = true; },
    setLogLevel: level => { logLevel = level; },
    importSettings: value => hs.userdefaults.set(SETTINGS, validate(typeof value === "string" ? JSON.parse(value) : value)),
    stop: () => finish(),
};
