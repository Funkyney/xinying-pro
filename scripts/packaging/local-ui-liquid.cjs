const path = require("node:path");
const base = require("../../package.json").build;

// WINDOWS-ONLY acceptance build. The preserved mac declarations below are not
// an approved macOS build: its executable-adjacent profile is inside .app and
// requires a separate writable-location/signature design and native review.
// A directory-only acceptance command (never an install or a release):
// npx electron-builder --win --dir --config scripts/packaging/local-ui-liquid.cjs --publish never
// Keep every production runtime, resource, exclusion and verification hook.
module.exports = {
  ...base,
  appId: `${base.appId}.ui.liquid.validation`,
  productName: "心影Pro UI 验收版",
  extraMetadata: {
    ...base.extraMetadata,
    main: "scripts/packaging/ui-liquid-bootstrap.cjs",
    xinyingLocalPreview: "pure-mcp-local-v1",
  },
  files: [...base.files, "scripts/packaging/ui-liquid-bootstrap.cjs"],
  mac: {
    ...base.mac,
    files: [...(base.mac?.files ?? base.files), "scripts/packaging/ui-liquid-bootstrap.cjs"],
  },
  directories: { ...base.directories, output: "test-results/ui-liquid-20261213" },
  electronDist: path.resolve(__dirname, "../../node_modules/electron/dist"),
  npmRebuild: false,
  win: { ...base.win, signAndEditExecutable: false },
  publish: null,
};
