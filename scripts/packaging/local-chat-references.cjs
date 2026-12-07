const base = require("./local-chat-attachments.cjs");

module.exports = {
  ...base,
  extraMetadata: { ...base.extraMetadata, xinyingChatImageReferences: "original-drag-ordered-v1" },
  directories: { output: "test-results/pure-mcp-preview-20261206-chat-references" },
  publish: null,
};
