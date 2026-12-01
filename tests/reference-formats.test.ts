import { describe, expect, it } from "vitest";
import { PORTRAIT_FILE_EXTENSIONS, REFERENCE_FILE_EXTENSIONS, referenceMediaKindForPath } from "../src/shared/reference-formats";

describe("shared generation-reference formats", () => {
  it.each([
    ["C:\\创作资料\\人物.WEBP", "image"], ["/work/scene.JPEG", "image"],
    ["/work/folder.png/motion.MOV", "video"], ["voice.MP3", "audio"], ["voice.wav", "audio"],
  ])("classifies %s consistently for saved plans and previews", (file, kind) => {
    expect(referenceMediaKindForPath(file)).toBe(kind);
  });
  it.each(["/work/movie.webm", "/work/vector.svg", "/work/page.html", "/work/picture.png.exe", "/work/folder.webp/no-extension", "picture.webp?download=1", ""])("does not expand the local upload contract for %s", file => {
    expect(referenceMediaKindForPath(file)).toBeNull();
  });
  it("keeps native picker lists unique and excludes audio from manual portrait authorization", () => {
    expect(new Set(REFERENCE_FILE_EXTENSIONS).size).toBe(REFERENCE_FILE_EXTENSIONS.length);
    expect(REFERENCE_FILE_EXTENSIONS).toEqual(["png", "jpg", "jpeg", "webp", "mp4", "mov", "wav", "mp3"]);
    expect(PORTRAIT_FILE_EXTENSIONS).toEqual(["png", "jpg", "jpeg", "webp", "mp4", "mov"]);
  });
});
