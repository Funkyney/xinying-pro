const base = require("./local-pure-mcp.cjs");
module.exports = {
  ...base,
  directories: { output: "test-results/pure-mcp-preview-20261206-conversation-feedback" },
  win: { ...base.win, signAndEditExecutable: false },
  publish: null,
};
