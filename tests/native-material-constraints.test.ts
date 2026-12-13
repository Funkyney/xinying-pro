import crypto from "node:crypto";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import sharp from "sharp";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { assertNativeMaterialConstraints, metadataFailure, type NativeMaterialMetadata } from "../src/main/official-mcp/native-material-constraints";
import type { ReferenceAsset } from "../src/shared/contracts";
import type { OfficialMaterial } from "../src/main/official-mcp/plan";
import type { JsonObject } from "../src/main/official-mcp/transport";

const videoRule = () => ({ is_required: false, maxCount: 3, formats: ["mp4", "mov"], maxSize: 200, minSize: 0,
  minDuration: 2, maxDuration: 30, limitTotalDuration: 30, minFrame: 24, maxFrame: 60,
  minPixels: 409600, maxPixels: 2086876, minAspectRatio: .4, maxAspectRatio: 2.5, ShortSiderange: [300, 6000], LongSiderange: [300, 6000] });
const imageRule = () => ({ is_required: false, maxCount: 3, formats: ["png", "jpg", "jpeg"], maxSize: 30, minSize: 0,
  minAspectRatio: .4, maxAspectRatio: 2.5, ShortSiderange: [300, 6000], LongSiderange: [300, 6000] });
const audioRule = () => ({ is_required: false, maxCount: 3, formats: ["mp3", "wav"], maxSize: 15, minSize: 0, minDuration: 2, maxDuration: 30, maxTotalDuration: 30 });
const model = (): JsonObject => ({ model_name: "Synthetic native constraints", model_variant: "fixture:reference2video",
  agent_schema: { params: {}, input_slots: [{ slot: "prompt", required: true }, ...["image", "video", "audio", "firstFrame", "tailFrame"].map(slot => ({ slot, max_count: 3, required: false }))] },
  function_list: [{ inner_task_type: "reference2video", inputConfig: { imageValidation: imageRule(), videoValidation: videoRule(), audioValidation: audioRule(),
    firstFrameValidation: { ...imageRule(), maxCount: 1 }, tailFrameValidation: { ...imageRule(), maxCount: 1, is_required_first_frame: true } }, outputConfig: {} }] });
const video = (patch: Partial<NativeMaterialMetadata> = {}): NativeMaterialMetadata => ({ kind: "video", fileSize: 1024 * 1024, name: "clip.mp4", format: "mov,mp4,m4a,3gp,3g2,mj2", width: 1280, height: 720, durationSeconds: 5, frameRate: 30, ...patch });
const probedVideo = () => ({ kind: "video" as const, format: "mov,mp4,m4a,3gp,3g2,mj2", width: 1280, height: 720, durationSeconds: 5, frameRate: 30, warnings: [] });
let root: string, paths: string[];
const reference = (name: string, bytes: Buffer, mimeType = "video/mp4"): ReferenceAsset => {
  const filePath = path.join(root, name); fs.writeFileSync(filePath, bytes, { flag: "wx" }); paths.push(filePath);
  return { id: name, projectId: "fixture", sourceSharedMediaId: null, name, filePath, mimeType, fileSize: bytes.length, position: 0, role: "reference", sha256: crypto.createHash("sha256").update(bytes).digest("hex"), createdAt: "" };
};
beforeEach(() => { root = fs.mkdtempSync(path.join(os.tmpdir(), "native-material-constraints-")); paths = []; });
afterEach(() => {
  // Only these exact files created by this test are removed, no recursive path.
  for (const file of paths) { if (path.dirname(file) !== root) throw Error("Fixture escaped"); fs.unlinkSync(file); }
  fs.rmdirSync(root); vi.restoreAllMocks();
});

