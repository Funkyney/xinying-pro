const fs = require("node:fs"), path = require("node:path"), assert = require("node:assert/strict");
const { createHash } = require("node:crypto"), { createRequire } = require("node:module");
const nativeHeaders = new Set([0xfeedface, 0xcefaedfe, 0xfeedfacf, 0xcffaedfe,
  0xcafebabe, 0xbebafeca, 0xcafebabf, 0xbfbafeca]);
function isMachOHeader(bytes) { return bytes.length >= 4 && nativeHeaders.has(bytes.readUInt32BE(0)); }
function isMachO(file) {
  const descriptor = fs.openSync(file, "r");
  try { const bytes = Buffer.alloc(4), count = fs.readSync(descriptor, bytes, 0, 4, 0); return isMachOHeader(bytes.subarray(0, count)); }
  finally { fs.closeSync(descriptor); }
}
function opaqueResources(resources) {
  const records = {};
  function visit(directory) {
    for (const name of fs.readdirSync(directory).sort()) {
      const file = path.join(directory, name), stat = fs.lstatSync(file);
      assert.equal(stat.isSymbolicLink(), false, "Opaque resources cannot be links");
      if (stat.isDirectory()) visit(file);
      else {
        assert.ok(stat.isFile()); assert.equal(isMachO(file), false, "Executable code cannot hide in opaque resources");
        records[path.relative(resources, file)] = createHash("sha256").update(fs.readFileSync(file)).digest("hex");
      }
    }
  }
  visit(path.join(resources, "python-runtime-darwin"));
  const media = path.join(resources, "media-tools/darwin-universal");
  for (const name of fs.readdirSync(media).sort()) {
    const file = path.join(media, name);
    if (!isMachO(file)) records[path.relative(resources, file)] = createHash("sha256").update(fs.readFileSync(file)).digest("hex");
  }
  return records;
}
module.exports = async function signNativeOnly(options) {
  assert.equal(process.platform, "darwin");
  const root = fs.realpathSync(options.app), resources = path.join(root, "Contents/Resources");
  const before = opaqueResources(resources), prior = [].concat(options.ignore ?? []);
  const requireFromRelease = createRequire(path.join(process.cwd(), "package.json"));
  const { signAsync } = requireFromRelease("@electron/osx-sign");
  let nativeCode = 0, dataFiles = 0;
  const ignore = file => {
    if (prior.some(rule => typeof rule === "function" ? rule(file) : file.match(rule))) return true;
    if (!fs.statSync(file).isFile()) return false; // Sign app/framework bundles too.
    if (isMachO(file)) {
      assert.ok(!file.startsWith(path.join(resources, "python-runtime-darwin") + path.sep));
      nativeCode++; return false;
    }
    // Archives, ASAR, fonts and images are data, not individually signed code.
    // They remain sealed by the enclosing app's CodeResources signature.
    dataFiles++; return true;
  };
  // The pinned osx-sign validateOptsIgnore() discards arrays; its documented
  // single-callback form survives normalization in both old and new versions.
  await signAsync({ ...options, ignore });
  assert.ok(nativeCode > 0, "Native executables must actually be signed");
  assert.deepEqual(opaqueResources(resources), before, "Signing must preserve pinned original resource bytes");
  console.log(JSON.stringify({ nativeCodeSigned: nativeCode, dataFilesSealedByBundle: dataFiles,
    opaqueOriginalsUnchanged: true, systemSecurityModified: false }));
};
module.exports.isMachOHeader = isMachOHeader;
module.exports.isMachOFile = isMachO;
