const base = require("./local-pure-mcp.cjs");
module.exports = {
  ...base,
  extraMetadata: { ...base.extraMetadata, xinyingConversationResume: "exact-ref-v1" },
  directories: { output: "test-results/pure-mcp-preview-20261206-conversation-resume" },
  win: { ...base.win, signAndEditExecutable: false },
  publish: null,
};
