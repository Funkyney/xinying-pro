const base = require("./local-result-generation-order.cjs");

module.exports = {
  ...base,
  extraMetadata: { ...base.extraMetadata, xinyingPersonalResultScope: "confirmed-conversation-drafts-v1" },
  directories: { output: "test-results/pure-mcp-preview-20261207-personal-result-scope" },
  publish: null,
};
