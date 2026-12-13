const base = require("../../package.json").build;
const suite = require("./local-ui-suite.cjs");

// Independent WINDOWS-ONLY Open Source UI acceptance identity. Reuse every
// proven Suite resource, exclusion, hook and the untouched isolation bootstrap.
// Use only ui-opensource-windows.mjs; never publish, install or replace production.
module.exports = {
  ...suite,
  appId: `${base.appId}.ui.opensource.validation`,
  productName: "心影Pro Open Source UI 验收版",
  directories: { ...suite.directories, output: "test-results/ui-opensource-20261213" },
  publish: null,
};
