import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import { verifyBusinessSourceBytes } from "./ui-window-presentation-contract.mjs";

const repository = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../..");
const baselineFolder = "artifacts/opensource-ui-integration-20261213";
const hash = bytes => createHash("sha256").update(bytes).digest("hex");
const readJson = file => JSON.parse(fs.readFileSync(file, "utf8"));
const without = (value, keys) => Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)));
const declarations = ["dependencies", "devDependencies", "optionalDependencies"];

export const approvedUiDependencies = Object.freeze({
  dependencies: Object.freeze({ "@assistant-ui/react": "0.15.40", "@base-ui/react": "1.9.0", "@liqui-design/glass": "0.8.0", "class-variance-authority": "0.7.1", "clsx": "2.1.1", "motion": "15.0.2", "react-player": "3.4.0", "react-resizable-panels": "4.27.3", "react-zoom-pan-pinch": "4.4.0", "tailwind-merge": "3.5.0" }),
  devDependencies: Object.freeze({ "@tailwindcss/vite": "4.3.5", "tailwindcss": "4.3.5" }),
  optionalDependencies: Object.freeze({}),
});
export const liquiRegistryCommit = "27fea1b66069fcb8dcce133486c6fe5f49744db9";
export const liquiLicenseSha256 = "cca808024a02e9297faaec9c0755f0be71814210a4320a93d161d0ff96131977";
export const liquiRegistryHashes = Object.freeze({
  "ui/button.tsx": "4f5891f337e2525f42d968e037066eb2915c887b9b0694109758d89876dcd8db",
  "ui/dialog.tsx": "7c718cd680cadb7f71b9a2cd33b4bbe678985401d3064f60e88badae1d08863b",
  "ui/input.tsx": "1a9da956a4a30f42950be9aae5bac0b4420f569695cb6a05cf94cd75178a8e6a",
  "ui/popover.tsx": "e043f69108dc1fb51a7449333addf64f674cacf5f8be3001a5ad00c5ef6cefc2",
  "ui/progress.tsx": "fb14200f1177a462ad7d8a8360fe86e1a61f005b7ccd752efd62fbd4e63203bc",
  "ui/scroll-area.tsx": "24e790e97620287b0cce2cb8f5b5aac2af64ebfe4205fbb971022cb61406ac15",
  "ui/select.tsx": "3b217fef17559057a7def4cabd8b7828cce041fc5a562f7f0bc1a922386152fa",
  "ui/switch.tsx": "3697318e4c3c8d9fa297c06c34b60bdc9564992f605304604596743271ee1717",
  "ui/tabs.tsx": "a59ed6ae65220909cff32c11e85f511eb17a7ad33fc0b6c812ba45d4cfe9cf27",
  "ui/tooltip.tsx": "745493301ee9900a40271d7a67b0132965966fa511e9f1103431806217b9d71e",
  "lib/lens.tsx": "a9b8cd011bb9fc3bace88d4cf512c89d223e30fecba683ea7e7b9532a560b4a3",
  "lib/utils.ts": "bfc5b067949c8efe6fb72ab006a04297cf3dce0a437f618437b5aa845d766621",
});

function baseline(root) {
  const directory = path.join(root, baselineFolder), metadata = readJson(path.join(directory, "baseline.json"));
  for (const name of ["package.json", "package-lock.json"]) assert.equal(hash(fs.readFileSync(path.join(directory, name))), metadata.packages[name], `Captured dependency baseline changed: ${name}`);
  return { directory, metadata };
}
function sourceFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap(entry => {
    assert(!entry.isSymbolicLink(), "Business source links are not part of the captured inventory");
    const file = path.join(directory, entry.name);
    return entry.isDirectory() ? sourceFiles(file) : [file];
  });
}
export function auditBusinessSources(root = repository) {
  const { metadata } = baseline(root);
  const current = ["src/core", "src/main", "src/shared"].flatMap(folder => sourceFiles(path.join(root, folder)));
  const names = current.map(file => path.relative(root, file).split(path.sep).join("/")).sort();
  assert.equal(names.length, 307); assert.deepEqual(names, Object.keys(metadata.business).sort());
  const presentationOnlyChanges = [];
  for (const name of names) {
    const result = verifyBusinessSourceBytes(name, fs.readFileSync(path.join(root, name)), metadata.business[name]);
    if (result.presentationOnlyChange) presentationOnlyChanges.push(name);
  }
  return { files: names.length, hashesUnchanged: presentationOnlyChanges.length === 0, inventoryUnchanged: true,
    businessProjectionHashesUnchanged: true, rawHashesUnchangedCount: names.length - presentationOnlyChanges.length, presentationOnlyChanges };
}

