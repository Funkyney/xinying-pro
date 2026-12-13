const fs = require("node:fs");
const path = require("node:path");

module.exports = async function afterPackDshMobile(context) {
  const sourceDir = path.resolve(__dirname, "..", "..", "vendor", "dsh-mobile");
  if (!fs.existsSync(sourceDir)) {
    throw new Error(`Missing vendor/dsh-mobile directory at ${sourceDir}`);
  }
  const resourcesDir = context.electronPlatformName === "darwin"
    ? path.join(context.appOutDir, `${context.packager.appInfo.productFilename}.app`, "Contents", "Resources")
    : path.join(context.appOutDir, "resources");
  const targetDir = path.join(resourcesDir, "dsh-mobile");
  const outputRoot = path.resolve(context.appOutDir);
  if (!path.resolve(targetDir).startsWith(outputRoot + path.sep) || path.basename(targetDir) !== "dsh-mobile") {
    throw new Error("Unsafe mobile resources target");
  }
  fs.rmSync(targetDir, { recursive: true, force: true });
  fs.cpSync(sourceDir, targetDir, { recursive: true, force: true });
  const nm = path.join(targetDir, "node_modules");
  if (!fs.existsSync(nm)) {
    throw new Error(`Failed to copy vendor/dsh-mobile/node_modules to ${nm}`);
  }
  for (const name of ["@deepseek-ai/cordis", "@deepseek-ai/dsh-llm", "ws", "qrcode", "selfsigned"]) {
    if (!fs.existsSync(path.join(nm, name, "package.json"))) throw new Error(`Missing mobile production dependency: ${name}`);
  }
};

