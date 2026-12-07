const base = require("./local-portrait-feedback.cjs");

module.exports = {
  ...base,
  extraMetadata: { ...base.extraMetadata, xinyingChatAttachments: "documents-and-mcp-delivery-v1" },
  directories: { output: "test-results/pure-mcp-preview-20261206-chat-attachments" },
  publish: null,
};
