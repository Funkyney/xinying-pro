const base = require("./local-portrait-image-dimensions.cjs");

// A new local package using the same isolated preview profile; preserve the old build.
module.exports = {
  ...base,
  extraMetadata: {
    ...base.extraMetadata,
    xinyingExplicitGenerationRetry: "independent-human-batch-v1",
  },
  directories: { output: "test-results/pure-mcp-preview-20261207-explicit-generation-retry" },
  publish: null,
};
