const base = require("./local-pure-mcp.cjs");

module.exports = {
  ...base,
  directories: { output: "test-results/pure-mcp-preview-20261204-conversation-management" },
  win: { ...base.win, signAndEditExecutable: false },
  publish: null,
};
