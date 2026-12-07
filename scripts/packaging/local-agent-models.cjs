const base = require("./local-chat-receipt.cjs");

module.exports = {
  ...base,
  extraMetadata: { ...base.extraMetadata, xinyingAgentModels: "single-agent-human-model-lock-v1" },
  directories: { output: "test-results/pure-mcp-preview-20261206-agent-models" },
  publish: null,
};
