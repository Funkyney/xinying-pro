const base = require("./local-image-quick-edit.cjs");
module.exports = {
  ...base,
  extraMetadata: { ...base.extraMetadata, xinyingImagePortraitScope: "native-image-reference-not-video-portrait-v1" },
  directories: { output: "test-results/pure-mcp-preview-20261207-image-portrait-scope" },
  publish: null,
};
