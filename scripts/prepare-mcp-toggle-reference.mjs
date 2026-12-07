// Deterministic, person-free integration-test input; never a user asset.
import fs from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import sharp from "sharp";

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const folder = path.join(root, "test-results", "mcp-toggle-matrix-20261203");
const file = path.join(folder, "person-free-test.png");
if (fs.existsSync(file)) throw Error("Test reference already exists; inspect and reuse it instead of overwriting");
fs.mkdirSync(folder, { recursive: true });
const svg = '<svg xmlns="http://www.w3.org/2000/svg" width="640" height="640"><rect width="640" height="640" fill="#eee8df"/><rect x="0" y="435" width="640" height="205" fill="#d6caba"/><ellipse cx="320" cy="464" rx="158" ry="29" fill="#b7ac9b"/><rect x="215" y="240" width="180" height="214" rx="34" fill="#fefcf7"/><ellipse cx="305" cy="242" rx="90" ry="24" fill="#c7bdae"/><ellipse cx="305" cy="246" rx="75" ry="15" fill="#665646"/><path d="M396 275C487 262 491 399 395 389" fill="none" stroke="#fefcf7" stroke-width="26"/></svg>';
await sharp(Buffer.from(svg)).png().toFile(file);
const bytes = fs.readFileSync(file);
console.log(JSON.stringify({ file, size: bytes.length, sha256: createHash("sha256").update(bytes).digest("hex"), containsPerson: false, provenance: "deterministic geometric cup; no people or user material" }));
