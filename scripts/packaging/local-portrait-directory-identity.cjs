const base = require("./local-explicit-generation-retry.cjs");

// Keep the current running package intact and reuse its isolated preview profile only on an authorized switch.
module.exports = {
  ...base,
  extraMetadata: {
    ...base.extraMetadata,
    xinyingPortraitDirectoryIdentity: "verified-filesystem-identity-v1",
  },
  directories: { output: "test-results/pure-mcp-preview-20261207-portrait-directory-identity" },
  publish: null,
};