export function resolveLockDependency(packages, owner, dependency) {
  let candidateOwner = owner;
  for (;;) {
    const candidate = `${candidateOwner ? `${candidateOwner}/` : ""}node_modules/${dependency}`;
    if (packages[candidate]) return candidate;
    if (!candidateOwner) return null;
    const nested = candidateOwner.lastIndexOf("/node_modules/");
    candidateOwner = nested < 0 ? "" : candidateOwner.slice(0, nested);
  }
}
function closure(packages, roots) {
  const reached = new Set(), queue = roots.map(name => resolveLockDependency(packages, "", name)).filter(Boolean);
  for (let index = 0; index < queue.length; index++) {
    const entry = queue[index]; if (reached.has(entry)) continue; reached.add(entry);
    const item = packages[entry];
    for (const name of new Set(["dependencies", "optionalDependencies", "peerDependencies"].flatMap(field => Object.keys(item[field] ?? {})))) {
      const child = resolveLockDependency(packages, entry, name); if (child && !reached.has(child)) queue.push(child);
    }
  }
  return reached;
}

export function auditDependencyChanges(root = repository) {
  const { directory } = baseline(root), before = readJson(path.join(directory, "package.json")), current = readJson(path.join(root, "package.json"));
  const previousLock = readJson(path.join(directory, "package-lock.json")), lock = readJson(path.join(root, "package-lock.json"));
  assert.deepEqual(without(current, declarations), without(before, declarations), "Non-dependency package metadata/scripts/build configuration changed");
  assert.deepEqual(without(lock, ["packages"]), without(previousLock, ["packages"]));
  for (const field of declarations) {
    for (const name of Object.keys(approvedUiDependencies[field])) assert(!Object.hasOwn(before[field] ?? {}, name), `Expected a new UI dependency: ${name}`);
    assert.deepEqual(current[field] ?? {}, { ...(before[field] ?? {}), ...approvedUiDependencies[field] }, `Dependency change outside approved exact additions: ${field}`);
    assert.deepEqual(lock.packages[""][field] ?? {}, current[field] ?? {}, `Lock root declaration differs: ${field}`);
    for (const [name, version] of Object.entries(approvedUiDependencies[field])) {
      assert(/^\d+\.\d+\.\d+$/.test(version), `UI dependency is not exact: ${name}`);
      assert.equal(lock.packages[`node_modules/${name}`]?.version, version, `Installed lock version differs: ${name}`);
    }
  }
  assert.deepEqual(without(lock.packages[""], declarations), without(previousLock.packages[""], declarations));
  const codec = "node_modules/@jridgewell/sourcemap-codec";
  const reclassified = new Map([["node_modules/@standard-schema/spec", false], ["node_modules/@types/react-dom", true], ["node_modules/js-tokens", false]]);
  const oldPackages = previousLock.packages, packages = lock.packages;
  const versionChanges = [], metadataChanges = [];
  for (const [entry, value] of Object.entries(oldPackages)) {
    if (!entry) continue;
    assert(packages[entry], `Existing locked package removed: ${entry}`);
    const expected = { ...value };
    if (entry === codec) {
      assert.equal(value.version, "1.5.5");
      Object.assign(expected, { version: "1.6.0", resolved: "https://registry.npmjs.org/@jridgewell/sourcemap-codec/-/sourcemap-codec-1.6.0.tgz", integrity: "sha512-T7jf+5zgsZHwNJ4lvQ7/aezbyk0nNX+zJVWpmHA7VYsEx7a7qr5Rg5IbtJFqkgze5Y2sruq1RUY8Q837Od7iFw==" });
      versionChanges.push({ path: entry, before: value.version, after: expected.version });
    } else if (reclassified.has(entry)) {
      delete expected.dev;
      if (reclassified.get(entry)) expected.devOptional = true;
      metadataChanges.push({ path: entry, version: value.version, change: reclassified.get(entry) ? "dev -> devOptional" : "dev -> runtime-reachable" });
    }
    assert.deepEqual(packages[entry], expected, `Unattributed existing lock change: ${entry}`);
  }
  const added = Object.keys(packages).filter(entry => !Object.hasOwn(oldPackages, entry));
  const runtimeRoots = Object.keys(approvedUiDependencies.dependencies), roots = [...runtimeRoots, ...Object.keys(approvedUiDependencies.devDependencies)];
  const allowedClosure = closure(packages, roots), runtimeClosure = closure(packages, runtimeRoots);
  const wasmBundle = "node_modules/@tailwindcss/oxide-wasm32-wasi";
  const bundled = { "@emnapi/core": "1.11.3", "@emnapi/runtime": "1.11.3", "@emnapi/wasi-threads": "1.2.3", "@napi-rs/wasm-runtime": "1.2.2", "@tybys/wasm-util": "0.10.3", "tslib": "2.8.1" };
  let bundledEntries = 0;
  for (const entry of added) {
    assert(allowedClosure.has(entry), `New locked package is unrelated to selected UI roots: ${entry}`);
    const item = packages[entry]; assert(!item.link, `Linked new lock entry: ${entry}`);
    if (item.inBundle) {
      const name = entry.slice(`${wasmBundle}/node_modules/`.length);
      assert.equal(entry, `${wasmBundle}/node_modules/${name}`); assert.equal(item.version, bundled[name]);
      assert(packages[wasmBundle].bundleDependencies.includes(name)); assert.equal(packages[wasmBundle].version, "4.3.5");
      assert(packages[wasmBundle].integrity.startsWith("sha512-") && !item.resolved && !item.integrity);
      bundledEntries++; continue; // integrity is carried by the locked parent tarball
    }
    assert(item.integrity?.startsWith("sha512-"), `Unverified new lock entry: ${entry}`);
    const url = new URL(item.resolved); assert.equal(url.origin, "https://registry.npmjs.org"); assert(!url.username && !url.password && !url.search && !url.hash);
  }
  for (const entry of reclassified.keys()) assert(runtimeClosure.has(entry), `Lock metadata reclassification is not runtime-reachable: ${entry}`);
  // A newly selected build dependency has the stricter requirement that explains
  // the one existing transitive version update (not an unrelated general bump).
  assert.equal(packages["node_modules/@tailwindcss/vite"].dependencies["@tailwindcss/node"], "4.3.5");
  const magic = resolveLockDependency(packages, "node_modules/@tailwindcss/node", "magic-string");
  assert.equal(magic, "node_modules/@tailwindcss/node/node_modules/magic-string");
  assert.equal(packages[magic].version, "1.4.5"); assert.equal(packages[magic].dependencies["@jridgewell/sourcemap-codec"], "^1.6.0");
  assert.equal(resolveLockDependency(packages, magic, "@jridgewell/sourcemap-codec"), codec);
  return { oldDirectDeclarationsUnchanged: true, exactRuntimeAdditions: approvedUiDependencies.dependencies, exactDevAdditions: approvedUiDependencies.devDependencies,
    lockedEntriesBefore: Object.keys(oldPackages).length, lockedEntriesAfter: Object.keys(packages).length, addedLockedEntries: added.length, removedLockedEntries: 0,
    addedEntriesAttributedToSelectedUi: true, bundledLockedEntries: bundledEntries, versionChanges, metadataChanges,
    transitiveChangeReason: "@tailwindcss/vite 4.3.5 -> @tailwindcss/node 4.3.5 -> nested magic-string 1.4.5 requires @jridgewell/sourcemap-codec ^1.6.0" };
}

