import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { randomUUID } from "node:crypto";
import { afterEach, beforeEach, describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { fixtureRoot, fixtureSnapshot } = require("../scripts/fixtures/ai-native-files.cjs");

describe("native recycle fixture scope gates (no real recycle in unit tests)", () => {
  let root: string, nonce: string;
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-native-files-"));
    nonce = randomUUID();
    fs.writeFileSync(path.join(root, "fixture-identity.json"), JSON.stringify({ kind: "xinying-native-files", version: 1, nonce }));
  });
  afterEach(() => {
    expect(path.dirname(root)).toBe(fs.realpathSync(os.tmpdir()));
    expect(path.basename(root)).toMatch(/^xinying-native-files-[a-z0-9]+$/i);
    expect(fs.realpathSync(root)).toBe(root);
    fs.rmSync(root, { recursive: true, force: true });
  });
  it("accepts only the exact nonce-bound ordinary temporary root", () => {
    expect(fixtureRoot(root, nonce)).toBe(root);
    expect(() => fixtureRoot(root, randomUUID())).toThrow();
    expect(() => fixtureRoot(os.tmpdir(), nonce)).toThrow();
    expect(() => fixtureRoot(".", nonce)).toThrow();
    expect(() => fixtureRoot(root, "not-a-uuid")).toThrow();
  });
  it("rejects missing, oversized or extra-field identity markers", () => {
    const marker = path.join(root, "fixture-identity.json");
    fs.writeFileSync(marker, JSON.stringify({ kind: "xinying-native-files", version: 1, nonce, extra: true }));
    expect(() => fixtureRoot(root, nonce)).toThrow();
    fs.writeFileSync(marker, " ".repeat(1025)); expect(() => fixtureRoot(root, nonce)).toThrow();
    fs.unlinkSync(marker); expect(() => fixtureRoot(root, nonce)).toThrow();
  });
  it("checks exact inventory, bytes, file type, size and hard links before native dispatch", () => {
    const folder = path.join(root, "content"); fs.mkdirSync(folder);
    const file = path.join(folder, "test.bin"), bytes = Buffer.from([0, 255, 12, 4]);
    fs.writeFileSync(file, bytes); fs.mkdirSync(path.join(folder, "empty"));
    const expected = new Map([["", null], ["test.bin", bytes], ["empty", null]]);
    expect(() => fixtureSnapshot(folder, expected)).not.toThrow();
    fs.writeFileSync(file, Buffer.from([0, 255, 12, 5])); expect(() => fixtureSnapshot(folder, expected)).toThrow();
    fs.writeFileSync(file, bytes); fs.writeFileSync(path.join(folder, "extra"), "unexpected");
    expect(() => fixtureSnapshot(folder, expected)).toThrow(); fs.unlinkSync(path.join(folder, "extra"));
    fs.writeFileSync(file, Buffer.alloc(1025)); expect(() => fixtureSnapshot(folder, expected)).toThrow();
    fs.writeFileSync(file, bytes); fs.linkSync(file, path.join(root, "hardlink")); expect(() => fixtureSnapshot(folder, expected)).toThrow();
  });
});
