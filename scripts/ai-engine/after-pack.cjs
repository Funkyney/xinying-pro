const path = require("node:path");
module.exports = async context => {
  if (context.electronPlatformName !== "darwin") return;
  const { verifyResources } = require("./bundle.cjs");
  // electron-builder invokes this for each slice and the final universal app,
  // before signing. Never compare pre-sign source hashes after code signing.
  const resources = path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, "Contents/Resources/ai-engine");
  await verifyResources(context.packager.projectDir, resources);
};
