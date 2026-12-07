const assert = require("node:assert/strict");
const fs = require("node:fs"), os = require("node:os"), path = require("node:path");
const { app } = require("electron");

// Copied native host only: never start the original package's production main.
process.on("uncaughtException", error => { process.stderr.write(`${error.stack ?? error}\n`); app.exit(1); });
const flags = process.argv.slice(1).filter(value => value.startsWith("--fixture-"));
assert.equal(flags.length, 3);
const flag = name => {
  const found = flags.filter(value => value.startsWith(`--fixture-${name}=`));
  assert.equal(found.length, 1);
  const value = found[0].slice(found[0].indexOf("=") + 1);
  assert.ok(path.isAbsolute(value)); assert.equal(fs.realpathSync(value), value);
  return value;
};
const archive = flag("package"), temporary = flag("root"), source = flag("source");
assert.equal(app.isPackaged, true);
assert.equal(path.dirname(temporary), fs.realpathSync(os.tmpdir()));
assert.match(path.basename(temporary), /^xinying-preview-startup-/);
assert.equal(path.basename(archive), "app.asar");
const directory = path.dirname(path.dirname(archive)), output = path.dirname(directory);
assert.equal(path.basename(directory), "win-unpacked");
assert.equal(path.dirname(output), path.join(source, "test-results"));
assert.match(path.basename(output), /^pure-mcp-preview-[\w-]+$/);
const metadata = JSON.parse(fs.readFileSync(path.join(archive, "package.json"), "utf8"));
assert.equal(metadata.version, "1.0.0");
assert.equal(metadata.xinyingLocalPreview, "pure-mcp-local-v1");
const fixture = path.join(source, "scripts/fixtures/official-mcp-ui.cjs");
assert.equal(fs.realpathSync(fixture), fixture);
app.getAppPath = () => archive;
process.resourcesPath = path.dirname(archive);
// Only this new fixture process gets the development fixture's argv contract.
process.argv = [process.argv[0], __filename, archive, temporary];
require(fixture);
