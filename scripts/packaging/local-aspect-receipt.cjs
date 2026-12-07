const base = require("./local-agent-models.cjs");

module.exports = {
  ...base,
  extraMetadata: { ...base.extraMetadata, xinyingAspectReceipt: "exact-ratio-terminal-task-review-v1" },
  directories: { output: "test-results/pure-mcp-preview-20261206-aspect-receipt" },
  publish: null,
};
