module.exports = async context => {
  if (context.electronPlatformName !== "darwin") return;
  const { verifyResources, paths } = require("./bundle.cjs");
  await verifyResources(context.packager.projectDir, paths(context.packager.projectDir).output);
};
