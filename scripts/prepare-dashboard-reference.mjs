// A deterministic crop, not a generated replacement: retain the supplied laptop and light exactly.
import assert from "node:assert/strict";
import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import { fileURLToPath } from "node:url";
import sharp from "sharp";

const repo = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
assert.ok(process.argv[2], "Pass the user-provided 990 × 763 reference PNG");
const source = fs.readFileSync(path.resolve(process.argv[2]));
const metadata = await sharp(source).metadata();
assert.equal(metadata.width, 990); assert.equal(metadata.height, 763);
const region = { left: 0, top: 235, width: 990, height: 354 };
const output = path.join(repo, "src/renderer/assets/dashboard-macbook-reference.png");
await sharp(source).extract(region).png().toFile(output);
const original = await sharp(source).extract(region).raw().toBuffer();
const retained = await sharp(output).raw().toBuffer();
assert.ok(original.equals(retained), "Reference product pixels must not change");
process.stdout.write(`${JSON.stringify({ output, region, sourceSha256: createHash("sha256").update(source).digest("hex"), pixelsUnchanged: true }, null, 2)}\n`);
