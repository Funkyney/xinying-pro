const base = require("./local-conversation-safe-feedback.cjs");

module.exports = {
  ...base,
  extraMetadata: { ...base.extraMetadata, xinyingPortraitReviewFeedback: "pending-receipt-v1" },
  directories: { output: "test-results/pure-mcp-preview-20261206-portrait-feedback" },
  publish: null,
};
