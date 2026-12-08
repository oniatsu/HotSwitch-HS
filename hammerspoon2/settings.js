const letters = "sadfjklewcmpghiortunvbqxyz";
const defaults = [...letters, ..."1234567890", ...letters.toUpperCase()];
const symbols = [
    ...[..."!\"#$%&'()"].map((symbol, index) => [["shift"], String(index + 1), symbol]),
    [[], 24, "^"], [["shift"], 27, "="], [["shift"], 24, "~"],
    [[], 33, "@"], [["shift"], 33, "`"], [[], 41, ";"], [[], 39, ":"],
    [["shift"], 41, "+"], [["shift"], 39, "*"], [["shift"], 30, "{"],
    [["shift"], 42, "}"], [["shift"], 47, ">"], [["shift"], 44, "?"], [[], 94, "_"],
];
const keys = [
    [..."abcdefghijklmnopqrstuvwxyz1234567890-[]./"].map(key => [[], key, key]),
    [..."abcdefghijklmnopqrstuvwxyz"].map(key => [["shift"], key, key.toUpperCase()]),
].flat();

function validate(value) {
    const supported = new Set([...keys, ...symbols].map(binding => binding[2]));
    const apps = new Set();
    const assigned = new Set();
    if (!Array.isArray(value)) throw new Error("Expected an array of app assignments");
    for (const entry of value) {
        if (!entry || typeof entry.app !== "string" || !entry.app ||
            apps.has(entry.app) || !Array.isArray(entry.keys)) {
            throw new Error("Invalid or duplicate app assignment");
        }
        apps.add(entry.app);
        for (const key of entry.keys) {
            if (!supported.has(key) || assigned.has(key)) {
                throw new Error("Invalid or duplicate assigned key: " + key);
            }
            assigned.add(key);
        }
    }
    return value;
}

function assign(windows, settings, automatic) {
    const registered = new Map(settings.map(entry => [entry.app, entry.keys.slice()]));
    const reserved = new Set(settings.flatMap(entry => entry.keys));
    const available = [...new Set(automatic)].filter(key => !reserved.has(key));
    return new Map(windows.map(window => {
        const key = registered.get(window.application.bundleID)?.shift();
        return [window.id, { key: key ?? available.shift(), registered: key !== undefined }];
    }));
}

module.exports = { assign, defaults, keys, symbols, validate };
