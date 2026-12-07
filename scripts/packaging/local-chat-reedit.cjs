const base = require("./local-image-details.cjs");

module.exports = {
  ...base,
  extraMetadata: { ...base.extraMetadata, xinyingChatReedit: "owned-image-result-shared-editor-v1" },
  directories: { output: "test-results/pure-mcp-preview-20261207-chat-reedit" },
  publish: null,
};
