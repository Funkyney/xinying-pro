const base = require("./local-project-material-lookup.cjs");

module.exports = {
  ...base,
  extraMetadata: { ...base.extraMetadata, xinyingResultGenerationOrder: "exact-local-metadata-official-sequence-v1" },
  directories: { output: "test-results/pure-mcp-preview-20261207-result-generation-order" },
  publish: null,
};
