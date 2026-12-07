const base = require("./local-image-portrait-scope.cjs");
module.exports = {
  ...base,
  extraMetadata: { ...base.extraMetadata, xinyingDockTabClose: "close-one-preserve-other-panes-v1" },
  directories: { output: "test-results/pure-mcp-preview-20261207-dock-tab-close" },
  publish: null,
};
