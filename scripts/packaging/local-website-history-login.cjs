const base = require("./local-stability-fixes.cjs");

// Keep the previous running package intact and reuse the isolated preview profile.
module.exports = {
  ...base,
  extraMetadata: {
    ...base.extraMetadata,
    xinyingWebsiteHistoryLogin: "verified-login-auto-refresh-v1",
  },
  directories: { output: "test-results/pure-mcp-preview-20261207-website-history-login" },
  publish: null,
};
