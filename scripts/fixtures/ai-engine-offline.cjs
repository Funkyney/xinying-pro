// Verification child only: any unexpected download fails, never reaching the
// network. Do not load this fixture in a production app or build command.
globalThis.fetch = async () => { throw new Error("Offline engine probe refused an unexpected network request"); };
