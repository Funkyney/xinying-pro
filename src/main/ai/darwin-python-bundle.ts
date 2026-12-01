import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { DARWIN_PYTHON_RECIPE, type DarwinPythonTarget } from "./darwin-python-archive";
import { readDarwinSourceDelivery, stageDarwinSourceDelivery, verifyDarwinSourceDelivery, type DarwinSourceDelivery } from "./darwin-python-source-delivery";

export interface DarwinPythonResourcePlan {
  readonly targets: readonly DarwinPythonTarget[]; readonly sourceFiles: number; readonly archiveBytes: number;
}
const plans = new WeakMap<DarwinPythonResourcePlan, { sources: DarwinSourceDelivery; archives: Map<string, Buffer> }>();
const hash = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
const recipeBytes = () => Buffer.from(JSON.stringify(DARWIN_PYTHON_RECIPE, null, 2) + "\n");
export const darwinPythonResourceNotice = () => Buffer.from([
  "Heart/心影Pro — fixed macOS CPython runtime resources (development, not native acceptance)",
  "CPython 3.14.10, Astral python-build-standalone release 20261124.",
  "archives/ holds both original install_only_stripped distributions, unmodified and SHA-256 pinned by the application.",
  "Native code is not executed or unpacked during application installation. Approved scripts require separate private preparation and native confirmation.",
  "source-delivery/ contains exact corresponding source archives, builder source/patches, build metadata and original notices.",
  "See source-delivery/NOTICE.txt and SOURCE-INDEX.json; license terms remain in each upstream original archive and notice.",
  "The build gate derives all expected source bytes from hash-pinned originals, never from the candidate's own index.",
  "This resource gate is not a legal opinion, code-signing/notarization approval, Gatekeeper validation or Mac device acceptance.",
  "No quarantine removal, system security changes, PATH fallback, pip or automatic dependency installation.", "",
].join("\n"));

function directory(file: string): void {
  const stat = fs.lstatSync(file);
  if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(file) !== file) throw Error("Mac Python resource directory is not an ordinary canonical directory");
}
function exactFile(file: string, bytes: Buffer): void {
  const stat = fs.lstatSync(file);
  if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size !== bytes.length || hash(fs.readFileSync(file)) !== hash(bytes)) throw Error("Mac Python resource integrity mismatch: " + path.basename(file));
}
function authority(plan: DarwinPythonResourcePlan) {
  const value = plans.get(plan); if (!value) throw Error("Mac Python resource plan must derive from verified original sources"); return value;
}
/** The private authority includes exact runtime/source bytes, never an editable
 * bundle manifest. Construction reads no user profiles and executes no code. */
export async function readDarwinPythonResourcePlan(downloads: string): Promise<DarwinPythonResourcePlan> {
  const sources = await readDarwinSourceDelivery(downloads), archives = new Map<string, Buffer>();
  const targets = Object.keys(DARWIN_PYTHON_RECIPE.targets) as DarwinPythonTarget[];
  for (const target of targets) {
    const source = DARWIN_PYTHON_RECIPE.targets[target], name = `${target}-${DARWIN_PYTHON_RECIPE.releaseTag}.tar.gz`;
    const file = path.join(downloads, name), stat = fs.lstatSync(file);
    if (!stat.isFile() || stat.isSymbolicLink() || stat.nlink !== 1 || stat.size !== source.archiveBytes) throw Error("Mac Python original archive identity mismatch");
    const bytes = fs.readFileSync(file);
    if (bytes.length !== source.archiveBytes || hash(bytes) !== source.archiveSha256) throw Error("Mac Python original archive digest mismatch");
    archives.set(name, bytes);
  }
  const plan = Object.freeze({ targets: Object.freeze(targets), sourceFiles: sources.files.length,
    archiveBytes: [...archives.values()].reduce((total, bytes) => total + bytes.length, 0) });
  plans.set(plan, { sources, archives }); return plan;
}
/** Verify build/copied resources BEFORE native signing. Only opaque archives
 * and source/notice data live here, not loose Mach-O files to exempt from signing. */
