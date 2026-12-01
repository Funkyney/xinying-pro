const path = require("node:path");
module.exports = async context => {
  if (context.electronPlatformName === "darwin") {
    const { readDarwinPythonResourcePlan, verifyDarwinPythonResources, darwinPythonPackagingTarget } = require(path.join(context.packager.projectDir, "dist-electron/main/ai/darwin-python-bundle.js"));
    const target = darwinPythonPackagingTarget("darwin", context.arch);
    const plan = await readDarwinPythonResourcePlan(path.join(context.packager.projectDir, ".python-build/downloads"));
    verifyDarwinPythonResources(path.join(context.packager.projectDir, "vendor/python-runtime-darwin", target), plan);
    return;
  }
  if (context.electronPlatformName !== "win32") {
    console.warn("Pro-managed Python is not bundled for this platform yet; Python Skill acceptance remains incomplete.");
    return;
  }
  const { verifyAiPythonBundle, aiPythonPackagingTarget } = require(path.join(context.packager.projectDir, "dist-electron/main/ai/python-runtime.js"));
  verifyAiPythonBundle(path.join(context.packager.projectDir, "vendor/python-runtime"), aiPythonPackagingTarget(context.electronPlatformName, context.arch));
};
