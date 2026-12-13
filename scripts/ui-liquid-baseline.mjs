import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import assert from "node:assert/strict";
import { verifyBusinessSourceBytes } from "./qa/ui-window-presentation-contract.mjs";
import { rendererApiReferences } from "./qa/ui-renderer-api-inventory.mjs";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const target = path.join(root, "artifacts/ui-liquid-20261213");
const baselineFile = path.join(target, "source-baseline.json");
const hash = file => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const walk = directory => fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
  const file = path.join(directory, entry.name);
  if (entry.isSymbolicLink()) throw Error(`Unexpected source link: ${file}`);
  return entry.isDirectory() ? walk(file) : [file];
});
const businessFiles = ["src/core", "src/main", "src/shared"].flatMap(name => walk(path.join(root, name)));
const uiFiles = walk(path.join(root, "src/renderer"));
const names = files => Object.fromEntries(files.map(file => [path.relative(root, file).replaceAll("\\", "/"), hash(file)]));
const apiInventory = () => {
  const counts = {};
  for (const file of uiFiles.filter(file => /\.[jt]sx?$/.test(file))) {
    for (const api of rendererApiReferences(fs.readFileSync(file, "utf8"), file)) counts[api] = (counts[api] ?? 0) + 1;
  }
  return counts;
};
if (process.argv[2] === "capture") {
  if (fs.existsSync(baselineFile)) throw Error("Baseline already exists; refusing to overwrite evidence");
  fs.mkdirSync(target, { recursive: true });
  for (const file of [...uiFiles, path.join(root, "package.json"), path.join(root, "package-lock.json")]) {
    const destination = path.join(target, "source", path.relative(root, file));
    fs.mkdirSync(path.dirname(destination), { recursive: true });
    fs.copyFileSync(file, destination, fs.constants.COPYFILE_EXCL);
  }
  const value = { schema: 1, capturedAt: new Date().toISOString(), version: JSON.parse(fs.readFileSync(path.join(root, "package.json"), "utf8")).version,
    scope: "Source only. No user profile, credentials, account, generated media or config read/copied.", business: names(businessFiles), renderer: names(uiFiles), rendererApiReferences: apiInventory() };
  fs.writeFileSync(baselineFile, JSON.stringify(value, null, 2), { flag: "wx" });
  console.log(JSON.stringify({ captured: true, baselineFile, businessFiles: businessFiles.length, rendererFiles: uiFiles.length }));
} else if (process.argv[2] === "verify") {
  const baseline = JSON.parse(fs.readFileSync(baselineFile, "utf8"));
  const business = names(businessFiles), ui = names(uiFiles), api = apiInventory();
  const compare = (before, after) => [...new Set([...Object.keys(before), ...Object.keys(after)])].filter(name => before[name] !== after[name]);
  assert.deepEqual(Object.keys(business).sort(), Object.keys(baseline.business).sort(), "Business source inventory changed");
  const rawBusinessChanges = compare(baseline.business, business), presentationOnlyChanges = [];
  for (const name of rawBusinessChanges) {
    const result = verifyBusinessSourceBytes(name, fs.readFileSync(path.join(root, name)), baseline.business[name]);
    if (result.presentationOnlyChange) presentationOnlyChanges.push(name);
  }
  // Preserve the immutable original snapshot. The same precisely audited UI
  // exceptions as floating-ui-baseline apply: shared progress release ownership
  // (2 -> 1) and three alternate tile-branch media URI format references.
  assert.equal(baseline.rendererApiReferences["window.xinying.generationProgress.stop"], 2);
  assert.equal(baseline.rendererApiReferences["window.xinying.references.mediaUrl"], 16);
  const expectedApis = { ...baseline.rendererApiReferences,
    "window.xinying.generationProgress.stop": 1, "window.xinying.references.mediaUrl": 19 };
  const report = { verifiedAt: new Date().toISOString(), rawBusinessChanges, presentationOnlyChanges,
    businessChanges: rawBusinessChanges.filter(name => !presentationOnlyChanges.includes(name)),
    rendererChanges: compare(baseline.renderer, ui), apiReferenceChanges: compare(expectedApis, api),
    approvedApiOwnershipChanges: compare(baseline.rendererApiReferences, api) };
  fs.writeFileSync(path.join(target, "source-comparison.json"), JSON.stringify(report, null, 2));
  console.log(JSON.stringify(report, null, 2));
  if (report.businessChanges.length || report.apiReferenceChanges.length) process.exitCode = 1;
} else throw Error("Usage: node scripts/ui-liquid-baseline.mjs capture|verify");
