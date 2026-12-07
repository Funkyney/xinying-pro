const base = require("./local-chat-references.cjs");

module.exports = {
  ...base,
  extraMetadata: { ...base.extraMetadata, xinyingChatQuickGeneration: "direct-mcp-modes-v1" },
  directories: { output: "test-results/pure-mcp-preview-20261206-chat-quick" },
  publish: null,
};
