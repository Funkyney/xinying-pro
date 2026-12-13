const fs = require("node:fs");
const path = require("node:path");
const { execFileSync } = require("node:child_process");

module.exports = async () => {
  const directory = path.resolve(__dirname, "../../vendor/dsh-mobile");
  const lock = JSON.parse(fs.readFileSync(path.join(directory, "package-lock.json"), "utf8"));
  if (lock.name !== "dsh-mobile" || !lock.packages) throw new Error("Missing audited mobile dependency lock");
  const npm = process.env.npm_execpath;
  if (!npm || !fs.existsSync(npm)) throw new Error("Build through npm so the audited mobile dependencies can be installed reproducibly");
  execFileSync(process.execPath, [npm, "ci", "--ignore-scripts", "--legacy-peer-deps", "--omit=dev", "--no-audit", "--no-fund"], { cwd: directory, stdio: "inherit", timeout: 180_000 });
};
