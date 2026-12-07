const base = require("./local-website-history-login.cjs");

// Directory-only local update; retain the previous package and preview identity.
module.exports = {
  ...base,
  extraMetadata: {
    ...base.extraMetadata,
    xinyingWebsiteHistoryPosition: "below-mcp-independent-collapse-v1",
  },
  directories: { output: "test-results/pure-mcp-preview-20261207-website-history-position" },
  publish: null,
};
