const base = require("./local-result-project-picker.cjs");

module.exports = {
  ...base,
  extraMetadata: { ...base.extraMetadata, xinyingTeamResultQuality: "official-original-source-v1" },
  directories: { output: "test-results/pure-mcp-preview-20261207-team-result-quality" },
  publish: null,
};
