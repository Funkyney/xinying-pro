const base = require("./local-portrait-directory-identity.cjs");

module.exports = {
  ...base,
  extraMetadata: { ...base.extraMetadata, xinyingProjectResultReedit: "official-material-snapshot-v1" },
  directories: { output: "test-results/pure-mcp-preview-20261207-project-result-reedit" },
  publish: null,
};
