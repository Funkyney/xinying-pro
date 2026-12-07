const base = require("./local-job-identity.cjs");

module.exports = {
  ...base,
  extraMetadata: { ...base.extraMetadata, xinyingPlanRepeat: "explicit-human-repeat-durable-predecessor-v1" },
  directories: { output: "test-results/pure-mcp-preview-20261206-plan-repeat" },
  publish: null,
};
