// Offline-only bundle assembly/verification from previously pinned originals.
import fs from "node:fs";
import path from "node:path";
import { createRequire } from "node:module";
import { fileURLToPath } from "node:url";
const require = createRequire(import.meta.url), root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const verifyOnly = process.argv.length === 3 && process.argv[2] === "--verify-only";
if (process.argv.length !== 2 && !verifyOnly) throw Error("Only --verify-only is supported; all source/output paths are fixed");
const { readDarwinPythonResourcePlan, stageDarwinPythonResources, verifyDarwinPythonResources } = require(path.join(root, "dist-electron/main/ai/darwin-python-bundle.js"));
const plan = await readDarwinPythonResourcePlan(path.join(root, ".python-build/downloads"));
const parent = path.join(root, "vendor/python-runtime-darwin"), output = path.join(parent, "darwin-universal");
for (const directory of [path.join(root, "vendor"), parent]) {
  if (!verifyOnly && !fs.existsSync(directory)) fs.mkdirSync(directory);
  const stat = fs.lstatSync(directory);
  if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(directory) !== directory) throw Error("Bundle directories cannot be links");
}
if (!verifyOnly) stageDarwinPythonResources(parent, plan);
verifyDarwinPythonResources(output, plan);
let files = 0, bytes = 0;
function count(directory) { for (const name of fs.readdirSync(directory)) { const file = path.join(directory, name), stat = fs.lstatSync(file); if (stat.isDirectory()) count(file); else { files++; bytes += stat.size; } } }
count(output);
const report = { verifiedAt: new Date().toISOString(), output, targets: plan.targets, files, bytes, archiveBytes: plan.archiveBytes, sourceFiles: plan.sourceFiles,
  sourceBytesVerified: true, originalNoticesPreserved: true, verifyOnly, networkUsed: false, pythonExecuted: false, macDeviceVerified: false, distributionReady: false };
const reports = path.join(root, "test-results"); if (!fs.existsSync(reports)) fs.mkdirSync(reports);
if (fs.lstatSync(reports).isSymbolicLink() || fs.realpathSync(reports) !== reports) throw Error("Unexpected report directory");
const file = path.join(reports, "ai-darwin-python-bundle.json");
if (fs.existsSync(file)) { const stat = fs.lstatSync(file); if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1) throw Error("Unexpected report identity"); }
fs.writeFileSync(file, JSON.stringify(report, null, 2) + "\n"); console.log(JSON.stringify(report, null, 2));
