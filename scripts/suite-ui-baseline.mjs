import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const target = path.join(root, "artifacts/suite-ui-20261213");
const baselineFile = path.join(target, "source-baseline.json");
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const relative = file => path.relative(root, file).split(path.sep).join("/");
const walk = directory => {
  const info = fs.lstatSync(directory);
  if (!info.isDirectory() || info.isSymbolicLink()) throw Error(`Unexpected source directory: ${relative(directory)}`);
  return fs.readdirSync(directory, { withFileTypes: true }).sort((a, b) => a.name.localeCompare(b.name, "en")).flatMap(entry => {
    const file = path.join(directory, entry.name);
    if (entry.isSymbolicLink()) throw Error(`Unexpected source link: ${relative(file)}`);
    return entry.isDirectory() ? walk(file) : [file];
  });
};
const businessFiles = ["src/core", "src/main", "src/shared"].flatMap(name => walk(path.join(root, name)));
const rendererFiles = walk(path.join(root, "src/renderer"));
const packageFiles = ["package.json", "package-lock.json"].map(name => path.join(root, name));
const names = files => Object.fromEntries(files.map(file => [relative(file), hash(file)]));
const apiInventory = () => {
  const counts = {};
  for (const file of rendererFiles.filter(file => /\.[jt]sx?$/.test(file))) {
    for (const match of fs.readFileSync(file, "utf8").matchAll(/window\.xinying(?:\.[a-zA-Z_$][\w$]*)+/g)) counts[match[0]] = (counts[match[0]] ?? 0) + 1;
  }
  return Object.fromEntries(Object.entries(counts).sort(([a], [b]) => a.localeCompare(b, "en")));
};
const compare = (before, after) => [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(name => before[name] !== after[name]);
if (process.argv[2] === "capture") {
  if (fs.existsSync(target)) throw Error("Suite baseline target already exists; refusing to mix or overwrite evidence");
  fs.mkdirSync(target);
  const copied = [], hashedOnly = [];
  const rendererBefore = names(rendererFiles), business = names(businessFiles), packages = names(packageFiles), api = apiInventory();
  for (const file of [...rendererFiles, ...packageFiles]) {
    const entry = { path: relative(file), bytes: fs.statSync(file).size, sha256: hash(file) };
    if (!packageFiles.includes(file) && (entry.bytes > 2 * 1024 * 1024 || /\.(?:png|jpe?g|webp|gif|avif|ico|icns|mp4|mov|webm|mp3|wav|ogg|woff2?|ttf|otf)$/i.test(file))) {
      hashedOnly.push(entry);
      continue;
    }
    const destination = path.join(target, "source", entry.path);
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(file, destination, fs.constants.COPYFILE_EXCL);
    if (hash(destination) !== entry.sha256) throw Error(`Copied source changed: ${entry.path}`);
    copied.push(entry);
  }
  if (compare(rendererBefore, names(rendererFiles)).length || compare(business, names(businessFiles)).length || compare(packages, names(packageFiles)).length) {
    throw Error("Sources changed during capture; partial evidence retained, not marked a valid baseline");
  }
  const value = { schema: 2, capturedAt: new Date().toISOString(), version: JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version,
    scope: "Source-only suite UI baseline. No profiles, credentials, API configuration, account data or generated media read/copied.",
    business, renderer: rendererBefore, packages, rendererApiReferences: api, copied, hashedOnly,
    baselineVisualContracts: "Previous Liquid rail/hero visual assertions are historical evidence, not the new suite design target." };
  fs.writeFileSync(baselineFile, JSON.stringify(value, null, 2) + "\n", { flag: "wx" });
  console.log(JSON.stringify({ captured: true, baselineFile: relative(baselineFile), businessFiles: businessFiles.length, rendererFiles: rendererFiles.length, copied: copied.length, hashedOnly: hashedOnly.length, distinctApiReferences: Object.keys(api).length }, null, 2));
} else if (process.argv[2] === "verify") {
  const baseline = JSON.parse(fs.readFileSync(baselineFile, "utf8"));
  const report = { verifiedAt: new Date().toISOString(), businessChanges: compare(baseline.business, names(businessFiles)), packageChanges: compare(baseline.packages, names(packageFiles)), rendererChanges: compare(baseline.renderer, names(rendererFiles)), apiReferenceChanges: compare(baseline.rendererApiReferences, apiInventory()) };
  const file = path.join(target, `source-comparison-${Date.now()}.json`);
  fs.writeFileSync(file, JSON.stringify(report, null, 2) + "\n", { flag: "wx" });
  console.log(JSON.stringify({ ...report, evidence: relative(file) }, null, 2));
  if (report.businessChanges.length || report.packageChanges.length || report.apiReferenceChanges.length) process.exitCode = 1;
} else throw Error("Usage: node scripts/suite-ui-baseline.mjs capture|verify");
