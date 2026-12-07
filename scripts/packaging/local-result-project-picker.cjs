const base = require("./local-personal-result-scope.cjs");

module.exports = {
  ...base,
  extraMetadata: { ...base.extraMetadata, xinyingResultProjectPicker: "official-project-read-only-scope-v1" },
  directories: { output: "test-results/pure-mcp-preview-20261207-result-project-picker" },
  publish: null,
};
