const base = require("./local-draft-upgrade-feedback.cjs");

module.exports = {
  ...base,
  extraMetadata: { ...base.extraMetadata, xinyingProjectMaterialLookup: "exact-id-in-project-window-v1" },
  directories: { output: "test-results/pure-mcp-preview-20261207-project-material-lookup" },
  publish: null,
};
