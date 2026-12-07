import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { preparePortraitImageUpload, assertPreparedPortraitUpload } from "../src/main/official-mcp/portrait-image-upload";
import type { ReferenceAsset } from "../src/shared/contracts";
import { pngImageFixture } from "./fixtures/png-image";

describe("bounded, original-preserving portrait upload copies", () => {
  let temporary: string;
  beforeEach(() => { temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-portrait-image-copy-")); });
  afterEach(() => {
    vi.restoreAllMocks();
    const target = path.resolve(temporary);
    if (path.dirname(target) !== os.tmpdir() || !path.basename(target).startsWith("xinying-portrait-image-copy-")) throw Error("Unexpected fixture directory");
    fs.rmSync(target, { recursive: true, force: true });
  });
  const digest = (bytes: Buffer) => crypto.createHash("sha256").update(bytes).digest("hex");
  function reference(bytes: Buffer, extension = "png", mimeType = "image/png"): ReferenceAsset {
    const filePath = path.join(temporary, `original.${extension}`); fs.writeFileSync(filePath, bytes);
    return { id: "ref-one", name: `original.${extension}`, filePath, fileSize: bytes.length, sha256: digest(bytes), mimeType, position: 0 } as ReferenceAsset;
  }
  const output = () => path.join(temporary, "job", "copies");
  const prepare = (ref: ReferenceAsset) => preparePortraitImageUpload(ref, output(), () => {});

  it.each([[300, 300], [6000, 300], [320, 6000]])("keeps compliant %s × %s original bytes and path", async (width, height) => {
    const bytes = pngImageFixture("valid", width, height), ref = reference(bytes);
    expect(await prepare(ref)).toEqual({ upload: ref });
    expect(fs.readFileSync(ref.filePath)).toEqual(bytes); expect(fs.existsSync(output())).toBe(false);
  });
  it("scales the actual failing 6336 × 2688 shape to 6000 × 2545 without cropping or replacing the original", async () => {
    const bytes = pngImageFixture("wide", 6336, 2688), ref = reference(bytes), snapshot = structuredClone(ref);
    const result = await prepare(ref), again = await prepare(ref);
    expect(result.copy).toMatchObject({ referenceId: ref.id, sourceWidth: 6336, sourceHeight: 2688, width: 6000, height: 2545, sourceSha256: ref.sha256 });
    expect(result).toEqual(again); expect(result.upload.filePath).not.toBe(ref.filePath);
    expect(result.upload.sha256).not.toBe(ref.sha256); expect(result.upload.sha256).toBe(digest(fs.readFileSync(result.upload.filePath)));
    expect(await sharp(result.upload.filePath).metadata()).toMatchObject({ format: "png", width: 6000, height: 2545 });
    expect(ref).toEqual(snapshot); expect(fs.readFileSync(ref.filePath)).toEqual(bytes);
    await expect(assertPreparedPortraitUpload(ref, result)).resolves.toBeUndefined();
  });
  it("preserves PNG alpha in the upload copy", async () => {
    const bytes = await sharp({ create: { width: 6010, height: 400, channels: 4, background: { r: 20, g: 30, b: 40, alpha: 0.5 } } }).png().toBuffer();
    const result = await prepare(reference(bytes));
    expect(await sharp(result.upload.filePath).metadata()).toMatchObject({ hasAlpha: true, channels: 4, width: 6000 });
  });
  it("accepts virtualized directory spellings only when their actual directory identity matches", async () => {
    const ref = reference(pngImageFixture("virtualized", 6200, 400)), alias = path.join(temporary, "LocalCache", "copies");
    fs.mkdirSync(alias, { recursive: true });
    const realpath = fs.promises.realpath.bind(fs.promises), lstat = fs.promises.lstat.bind(fs.promises);
    vi.spyOn(fs.promises, "realpath").mockImplementation((async value => path.resolve(String(value)) === output() ? alias : realpath(value)) as typeof fs.promises.realpath);
    vi.spyOn(fs.promises, "lstat").mockImplementation(((value, options) => lstat(path.resolve(String(value)) === alias ? output() : value, options)) as typeof fs.promises.lstat);
    const result = await prepare(ref), again = await prepare(ref);
    expect(result.copy).toMatchObject({ width: 6000, sourceWidth: 6200 }); expect(again).toEqual(result);
    expect(result.upload.filePath).toBe(path.join(output(), `portrait-image-v1-${ref.sha256}.png`));
    expect(fs.readFileSync(ref.filePath)).toEqual(pngImageFixture("virtualized", 6200, 400));
    await expect(assertPreparedPortraitUpload(ref, result)).resolves.toBeUndefined();
  });
  it("rejects a different real directory even if it has the expected path shape", async () => {
    const ref = reference(pngImageFixture("different-directory", 6200, 400)), other = path.join(temporary, "other-job", "copies");
    fs.mkdirSync(other, { recursive: true });
    vi.spyOn(fs.promises, "realpath").mockResolvedValue(other);
    const error = await prepare(ref).catch(error => error);
    expect(error).toMatchObject({ code: "OFFICIAL_PORTRAIT_IMAGE_INVALID" }); expect(error.message).not.toContain(temporary);
    expect(fs.readdirSync(output())).toEqual([]); expect(fs.readdirSync(other)).toEqual([]);
  });
  it("fails closed when the filesystem cannot provide a stable directory identifier", async () => {
    const ref = reference(pngImageFixture("unidentified-directory", 6200, 400)), lstat = fs.promises.lstat.bind(fs.promises);
    vi.spyOn(fs.promises, "lstat").mockImplementation((async (value, options) => {
      const stat = await lstat(value, options);
      return path.resolve(String(value)) === output() ? Object.assign(stat, { ino: 0n }) : stat;
    }) as typeof fs.promises.lstat);
    await expect(prepare(ref)).rejects.toMatchObject({ code: "OFFICIAL_PORTRAIT_IMAGE_INVALID" });
    expect(fs.readdirSync(output())).toEqual([]);
  });
  it("redacts directory lookup errors and stops before creating an upload copy", async () => {
    const ref = reference(pngImageFixture("unreadable-directory", 6200, 400));
    vi.spyOn(fs.promises, "realpath").mockRejectedValue(Error(`Access denied: ${temporary}`));
    const error = await prepare(ref).catch(error => error);
    expect(error).toMatchObject({ code: "OFFICIAL_PORTRAIT_IMAGE_INVALID" }); expect(error.message).not.toContain(temporary);
    expect(fs.readdirSync(output())).toEqual([]);
  });
  it.each(["directory", "parent"])("rejects a real %s junction or symlink without writing a copy to its destination", async where => {
    const ref = reference(pngImageFixture("linked-directory", 6200, 400)), other = path.join(temporary, "elsewhere");
    fs.mkdirSync(other); fs.mkdirSync(path.dirname(output()), { recursive: true });
    const link = where === "directory" ? output() : path.dirname(output());
    if (where === "parent") fs.rmdirSync(link);
    fs.symlinkSync(other, link, process.platform === "win32" ? "junction" : "dir");
    await expect(prepare(ref)).rejects.toMatchObject({ code: "OFFICIAL_PORTRAIT_IMAGE_INVALID" });
    expect(fs.readdirSync(other).filter(name => name.startsWith("portrait-image-v1-"))).toEqual([]);
    if (where === "parent" && fs.existsSync(path.join(other, "copies"))) expect(fs.readdirSync(path.join(other, "copies"))).toEqual([]);
  });
  it("rejects a directory replacement during copy writing, even if the generated bytes are valid", async () => {
    const ref = reference(pngImageFixture("directory-swap", 6200, 400)), retained = path.join(temporary, "retained-original-directory");
    const write = fs.promises.writeFile.bind(fs.promises);
    vi.spyOn(fs.promises, "writeFile").mockImplementation((async (file, data, options) => {
      if (path.dirname(String(file)) === output()) { fs.renameSync(output(), retained); fs.mkdirSync(output()); }
      return write(file, data, options);
    }) as typeof fs.promises.writeFile);
    await expect(prepare(ref)).rejects.toMatchObject({ code: "OFFICIAL_PORTRAIT_IMAGE_INVALID" });
    expect(fs.readFileSync(ref.filePath)).toEqual(pngImageFixture("directory-swap", 6200, 400));
  });
  it("orients JPEGs before proportional resizing and does not change file format", async () => {
    const bytes = await sharp({ create: { width: 6200, height: 500, channels: 3, background: "#456789" } }).jpeg().withMetadata({ orientation: 6 }).toBuffer();
    const ref = reference(bytes, "jpg", "image/jpeg"), result = await prepare(ref);
    expect(result.copy).toMatchObject({ sourceWidth: 500, sourceHeight: 6200, width: 484, height: 6000 });
    expect(await sharp(result.upload.filePath).metadata()).toMatchObject({ format: "jpeg", width: 484, height: 6000 });
    expect(fs.readFileSync(ref.filePath)).toEqual(bytes);
  });
  it.each([[299, 500], [7000, 300], [1000, 200]])("stops impossible %s × %s dimensions without enlargement, stretching or a copy", async (width, height) => {
    const ref = reference(pngImageFixture("invalid", width, height));
    await expect(prepare(ref)).rejects.toMatchObject({ code: "OFFICIAL_PORTRAIT_IMAGE_DIMENSIONS", message: expect.stringContaining("300–6000") });
    expect(fs.existsSync(output())).toBe(false);
  });
  it("stops damaged images and does not expose their path", async () => {
    const ref = reference(Buffer.from("not an image"));
    const error = await prepare(ref).catch(error => error);
    expect(error.code).toBe("OFFICIAL_PORTRAIT_IMAGE_INVALID"); expect(error.message).not.toContain(temporary);
    expect(fs.existsSync(output())).toBe(false);
  });
  it("stops changed original bytes before conversion", async () => {
    const ref = reference(pngImageFixture()); fs.writeFileSync(ref.filePath, Buffer.alloc(ref.fileSize));
    await expect(prepare(ref)).rejects.toMatchObject({ code: "REFERENCE_CHANGED" });
    expect(fs.existsSync(output())).toBe(false);
  });
  it("never overwrites or silently regenerates a damaged existing upload copy", async () => {
    const bytes = pngImageFixture("wide", 6200, 400), ref = reference(bytes), result = await prepare(ref);
    fs.writeFileSync(result.upload.filePath, "changed copy");
    await expect(prepare(ref)).rejects.toMatchObject({ code: "REFERENCE_CHANGED" });
    expect(fs.readFileSync(result.upload.filePath, "utf8")).toBe("changed copy"); expect(fs.readFileSync(ref.filePath)).toEqual(bytes);
  });
  it.each(["original", "copy"])("checks %s bytes again at the actual upload boundary", async target => {
    const ref = reference(pngImageFixture("wide", 6200, 400)), result = await prepare(ref);
    const changed = target === "original" ? ref : result.upload; fs.writeFileSync(changed.filePath, Buffer.alloc(changed.fileSize));
    await expect(assertPreparedPortraitUpload(ref, result)).rejects.toMatchObject({ code: "REFERENCE_CHANGED" });
  });
  it("respects cancellation/identity guards before writing a derived file", async () => {
    const ref = reference(pngImageFixture("wide", 6200, 400)); let calls = 0;
    await expect(preparePortraitImageUpload(ref, output(), () => { if (++calls > 3) throw Error("cancelled"); })).rejects.toThrow("cancelled");
    expect(fs.existsSync(output())).toBe(false);
  });
});
