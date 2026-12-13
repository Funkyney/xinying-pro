const initial = require("./local-models-covers.cjs");

// Preserve the first acceptance package and its reports verbatim. The second
// candidate has a different executable/output identity and adjacent profile.
module.exports = {
  ...initial,
  appId: `${initial.appId}.r2`,
  productName: "心影Pro 模型与封面体验版 R2",
  extraMetadata: { ...initial.extraMetadata, xinyingModelsCoversRevision: "r2" },
  directories: { ...initial.directories, output: "test-results/ui-models-covers-20261214-r2" },
  publish: null,
};
