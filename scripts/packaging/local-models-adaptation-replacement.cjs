const normal = require("./local-models-covers-replacement.cjs");

// Normal production identity/main/resources, never an isolation bootstrap.
// The earlier candidate and its reports remain untouched. Build/verify only;
// authorized installation has separate inventory, backup and process guards.
module.exports = {
  ...normal,
  directories: { ...normal.directories, output: "test-results/local-models-adaptation-replacement-20261214" },
  publish: null,
};
