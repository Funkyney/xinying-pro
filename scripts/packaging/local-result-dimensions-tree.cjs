const base = require("./local-plan-repeat.cjs");

module.exports = {
  ...base,
  extraMetadata: { ...base.extraMetadata, xinyingResultDimensionsTree: "original-image-pixels-and-scoped-conversation-tree-v1" },
  directories: { output: "test-results/pure-mcp-preview-20261206-result-dimensions-tree" },
  publish: null,
};
