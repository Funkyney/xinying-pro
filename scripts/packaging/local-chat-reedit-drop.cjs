const base = require("./local-chat-reedit.cjs");

module.exports = {
  ...base,
  extraMetadata: { ...base.extraMetadata, xinyingChatReeditDrop: "owned-chat-original-private-edit-reference-v1" },
  directories: { output: "test-results/pure-mcp-preview-20261207-chat-reedit-drop" },
  publish: null,
};
