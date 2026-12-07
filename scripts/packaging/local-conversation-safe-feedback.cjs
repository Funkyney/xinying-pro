const base = require("./local-conversation-resume.cjs");

module.exports = {
  ...base,
  extraMetadata: {
    ...base.extraMetadata,
    xinyingConversationSafety: "uncertain-target-v1",
  },
  directories: { output: "test-results/pure-mcp-preview-20261206-conversation-safe-feedback" },
  publish: null,
};
