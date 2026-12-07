const base = require("./local-composer-compact.cjs");

module.exports = {
  ...base,
  extraMetadata: { ...base.extraMetadata, xinyingChatReceipt: "exact-task-diagnostic-v1" },
  directories: { output: "test-results/pure-mcp-preview-20261206-chat-receipt" },
  publish: null,
};
