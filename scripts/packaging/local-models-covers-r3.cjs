const initial = require("./local-models-covers.cjs");

// A third, independent local acceptance candidate. Preserve the initial/R2
// packages and their owned profiles; never install, replace or publish.
module.exports = {
  ...initial,
  appId: `${initial.appId}.r3`,
  productName: "心影Pro 封面动效验收 R3",
  extraMetadata: { ...initial.extraMetadata, xinyingModelsCoversRevision: "r3" },
  directories: { ...initial.directories, output: "test-results/ui-models-covers-20261214-r3" },
  publish: null,
};
