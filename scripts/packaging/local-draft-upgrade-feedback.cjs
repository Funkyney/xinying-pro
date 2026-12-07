const base = require("./local-project-result-reedit.cjs");

module.exports = {
  ...base,
  extraMetadata: { ...base.extraMetadata, xinyingDraftUpgradeFeedback: "durable-source-status-v1" },
  directories: { output: "test-results/pure-mcp-preview-20261207-draft-upgrade-feedback" },
  publish: null,
};
