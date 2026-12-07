const base = require("./local-result-dimensions-tree.cjs");

module.exports = {
  ...base,
  extraMetadata: { ...base.extraMetadata, xinyingImageDetails: "explicit-original-modal-wheel-pan-v1" },
  directories: { output: "test-results/pure-mcp-preview-20261207-image-details" },
  publish: null,
};
