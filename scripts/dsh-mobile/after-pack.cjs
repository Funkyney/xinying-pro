const fs = require("node:fs");
const path = require("node:path");

function within(root, candidate) {
  const relative = path.relative(root, candidate);
  return relative === "" || (!path.isAbsolute(relative) && relative !== ".." && !relative.startsWith(".." + path.sep));
}

// npm creates relative .bin links on macOS. Preserve those portable links, but
// never follow an absolute, dangling or escaping source link into the package.
function assertPortableRuntime(directory) {
  const own = fs.lstatSync(directory);
  if (!own.isDirectory() || own.isSymbolicLink()) throw new Error("Mobile runtime root must be an ordinary directory");
  const root = fs.realpathSync(directory);
  function visit(parent) {
    for (const name of fs.readdirSync(parent)) {
      const file = path.join(parent, name), stat = fs.lstatSync(file);
      if (stat.isSymbolicLink()) {
        const target = fs.readlinkSync(file);
        if (path.isAbsolute(target)) throw new Error("Absolute mobile runtime symlink is not portable");
        if (!within(root, path.resolve(path.dirname(file), target))) throw new Error("Mobile runtime symlink escapes its root");
        let resolved;
        try { resolved = fs.realpathSync(file); }
        catch (error) { throw new Error("Mobile runtime symlink is dangling or invalid", { cause: error }); }
        if (!within(root, resolved)) throw new Error("Mobile runtime symlink resolves outside its root");
        const targetStat = fs.statSync(file);
        if (!targetStat.isFile() && !targetStat.isDirectory()) throw new Error("Mobile runtime symlink targets an unsupported file type");
      } else if (stat.isDirectory()) visit(file);
      else if (!stat.isFile()) throw new Error("Unsupported mobile runtime file type");
    }
  }
  visit(directory);
}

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
  assertPortableRuntime(sourceDir);
  const realOutput = fs.realpathSync(outputRoot), realResources = fs.realpathSync(resourcesDir);
  if (!within(realOutput, realResources)) throw new Error("Mobile resources parent escapes build output");
  if (fs.existsSync(targetDir)) {
    const targetStat = fs.lstatSync(targetDir);
    if (targetStat.isSymbolicLink() || !targetStat.isDirectory() || !within(realResources, fs.realpathSync(targetDir))) {
      throw new Error("Mobile resources target must be an ordinary build directory");
    }
  }
  fs.rmSync(targetDir, { recursive: true, force: true });
  fs.cpSync(sourceDir, targetDir, { recursive: true, force: true, verbatimSymlinks: true });
  assertPortableRuntime(targetDir);
  const nm = path.join(targetDir, "node_modules");
  if (!fs.existsSync(nm)) {
    throw new Error(`Failed to copy vendor/dsh-mobile/node_modules to ${nm}`);
  }
  for (const name of ["@deepseek-ai/cordis", "@deepseek-ai/dsh-llm", "ws", "qrcode", "selfsigned"]) {
    if (!fs.existsSync(path.join(nm, name, "package.json"))) throw new Error(`Missing mobile production dependency: ${name}`);
  }
};

