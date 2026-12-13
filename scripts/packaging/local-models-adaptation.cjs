const initial = require("./local-models-covers.cjs");

// Independent acceptance candidate for the declaration-driven model adapter.
// No installation, production-profile migration or publishing is performed.
module.exports = {
  ...initial,
  appId: `${initial.appId}.models-adaptation`,
  productName: "心影Pro 模型适配隔离验收",
  extraMetadata: { ...initial.extraMetadata, xinyingModelsCoversRevision: "models-adaptation" },
  directories: { ...initial.directories, output: "test-results/models-adaptation-20261214" },
  publish: null,
};
