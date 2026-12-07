const base = require("./local-aspect-receipt.cjs");

module.exports = {
  ...base,
  extraMetadata: { ...base.extraMetadata, xinyingJobIdentity: "frozen-task-type-and-origin-v1" },
  directories: { output: "test-results/pure-mcp-preview-20261206-job-identity" },
  publish: null,
};
