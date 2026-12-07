const base = require("../../package.json").build;

// Directory-only local build. Keep 1.0.0, but NEVER share app identity, profile,
// updater channel or global Codex integration with the installed stable app.
module.exports = {
  ...base,
  appId: `${base.appId}.puremcp.localpreview`,
  productName: "心影Pro MCP 体验版",
  extraMetadata: { xinyingLocalPreview: "pure-mcp-local-v1" },
  directories: { output: "test-results/pure-mcp-preview-20261202-isolated" },
  publish: null,
};