describe("pure decoded/official material metadata checks", () => {
  it("accepts verified video specs and independent audio rules without borrowing portrait limits", () => {
    expect(metadataFailure(video(), videoRule(), "video")).toBeUndefined();
    expect(metadataFailure({ kind: "audio", format: "wav", fileSize: 1024, durationSeconds: 15.1 }, { ...audioRule(), maxDuration: 300 }, "audio")).toBeUndefined();
  });

  it.each([
    [{ durationSeconds: undefined }, "时长"], [{ durationSeconds: 30.0001 }, "时长"], [{ durationSeconds: 1.99 }, "时长"],
    [{ frameRate: undefined }, "帧率"], [{ frameRate: 23.976 }, "帧率"], [{ frameRate: 60.01 }, "帧率"],
    [{ width: undefined }, "宽高"], [{ width: 1280, height: 300 }, "宽高比"], [{ width: 4096, height: 2160 }, "像素总量"],
    [{ width: 640, height: 280 }, "像素总量"], [{ format: undefined }, "格式"], [{ format: "wav" }, "格式"],
    [{ fileSize: undefined }, "文件大小"], [{ fileSize: 201 * 1024 * 1024 }, "上传限制"], [{ kind: "audio" }, "媒体类型"],
  ] as Array<[Partial<NativeMaterialMetadata>, string]>)("rejects missing or nonconforming actual metadata %j", (patch, reason) => {
    expect(metadataFailure(video(patch), videoRule(), "video")).toContain(reason);
  });

  it("enforces exact short/long side, lower byte size and actual format, not just filename", () => {
    expect(metadataFailure(video(), { ...videoRule(), ShortSiderange: [721, 6000] }, "video")).toContain("短边");
    expect(metadataFailure(video(), { ...videoRule(), LongSiderange: [300, 1279] }, "video")).toContain("长边");
    expect(metadataFailure(video(), { ...videoRule(), minSize: 2 }, "video")).toContain("小于");
    expect(metadataFailure(video({ name: "clip.wav" }), videoRule(), "video")).toContain("扩展名");
    expect(metadataFailure({ kind: "image", format: "gif", name: "fake.png", fileSize: 123, width: 300, height: 300 }, imageRule(), "image")).toContain("实际素材格式");
  });

  it("distinguishes explicit null maxSize from a missing limit and retains the official 500 MiB proxy ceiling", () => {
    expect(metadataFailure(video({ fileSize: 300 * 1024 * 1024 }), { ...videoRule(), maxSize: null }, "video")).toBeUndefined();
    expect(metadataFailure(video({ fileSize: 501 * 1024 * 1024 }), { ...videoRule(), maxSize: null }, "video")).toContain("上传限制");
    const missing: any = videoRule(); delete missing.maxSize;
    expect(metadataFailure(video(), missing, "video")).toContain("未明确");
  });

  it.each([{ face_authorization: { required: true } }, { if: { required: ["consent"] } }, { minDuration: 10, maxDuration: 2 }, { maxFrame: "60" }])("rejects unknown conditions or malformed constraints before using metadata: %j", patch => {
    expect(metadataFailure(video(), { ...videoRule(), ...patch }, "video")).toBeTruthy();
  });
});

