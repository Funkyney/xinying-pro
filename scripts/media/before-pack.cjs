const path = require("node:path");
module.exports = async context => {
  const { verifyAiMediaBundle, aiMediaPackagingTarget } = require(path.join(context.packager.projectDir, "dist-electron/main/ai/media-binaries.js"));
  const target = aiMediaPackagingTarget(context.electronPlatformName, context.arch);
  await verifyAiMediaBundle(path.join(context.packager.projectDir, "vendor/media-tools"), target);
};
