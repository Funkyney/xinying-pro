const base = require("./local-dock-tab-close.cjs");

// Local directory-only candidate; preserve the isolated preview identity.
module.exports = {
  ...base,
  extraMetadata: {
    ...base.extraMetadata,
    xinyingProductStability: "ordered-reuse-archived-snapshots-markdown-resizable-v1",
  },
  directories: { output: "test-results/pure-mcp-preview-20261207-stability-fixes" },
  publish: null,
};
