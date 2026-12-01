const path = require("node:path");
module.exports = async context => {
  const { verifyAiMediaBundle, aiMediaPackagingTarget } = require(path.join(context.packager.projectDir, "dist-electron/main/ai/media-binaries.js"));
  const target = aiMediaPackagingTarget(context.electronPlatformName, context.arch);
  const resources = context.electronPlatformName === "darwin"
    ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, "Contents/Resources")
    : path.join(context.appOutDir, "resources");
  // Check the actual copied resources before signing/installer creation. Signing
  // legitimately changes Mach-O bytes, so this is not a post-sign hash claim.
  await verifyAiMediaBundle(path.join(resources, "media-tools"), target);
};
