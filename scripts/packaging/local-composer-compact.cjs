const base = require("./local-chat-quick.cjs");

module.exports = {
  ...base,
  extraMetadata: { ...base.extraMetadata, xinyingCompactComposer: "single-toolbar-v1" },
  directories: { output: "test-results/pure-mcp-preview-20261206-composer-compact" },
  publish: null,
};