export function auditLiquiRegistry(root = repository) {
  const records = [], normalize = value => value.replaceAll("\r\n", "\n").replace(/\n+$/, "");
  for (const [entry, digest] of Object.entries(liquiRegistryHashes)) {
    const current = path.join(root, "src/renderer/liqui", entry), bytes = fs.readFileSync(current);
    assert.equal(hash(bytes), digest, `Audited Liqui registry file changed: ${entry}`);
    const original = path.join(root, "prototypes/opensource-suite-20261213/src", entry.startsWith("ui/") ? `components/${entry}` : entry);
    assert.equal(normalize(bytes.toString("utf8")), normalize(fs.readFileSync(original, "utf8").replaceAll("@/lib/", "../lib/")), `Registry changes exceed local import/newline normalization: ${entry}`);
    records.push({ path: `src/renderer/liqui/${entry}`, sha256: digest });
  }
  for (const entry of ["src/renderer/liqui/LICENSE", "public/third-party/liqui-design-LICENSE.txt"]) assert.equal(hash(fs.readFileSync(path.join(root, entry))), liquiLicenseSha256, `Liqui MIT license differs: ${entry}`);
  return { auditedCommit: liquiRegistryCommit, registryFiles: records, localChanges: ["@/lib/ -> ../lib/", "line-ending/trailing-LF normalization"], licenseSha256: liquiLicenseSha256 };
}

if (process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  console.log(JSON.stringify({ schemaVersion: 1, business: auditBusinessSources(), dependencies: auditDependencyChanges(), liquiRegistry: auditLiquiRegistry(), readOnly: true }, null, 2));
}
