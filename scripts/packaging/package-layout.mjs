import fs from "node:fs";
import path from "node:path";
import assert from "node:assert/strict";
import * as asar from "@electron/asar";

/** Read the embedded identity rather than guessing from a directory name.
 * Verification only; does not run an executable, install or touch profiles. */
export function packagedLayout(directory, platform = process.platform) {
  const resources = path.join(directory, platform === "darwin" ? "Contents/Resources" : "resources");
  const archive = path.join(resources, "app.asar");
  const metadata = JSON.parse(asar.extractFile(archive, "package.json").toString("utf8"));
  const localPreview = metadata.xinyingLocalPreview === "pure-mcp-local-v1";
  if (Object.hasOwn(metadata, "xinyingLocalPreview")) assert.equal(localPreview, true, "Unknown local preview build marker");
  const product = localPreview ? "心影Pro MCP 体验版" : "心影Pro";
  const executable = platform === "darwin" ? path.join(directory, "Contents/MacOS", product) : path.join(directory, `${product}.exe`);
  assert.equal(fs.lstatSync(executable).isFile(), true); assert.equal(fs.lstatSync(executable).isSymbolicLink(), false);
  return { resources, archive, executable, metadata, localPreview };
}
