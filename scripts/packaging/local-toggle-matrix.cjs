const base = require("./local-pure-mcp.cjs");

// New directory only: never overwrite a running preview or stable installation.
module.exports = {
  ...base,
  directories: { output: "test-results/pure-mcp-preview-20261203-toggle-matrix" },
  win: { ...base.win, signAndEditExecutable: false },
  publish: null,
};
