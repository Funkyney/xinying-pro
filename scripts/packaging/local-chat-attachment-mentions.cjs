const base = require("./local-website-history-position.cjs");

// Local-only package. Keep the running package and preview profile intact.
module.exports = {
  ...base,
  extraMetadata: {
    ...base.extraMetadata,
    xinyingChatAttachmentMentions: "compact-media-keyboard-mentions-v1",
    xinyingConversationSidebarDensity: "tall-list-collapsible-website-history-v1",
  },
  directories: { output: "test-results/pure-mcp-preview-20261207-chat-attachment-mentions" },
  publish: null,
};
