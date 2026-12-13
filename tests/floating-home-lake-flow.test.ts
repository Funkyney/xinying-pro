import fs from "node:fs";
import path from "node:path";
import { createHash } from "node:crypto";
import sharp from "sharp";
import { describe, expect, it } from "vitest";

const root = path.resolve(import.meta.dirname, "..");
const assets = path.join(root, "src/renderer/assets");
const digest = (file: string) => createHash("sha256").update(fs.readFileSync(file)).digest("hex");

const variants = [["light", "floating-logo-lake-flow-day.webp"], ["dark", "floating-logo-lake-flow.webp"]] as const;
const readMetadata = (file: string) => JSON.parse(fs.readFileSync(path.join(assets, `${file}.json`), "utf8"));

describe("original light-ribbon PNG lake compositing", () => {
  it.each(variants)("uses the original PNG in %s, preserves its checksum, and retains the previous visual", (theme, file) => {
    const metadata = readMetadata(file);
    expect(metadata.theme).toBe(theme);
    expect(metadata.sourceLogo.path).toBe("dashboard-logo-reference.png");
    expect(metadata.sourceLogo.sha256).toBe("362ddefd73d57d3da8c1467fbf2e0f0f7a8e8ff4aa44d34b6660715ebf37f055");
    expect(digest(path.join(assets, metadata.sourceLogo.path))).toBe(metadata.sourceLogo.sha256);
    expect(metadata.sourceLogo.vectorSubstitution).toBe(false);
    expect(digest(path.join(assets, metadata.sourcePhoto.path))).toBe(metadata.sourcePhoto.sha256);
    expect(digest(path.join(root, metadata.output.path))).toBe(metadata.output.sha256);
    expect(fs.existsSync(path.join(assets, "floating-logo-lake.webp"))).toBe(true);
  });

  it.each(variants)("ships a centred %s 2400×1000 opaque scene with the reflection inside the image", async (_theme, file) => {
    const metadata = readMetadata(file);
    const image = await sharp(path.join(root, metadata.output.path)).metadata();
    expect([image.width, image.height]).toEqual([2400, 1000]);
    expect(image.hasAlpha).toBe(false);
    expect(metadata.placement.centredHorizontally).toBe(true);
    expect(metadata.placement.waterline + metadata.placement.reflectionHeight + 2).toBeLessThan(1000);
  });

  it("keeps day bright and green, night dark, with exactly aligned source-logo and reflection placement", async () => {
    const day = readMetadata(variants[0][1]), night = readMetadata(variants[1][1]);
    expect(day.sourceLogo).toEqual(night.sourceLogo);
    expect(day.sourcePhoto).toEqual(night.sourcePhoto);
    expect(day.placement).toEqual(night.placement);
    const lakeStats = async (file: string) => sharp(path.join(assets, file))
      .extract({ left: 1800, top: 800, width: 300, height: 100 }).stats();
    const [dayLake, nightLake] = await Promise.all(variants.map(([, file]) => lakeStats(file)));
    expect(dayLake.channels[1].mean).toBeGreaterThan(dayLake.channels[0].mean * 1.2);
    expect(dayLake.channels[1].mean).toBeGreaterThan(nightLake.channels[1].mean * 3);
    // Approved night image must not change while adding the daytime variant.
    expect(digest(path.join(assets, variants[1][1]))).toBe("8cd28afda5a7322c2a0508ab622832c8ad566ccf29813ca5cb13a576fedba475");
  });

  it("only replaces the home hero and leaves project-cover fallback and layout unchanged", () => {
    const component = fs.readFileSync(path.join(root, "src/renderer/DashboardPage.tsx"), "utf8");
    const script = fs.readFileSync(path.join(root, "scripts/assets/compose-floating-lake-flow.mjs"), "utf8");
    expect(component).toContain('from "./assets/floating-logo-lake-flow.webp"');
    expect(component).toContain('from "./assets/floating-logo-lake-flow-day.webp"');
    expect(component).toContain('from "./assets/suite-landscape.jpg"');
    expect(component).toContain("蓝白流光标志");
    expect(script).not.toContain("xinying-logo.svg");
    expect(script).toContain("blend: 'screen'");
    expect(script).toContain(".flip()");
    expect(script).not.toMatch(/\b(fetch|exec|spawn)\s*\(/);
  });

  it("keeps the daylight mark and its reflection bright pearl-white without whitening the whole lake", async () => {
    const day = readMetadata(variants[0][1]);
    expect(day.daylightFinish.whiteMix).toBeGreaterThanOrEqual(.75);
    const regionWhite = async (left: number, top: number, width: number, height: number) => {
      const data = await sharp(path.join(assets, variants[0][1])).removeAlpha()
        .extract({ left, top, width, height }).raw().toBuffer();
      let white = 0, spread = 0;
      for (let i = 0; i < data.length; i += 3) {
        const min = Math.min(data[i], data[i + 1], data[i + 2]);
        white += min; spread += Math.max(data[i], data[i + 1], data[i + 2]) - min;
      }
      return { white: white / (width * height), spread: spread / (width * height) };
    };
    // Fixed visible-mark bounds from the original PNG, not its padded canvas
    // and not a brightness-selected subset of the newly composed output.
    const mark = await regionWhite(860, 170, 690, 490);
    const reflection = await regionWhite(860, 662, 690, 230);
    expect(mark.white).toBeGreaterThan(150);
    expect(mark.spread).toBeLessThan(50);
    expect(reflection.white).toBeGreaterThan(115);
  });
});
