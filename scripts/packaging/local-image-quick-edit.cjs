const base = require("./local-chat-reedit-drop.cjs");
module.exports = {
  ...base,
  extraMetadata: { ...base.extraMetadata, xinyingImageQuickEdit: "exact-original-preview-edit-v1" },
  directories: { output: "test-results/pure-mcp-preview-20261207-image-quick-edit" },
  publish: null,
};
