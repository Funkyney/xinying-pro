import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { beforeEach, afterEach, describe, expect, it, vi } from "vitest";
import { HomeCoverService } from "../src/main/home-cover-service";
import type { AiMediaReader } from "../src/main/ai/media";

let temporary: string, managed: string, source: string, jpeg: Buffer, service: HomeCoverService, media: Pick<AiMediaReader, "image" | "probe" | "frame">;
const digest = (file: string) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");
const request = (url: string, headers?: HeadersInit, method = "GET") => new Request(url, { headers, method });
beforeEach(async () => {
  temporary = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), "xinying-home-cover-test-")));
  managed = path.join(temporary, "home-cover"); source = path.join(temporary, "原件保留-湖面.png");
  await sharp({ create: { width: 640, height: 360, channels: 3, background: "#aabbcc" } }).png().toFile(source);
  jpeg = await sharp(source).jpeg().toBuffer();
  media = {
    image: vi.fn(async bytes => { const info = await sharp(bytes).metadata(); return { mimeType: "image/jpeg", data: jpeg.toString("base64"), width: 640, height: 360, originalWidth: info.width!, originalHeight: info.height!, warnings: [] }; }),
    probe: vi.fn(async () => ({ kind: "video", format: "mov,mp4,m4a,3gp,3g2,mj2", width: 640, height: 360, durationSeconds: 8, hasAudio: false, warnings: [] })),
    frame: vi.fn(async () => ({ mimeType: "image/jpeg", data: jpeg.toString("base64"), width: 640, height: 360, warnings: [] })),
  };
  service = new HomeCoverService(managed, media);
});
afterEach(() => {
  vi.restoreAllMocks();
  if (path.dirname(temporary) === fs.realpathSync(os.tmpdir()) && path.basename(temporary).startsWith("xinying-home-cover-test-") && fs.realpathSync(temporary) === temporary) fs.rmSync(temporary, { recursive: true, force: true });
});
const mp4 = () => {
  const file = path.join(temporary, "静音视频.mp4"), bytes = Buffer.alloc(512); bytes.write("ftyp", 4); bytes.write("isom", 8); fs.writeFileSync(file, bytes); return file;
};

