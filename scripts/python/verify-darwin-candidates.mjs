import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createRequire } from "node:module";
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../.."), require = createRequire(import.meta.url);
if (process.argv.length !== 2) throw Error("This fixed-source static candidate verifier accepts no arguments");
const { DARWIN_PYTHON_RECIPE: recipe, readPinnedDarwinPythonArchive, stageDarwinPythonCandidate, verifyDarwinPythonCandidate } = require(path.join(root, "dist-electron/main/ai/darwin-python-archive.js"));
const work = path.join(root, ".python-build"), output = path.join(work, "darwin-candidates");
fs.mkdirSync(output, { recursive: true });
if (fs.realpathSync(work) !== work || fs.realpathSync(output) !== output) throw Error("Unexpected candidate output directory");
const results = [];
for (const target of Object.keys(recipe.targets)) {
  const archive = await readPinnedDarwinPythonArchive(path.join(work, "downloads", `${target}-${recipe.releaseTag}.tar.gz`), target);
  const directory = stageDarwinPythonCandidate(output, archive); verifyDarwinPythonCandidate(directory, archive);
  const sysconfig = archive.files.find(file => /\/_sysconfigdata[^/]*\.py$/.test(file.name));
  if (!sysconfig) throw Error("Cannot inspect selected archive's actual build dependencies");
  const readlineBuildFlagObserved = fs.readFileSync(path.join(directory, ...sysconfig.name.split("/")), "utf8").includes("-lreadline");
  results.push({ target, archiveSha256: archive.archiveSha256, files: archive.files.length,
    privateDirectories: archive.directories.length, materializedFileAliases: archive.files.filter(file => file.materializedFrom).length,
    originalArchiveUnmodified: true, candidateMatchesOriginalBytes: true, machineCodeArchitectureVerified: true,
    actualSysconfigInspected: true, readlineBuildFlagObserved, linkageNotInferredFromBuildFlag: true,
    sourceDeliveryVerifiedBySeparateCommand: "npm run verify:python-darwin-sources",
    pythonExecuted: false, macDeviceVerified: false, sourceComplianceVerified: false, distributionReady: false });
}
const report = { verifiedAt: new Date().toISOString(), scope: "Static pinned archive and safe private materialization only; not a macOS runtime, signing or redistribution acceptance", results };
fs.mkdirSync(path.join(root, "test-results"), { recursive: true });
fs.writeFileSync(path.join(root, "test-results/ai-darwin-python-candidates.json"), JSON.stringify(report, null, 2));
console.log(JSON.stringify(report, null, 2));