export function verifyDarwinPythonResources(root: string, plan: DarwinPythonResourcePlan): void {
  const { sources, archives } = authority(plan); directory(root);
  if (fs.readdirSync(root).sort().join("|") !== ["NOTICE.txt", "archives", "runtime-recipe.json", "source-delivery"].sort().join("|")) throw Error("Mac Python resources contain missing or extra entries");
  const archiveRoot = path.join(root, "archives"); directory(archiveRoot);
  if (fs.readdirSync(archiveRoot).sort().join("|") !== [...archives.keys()].sort().join("|")) throw Error("Mac Python resource archives are missing or unexpected");
  for (const [name, bytes] of archives) exactFile(path.join(archiveRoot, name), bytes);
  exactFile(path.join(root, "runtime-recipe.json"), recipeBytes()); exactFile(path.join(root, "NOTICE.txt"), darwinPythonResourceNotice());
  verifyDarwinSourceDelivery(path.join(root, "source-delivery"), sources);
  // Runtime/private candidates are owner-only. Installed app resources must
  // instead remain readable/traversable by a DIFFERENT colleague's account.
  if (process.platform !== "win32") {
    const visit = (file: string) => {
      const stat = fs.lstatSync(file), mode = stat.mode & 0o777;
      if (stat.isDirectory()) {
        if ((mode & 0o555) !== 0o555 || mode & 0o022) throw Error("Mac Python resource directory is not safely readable across accounts");
        for (const name of fs.readdirSync(file)) visit(path.join(file, name));
      } else if ((mode & 0o444) !== 0o444 || mode & 0o133) throw Error("Mac Python opaque resources must be readable and non-executable");
    };
    visit(root);
  }
}
/** New output only, or verify an existing bundle without repair/merge. */
export function stageDarwinPythonResources(parent: string, plan: DarwinPythonResourcePlan): string {
  const { sources, archives } = authority(plan); directory(parent);
  const destination = path.join(parent, "darwin-universal");
  if (fs.existsSync(destination)) { verifyDarwinPythonResources(destination, plan); return destination; }
  const staging = fs.mkdtempSync(path.join(parent, ".darwin-runtime-resources-")); fs.chmodSync(staging, 0o700);
  const archiveRoot = path.join(staging, "archives"); fs.mkdirSync(archiveRoot, { mode: 0o755 }); fs.chmodSync(archiveRoot, 0o755);
  for (const [name, bytes] of archives) { fs.writeFileSync(path.join(archiveRoot, name), bytes, { flag: "wx", mode: 0o444 }); fs.chmodSync(path.join(archiveRoot, name), 0o444); }
  stageDarwinSourceDelivery(staging, sources, { name: "source-delivery", sharedRead: true });
  fs.writeFileSync(path.join(staging, "runtime-recipe.json"), recipeBytes(), { flag: "wx", mode: 0o444 });
  fs.writeFileSync(path.join(staging, "NOTICE.txt"), darwinPythonResourceNotice(), { flag: "wx", mode: 0o444 });
  fs.chmodSync(path.join(staging, "runtime-recipe.json"), 0o444); fs.chmodSync(path.join(staging, "NOTICE.txt"), 0o444);
  fs.chmodSync(staging, 0o755); verifyDarwinPythonResources(staging, plan);
  if (fs.existsSync(destination)) throw Error("Mac Python resource destination appeared; staging retained without overwrite");
  fs.renameSync(staging, destination); verifyDarwinPythonResources(destination, plan); return destination;
}
export function darwinPythonPackagingTarget(platform: string, arch: number): "darwin-universal" {
  if (platform !== "darwin" || ![1, 3, 4].includes(arch)) throw Error("Unsupported Mac Python packaging architecture");
  return "darwin-universal";
}
