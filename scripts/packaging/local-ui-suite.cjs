const base = require("../../package.json").build;
const isolated = require("./local-ui-liquid.cjs");

// Separate WINDOWS-ONLY acceptance identity/output. Reuse the tested bootstrap,
// complete production resources, exclusions and before/afterPack hooks verbatim.
// Run only through ui-suite-windows.mjs --build after visual acceptance:
// npm exec --offline -- electron-builder --win --x64 --dir --config scripts/packaging/local-ui-suite.cjs --publish never
module.exports = {
  ...isolated,
  appId: `${base.appId}.ui.suite.validation`,
  productName: "心影Pro Suite UI 验收版",
  directories: { ...isolated.directories, output: "test-results/ui-suite-20261213" },
  publish: null,
};
