import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertNativeImageConstraints, officialImageConstraints } from "../src/main/official-mcp/image-constraints";
import type { ReferenceAsset } from "../src/shared/contracts";
import { officialImageModels20261207 } from "./official-image-models-20261207-fixture";
import { pngImageFixture } from "./fixtures/png-image";

describe("native reference dimensions on exact approved image bytes", () => {
  let root: string;
  const model = (name = "GPT Image 2 稳定版") => structuredClone(officialImageModels20261207.find(item => item.model_name === name)!);
  const reference = (name: string, bytes: Buffer): ReferenceAsset => {
    const filePath = path.join(root, name); fs.writeFileSync(filePath, bytes);
    return { id: name, name, filePath, mimeType: "image/png", fileSize: bytes.length, sha256: crypto.createHash("sha256").update(bytes).digest("hex"), projectId: "project", sourceSharedMediaId: null, position: 0, role: "other", createdAt: "" };
  };
  beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-native-image-constraints-")); });
  afterEach(() => { if (path.dirname(root) === os.tmpdir() && path.basename(root).startsWith("xinying-native-image-constraints-")) fs.rmSync(root, { recursive: true, force: true }); });
  it.each([14, 299, 3840])("accepts valid %i px images without importing video portrait minimums or modifying originals", async width => {
    const bytes = pngImageFixture("valid", width, 320), ref = reference("valid.png", bytes), guard = vi.fn();
    await expect(assertNativeImageConstraints([ref], model(), guard)).resolves.toBeUndefined();
    expect(guard).toHaveBeenCalled(); expect(fs.readFileSync(ref.filePath)).toEqual(bytes); expect(fs.readdirSync(root)).toEqual(["valid.png"]);
  });
  it("rejects the second oversized reference, corrupted content and altered snapshots without creating any files", async () => {
    const first = reference("one.png", pngImageFixture("first")), second = reference("two.png", pngImageFixture("oversized", 3841, 320));
    await expect(assertNativeImageConstraints([first, second], model(), () => {})).rejects.toMatchObject({ code: "OFFICIAL_IMAGE_REFERENCE_INVALID", message: expect.stringContaining("3841") });
    const bad = reference("corrupt.png", Buffer.from("not an image"));
    await expect(assertNativeImageConstraints([bad], model(), () => {})).rejects.toMatchObject({ code: "OFFICIAL_IMAGE_REFERENCE_INVALID" });
    fs.writeFileSync(first.filePath, "changed");
    await expect(assertNativeImageConstraints([first], model(), () => {})).rejects.toMatchObject({ code: "REFERENCE_CHANGED" });
    expect(fs.readdirSync(root).sort()).toEqual(["corrupt.png", "one.png", "two.png"]);
  });
  it("stops after revocation and never substitutes static bounds for an invalid live contract", async () => {
    const ref = reference("valid.png", pngImageFixture()), guard = vi.fn(() => { throw Error("revoked"); });
    await expect(assertNativeImageConstraints([ref], model(), guard)).rejects.toThrow("revoked");
    const malformed = model() as any; malformed.function_list[0].inputConfig.imageValidation.LongSiderange = [6000, 300];
    expect(() => officialImageConstraints(malformed)).toThrow("无法安全解析");
  });
});