describe("home cover isolated managed storage", () => {
  it("defaults to built-in motion, imports a verified copy, persists and never exposes source paths", async () => {
    const first = await service.get(); expect(first.light).toMatchObject({ mode: "builtin-motion", dynamic: true, asset: null, position: { x: 50, y: 50 } });
    const before = digest(source), next = await service.importFile(source, "light", 0);
    expect(next.revision).toBe(1); expect(next.light.mode).toBe("custom"); expect(next.dark.asset).toBeNull();
    expect(next.light.asset).toMatchObject({ name: "原件保留-湖面.png", kind: "image", mimeType: "image/png", width: 640, height: 360 });
    expect(JSON.stringify(next)).not.toContain(temporary); expect(digest(source)).toBe(before);
    expect(await new HomeCoverService(managed, media).get()).toEqual(next);
    const image = await service.response(request(next.light.asset!.url)); expect(image.status).toBe(200); expect(image.headers.get("content-type")).toBe("image/png");
    expect(createHash("sha256").update(Buffer.from(await image.arrayBuffer())).digest("hex")).toBe(before);
    const poster = await service.response(request(next.light.asset!.posterUrl)); expect(poster.status).toBe(200); expect(poster.headers.get("x-content-type-options")).toBe("nosniff");
    expect(Buffer.from(await poster.arrayBuffer())).toEqual(jpeg);
  });

  it("supports one shared asset, independent positions, revision conflicts and safe default restoration", async () => {
    const imported = await service.importFile(source, "both", 0), asset = imported.light.asset!;
    expect(imported.dark.asset?.id).toBe(asset.id);
    const moved = await service.update({ theme: "light", expectedRevision: 1, position: { x: 10, y: 80 }, dynamic: false });
    expect(moved.light.position).toEqual({ x: 10, y: 80 }); expect(moved.dark.position).toEqual({ x: 50, y: 50 });
    await expect(service.update({ theme: "dark", expectedRevision: 1, dynamic: false })).rejects.toThrow(/其他位置更新/);
    const reset = await service.reset({ theme: "light", expectedRevision: 2 }); expect(reset.light.asset).toBeNull(); expect(reset.dark.asset?.id).toBe(asset.id);
    expect((await service.response(request(asset.url))).status).toBe(200);
    const resetBoth = await service.reset({ theme: "both", expectedRevision: 3 }); expect(resetBoth.dark.asset).toBeNull();
    expect((await service.response(request(asset.url))).status).toBe(404); expect(fs.existsSync(source)).toBe(true);
    expect(fs.readdirSync(path.join(managed, "files"))).toEqual([]);
  });

  it("rejects forged image types, decoder failure, invalid dimensions and excess bytes without replacing valid config", async () => {
    const valid = await service.importFile(source, "light", 0), before = fs.readFileSync(path.join(managed, "home-cover.json"), "utf8");
    const forged = path.join(temporary, "伪装.png"); fs.writeFileSync(forged, "<svg><script>not an image</script></svg>");
    await expect(service.importFile(forged, "light", 1)).rejects.toThrow(/内容与扩展名/);
    vi.mocked(media.image).mockRejectedValueOnce(Error("decode failed")); await expect(service.importFile(source, "light", 1)).rejects.toThrow(/decode/);
    vi.mocked(media.image).mockResolvedValueOnce({ mimeType: "image/jpeg", data: jpeg.toString("base64"), width: 1, height: 1, warnings: [] });
    await expect(service.importFile(source, "light", 1)).rejects.toThrow(/至少需320/);
    const huge = path.join(temporary, "太大.mp4"); fs.writeFileSync(huge, "x"); fs.truncateSync(huge, 256 * 1024 * 1024 + 1);
    await expect(service.importFile(huge, "light", 1)).rejects.toThrow(/256 MB/);
    expect(await service.get()).toEqual(valid); expect(fs.readFileSync(path.join(managed, "home-cover.json"), "utf8")).toBe(before);
    expect(fs.readdirSync(path.join(managed, "files"))).toHaveLength(2);
  });

  it("validates actual video container/track/duration and provides a seekable muted-client asset plus safe poster", async () => {
    const file = mp4(), before = digest(file), next = await service.importFile(file, "both", 0), asset = next.light.asset!;
    expect(asset).toMatchObject({ kind: "video", mimeType: "video/mp4", durationSeconds: 8 }); expect(media.frame).toHaveBeenCalledWith(expect.stringContaining(path.join("home-cover", "files")), 0);
    const range = await service.response(request(asset.url, { Range: "bytes=4-11" })); expect(range.status).toBe(206); expect(range.headers.get("content-range")).toBe("bytes 4-11/512"); expect(await range.text()).toBe("ftypisom");
    const head = await service.response(request(asset.url, undefined, "HEAD")); expect(head.headers.get("content-length")).toBe("512"); expect(await head.text()).toBe("");
    const invalidRange = await service.response(request(asset.url, { Range: "bytes=600-" })); expect(invalidRange.status).toBe(416);
    vi.mocked(media.probe).mockResolvedValueOnce({ kind: "audio", format: "mov,mp4", hasAudio: true, warnings: [] });
    await expect(service.importFile(file, "light", 1)).rejects.toThrow(/轨道无效/);
    vi.mocked(media.probe).mockResolvedValueOnce({ kind: "video", format: "mov,mp4", width: 640, height: 360, durationSeconds: 121, hasAudio: false, warnings: [] });
    await expect(service.importFile(file, "light", 1)).rejects.toThrow(/120秒/);
    expect(digest(file)).toBe(before); expect((await service.get()).revision).toBe(1);
  });

  it("rejects renderer path URLs, unregistered IDs, methods and linked source/managed files", async () => {
    const next = await service.importFile(source, "light", 0), asset = next.light.asset!;
    await expect(service.importFile(path.join(managed, "files", `${asset.id}.png`), "dark", 1)).rejects.toThrow(/原始素材/);
    for (const url of [`${asset.url}?path=${encodeURIComponent(source)}`, `${asset.url}/other`, "xinying-home-cover://asset/../../secret", "xinying-home-cover://asset/12345678-1234-4234-8234-123456789abc", "https://example.invalid/"]) expect((await service.response(request(url))).status).toBe(404);
    expect((await service.response(request(asset.url, undefined, "POST"))).status).toBe(404);
    const hardlink = path.join(temporary, "链接.png"); fs.linkSync(source, hardlink);
    await expect(service.importFile(hardlink, "light", 1)).rejects.toThrow(/链接/); fs.unlinkSync(hardlink);
    const copied = path.join(managed, "files", `${asset.id}.png`); fs.unlinkSync(copied); fs.linkSync(source, copied);
    expect((await service.response(request(asset.url))).status).toBe(404); expect(fs.existsSync(source)).toBe(true);
  });

  it("refuses linked managed directories and corrupt/traversal config falls back without reading arbitrary files", async () => {
    const outside = path.join(temporary, "outside"); fs.mkdirSync(outside); fs.symlinkSync(outside, managed, process.platform === "win32" ? "junction" : "dir");
    await expect(service.get()).rejects.toThrow(/链接/); expect(fs.readdirSync(outside)).toEqual([]); fs.unlinkSync(managed);
    service = new HomeCoverService(managed, media); await service.get();
    fs.writeFileSync(path.join(managed, "home-cover.json"), JSON.stringify({ schemaVersion: 1, revision: 20, assets: [{ id: "../../source", file: source }] }));
    const fresh = new HomeCoverService(managed, media), next = await fresh.get(); expect(next.revision).toBe(0); expect(next.warning).toContain("暂用默认");
    expect((await fresh.response(request("xinying-home-cover://asset/../../source"))).status).toBe(404);
    const repaired = await fresh.reset({ theme: "both", expectedRevision: 0 }); expect(repaired.warning).toBeUndefined();
  });

  it("keeps the last valid state/file if atomic config persistence fails", async () => {
    const valid = await service.importFile(source, "both", 0), file = path.join(managed, "home-cover.json"), before = fs.readFileSync(file, "utf8");
    const rename = vi.spyOn(fs.promises, "rename").mockRejectedValueOnce(Error("disk busy"));
    await expect(service.update({ theme: "both", expectedRevision: 1, dynamic: false })).rejects.toThrow(/disk busy/); rename.mockRestore();
    expect(await service.get()).toEqual(valid); expect(fs.readFileSync(file, "utf8")).toBe(before); expect(fs.readdirSync(managed).filter(name => name.endsWith(".tmp"))).toEqual([]);
    expect((await service.response(request(valid.light.asset!.url))).status).toBe(200);
  });

  it("never cleans up a destination it did not create when exclusive creation reports a collision", async () => {
    await service.get(); const open = fs.promises.open.bind(fs.promises); let existing = "";
    const collision = vi.spyOn(fs.promises, "open").mockImplementation((async (file: fs.PathLike, flags: string | number, mode?: number) => {
      if (!existing && String(file).startsWith(path.join(managed, "files")) && flags === "wx") {
        existing = String(file); fs.writeFileSync(existing, "pre-existing-do-not-remove"); throw Object.assign(Error("exclusive collision"), { code: "EEXIST" });
      }
      return open(file, flags, mode);
    }) as typeof fs.promises.open);
    await expect(service.importFile(source, "light", 0)).rejects.toThrow(/exclusive collision/); collision.mockRestore();
    expect(fs.readFileSync(existing, "utf8")).toBe("pre-existing-do-not-remove"); expect((await service.get()).revision).toBe(0);
    expect(fs.existsSync(source)).toBe(true);
  });

  it("rejects malformed positions, modes, extra paths and stale concurrent writes", async () => {
    await service.get();
    for (const patch of [{ position: { x: NaN, y: 50 } }, { position: { x: 50, y: 101 } }, { position: { x: 50, y: 50, path: source } }, { mode: "website" }, { dynamic: "yes" }, { path: source }]) {
      await expect(service.update({ theme: "light", expectedRevision: 0, ...patch } as any)).rejects.toThrow();
    }
    const one = service.update({ theme: "light", expectedRevision: 0, dynamic: false });
    const two = service.update({ theme: "dark", expectedRevision: 0, dynamic: false });
    expect((await one).revision).toBe(1); await expect(two).rejects.toThrow(/其他位置更新/); expect((await service.get()).dark.dynamic).toBe(true);
  });
});
