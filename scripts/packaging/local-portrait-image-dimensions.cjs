const base = require("./local-chat-attachment-mentions.cjs");

// New local directory, same isolated preview profile; retain the prior build.
module.exports = {
  ...base,
  extraMetadata: {
    ...base.extraMetadata,
    xinyingPortraitImageDimensions: "original-preserving-upload-copy-v1",
  },
  directories: { output: "test-results/pure-mcp-preview-20261207-portrait-image-dimensions" },
  publish: null,
};