describe("local immutable-original and cloud metadata preflight before upload", () => {
  it("probes approved local video/audio originals without changing or creating media", async () => {
    const v = reference("clip.mp4", Buffer.from("SYNTHETIC_PROBE_FIXTURE"));
    const a = reference("song.wav", Buffer.from("SYNTHETIC_AUDIO_FIXTURE"), "audio/wav");
    const probe = vi.fn(async file => file === v.filePath ? probedVideo() : { kind: "audio" as const, format: "wav", durationSeconds: 5, warnings: [] });
    const guard = vi.fn();
    await assertNativeMaterialConstraints([{ slot: "video", reference: v }, { slot: "audio", reference: a }], model(), guard, { probe });
    expect(probe.mock.calls.map(([file]) => file)).toEqual([v.filePath, a.filePath]);
    expect(fs.readFileSync(v.filePath).toString()).toBe("SYNTHETIC_PROBE_FIXTURE");
    expect(fs.readdirSync(root).sort()).toEqual(["clip.mp4", "song.wav"]); expect(guard).toHaveBeenCalled();
  });

  it("checks real decoded first-frame orientation and pixels with sharp, preserving the original hash", async () => {
    const jpeg = await sharp({ create: { width: 300, height: 500, channels: 3, background: "blue" } }).withMetadata({ orientation: 6 }).jpeg().toBuffer();
    const image = reference("first.jpg", jpeg, "image/jpeg");
    const declared = model(); Object.assign(declared.function_list[0].inputConfig.firstFrameValidation, { minAspectRatio: 1.5, maxAspectRatio: 2 });
    const probe = vi.fn();
    await assertNativeMaterialConstraints([{ slot: "firstFrame", reference: image }], declared, () => {}, { probe });
    expect(probe).not.toHaveBeenCalled(); expect(fs.readFileSync(image.filePath)).toEqual(jpeg);
    declared.function_list[0].inputConfig.firstFrameValidation.LongSiderange = [600, 6000];
    await expect(assertNativeMaterialConstraints([{ slot: "firstFrame", reference: image }], declared, () => {}, { probe })).rejects.toThrow("长边");
  });

  it("does not let an image extension stand in for actual decoded format", async () => {
    const png = await sharp({ create: { width: 300, height: 300, channels: 3, background: "red" } }).png().toBuffer();
    const image = reference("fake.jpg", png, "image/jpeg"), declared = model();
    declared.function_list[0].inputConfig.firstFrameValidation.formats = ["jpg", "jpeg"];
    await expect(assertNativeMaterialConstraints([{ slot: "firstFrame", reference: image }], declared, () => {}, { probe: vi.fn() })).rejects.toThrow("实际素材格式");
  });

  it("verifies hash before probing and rejects a mutation that occurs during a probe", async () => {
    const ref = reference("clip.mp4", Buffer.from("original-data"));
    const probe = vi.fn(async () => probedVideo()); ref.sha256 = "0".repeat(64);
    await expect(assertNativeMaterialConstraints([{ slot: "video", reference: ref }], model(), () => {}, { probe })).rejects.toMatchObject({ code: "REFERENCE_CHANGED" });
    expect(probe).not.toHaveBeenCalled();
    ref.sha256 = crypto.createHash("sha256").update(fs.readFileSync(ref.filePath)).digest("hex");
    probe.mockImplementation(async () => { fs.writeFileSync(ref.filePath, "changed-file!"); return probedVideo(); });
    await expect(assertNativeMaterialConstraints([{ slot: "video", reference: ref }], model(), () => {}, { probe })).rejects.toMatchObject({ code: "REFERENCE_CHANGED" });
  });

  it("stops when capability scope changes, without reading metadata or swallowing the guard", async () => {
    const ref = reference("clip.mp4", Buffer.from("synthetic")), probe = vi.fn(async () => probedVideo()); let calls = 0;
    const guard = () => { if (++calls === 3) throw Error("scope changed"); };
    await expect(assertNativeMaterialConstraints([{ slot: "video", reference: ref }], model(), guard, { probe })).rejects.toThrow("scope changed");
    expect(probe).not.toHaveBeenCalled();
  });

  it("requires trusted cloud detail metadata and applies total duration across local and cloud selections", async () => {
    const ref = reference("clip.mp4", Buffer.from("synthetic")), probe = vi.fn(async () => probedVideo());
    const cloud: OfficialMaterial = { slot: "video", value: { material_id: 7 } }, materials: OfficialMaterial[] = [{ slot: "video", reference: ref }, cloud];
    const declared = model(); declared.function_list[0].inputConfig.videoValidation.limitTotalDuration = 9;
    await expect(assertNativeMaterialConstraints(materials, declared, () => {}, { probe })).rejects.toThrow("云素材缺少已核实");
    const details = new Map([[cloud, video()]]);
    await expect(assertNativeMaterialConstraints(materials, declared, () => {}, { probe }, details)).rejects.toThrow("总时长 10 秒");
    declared.function_list[0].inputConfig.videoValidation.limitTotalDuration = 10;
    await assertNativeMaterialConstraints(materials, declared, () => {}, { probe }, details);
    details.set(cloud, video({ durationSeconds: undefined }));
    await expect(assertNativeMaterialConstraints(materials, declared, () => {}, { probe }, details)).rejects.toThrow("实际时长");
  });

  it("enforces audio totals independently and known first-frame dependency before any probe", async () => {
    const a: OfficialMaterial = { slot: "audio", value: { material_id: 1 } }, b: OfficialMaterial = { slot: "audio", value: { material_id: 2 } };
    const info: NativeMaterialMetadata = { kind: "audio", format: "mp3", fileSize: 1024, durationSeconds: 16 };
    await expect(assertNativeMaterialConstraints([a, b], model(), () => {}, { probe: vi.fn() }, new Map([[a, info], [b, info]]))).rejects.toThrow("音频参考总时长");
    const tail = reference("tail.png", Buffer.from("synthetic"), "image/png"), probe = vi.fn();
    await expect(assertNativeMaterialConstraints([{ slot: "tailFrame", reference: tail }], model(), () => {}, { probe })).rejects.toThrow("同时提供首帧");
    expect(probe).not.toHaveBeenCalled();
  });

  it("rejects unresolved conditional model constraints before reading any local reference", async () => {
    const ref = reference("clip.mp4", Buffer.from("synthetic")), declared = model(), probe = vi.fn();
    declared.function_list[0].inputConfig.textValidation = { is_required: true, if: { face_consent_required: true } };
    await expect(assertNativeMaterialConstraints([{ slot: "video", reference: ref }], declared, () => {}, { probe })).rejects.toThrow("条件约束");
    expect(probe).not.toHaveBeenCalled();
  });
});
