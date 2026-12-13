const path = require("node:path");
const base = require("../../package.json").build;

// Windows directory-only user acceptance app. Never install, replace or publish.
// Its own bootstrap establishes a new owned executable-adjacent profile before
// loading the real application. No source QA host or synthetic data is shipped.
// node scripts/packaging/ui-models-covers-windows.mjs --build (--publish never)
module.exports = {
  ...base,
  appId: `${base.appId}.models.covers.validation.20261214`,
  productName: "心影Pro 模型与封面体验版",
  extraMetadata: {
    ...base.extraMetadata,
    main: "scripts/packaging/models-covers-bootstrap.cjs",
    xinyingLocalPreview: "pure-mcp-local-v1",
    xinyingModelsCoversValidation: "models-covers-20261214",
  },
  files: [...base.files, "scripts/packaging/models-covers-bootstrap.cjs"],
  // Retain production declarations for audit only. This bootstrap deliberately
  // rejects non-Windows; no macOS package is built or claimed accepted here.
  mac: { ...base.mac, files: [...(base.mac?.files ?? base.files), "scripts/packaging/models-covers-bootstrap.cjs"] },
  directories: { ...base.directories, output: "test-results/ui-models-covers-20261214" },
  electronDist: path.resolve(__dirname, "../../node_modules/electron/dist"),
  npmRebuild: false,
  win: { ...base.win, signAndEditExecutable: false },
  publish: null,
};
