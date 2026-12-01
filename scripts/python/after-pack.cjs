const path = require("node:path");
module.exports = async context => {
  if (context.electronPlatformName === "darwin") {
    const { readDarwinPythonResourcePlan, verifyDarwinPythonResources, darwinPythonPackagingTarget } = require(path.join(context.packager.projectDir, "dist-electron/main/ai/darwin-python-bundle.js"));
    darwinPythonPackagingTarget("darwin", context.arch);
    const plan = await readDarwinPythonResourcePlan(path.join(context.packager.projectDir, ".python-build/downloads"));
    verifyDarwinPythonResources(path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, "Contents/Resources/python-runtime-darwin"), plan);
    return;
  }
  if (context.electronPlatformName !== "win32") return;
  const { verifyAiPythonBundle, aiPythonPackagingTarget } = require(path.join(context.packager.projectDir, "dist-electron/main/ai/python-runtime.js"));
  verifyAiPythonBundle(path.join(context.appOutDir, "resources/python-runtime"), aiPythonPackagingTarget(context.electronPlatformName, context.arch));
};
