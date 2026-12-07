const base = require("./local-pure-mcp.cjs");

// Separate output: never overwrite a running preview or stable installation.
module.exports = {
  ...base,
  directories: { output: "test-results/pure-mcp-preview-20261203-domestic-mov" },
  win: { ...base.win, signAndEditExecutable: false },
  publish: null,
};
