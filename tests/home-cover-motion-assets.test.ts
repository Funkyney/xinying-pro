import { createHash } from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { describe, expect, it } from "vitest";

const assets = path.resolve("src/renderer/assets");
const sha = (name: string) => createHash("sha256").update(fs.readFileSync(path.join(assets, name))).digest("hex");

describe("default visible lake motion assets", () => {
  it.each(["day", "night"])("ships a verified silent %s loop with actual regional motion, not a still in a video container", theme => {
    const name = `floating-logo-lake-motion-${theme}.mp4`;
    const report = JSON.parse(fs.readFileSync(path.join(assets, `${name}.json`), "utf8"));
    expect(report.generator).toBe("offline-visible-lake-motion-v3");
    expect(report.output).toMatchObject({
      path: `src/renderer/assets/${name}`, sha256: sha(name), width: 1600, height: 668,
      fps: 24, frames: 192, durationSeconds: 8, codec: "h264", pixelFormat: "yuv420p", audioStreams: 0, fastStart: true,
    });
    expect(report.output.bytes).toBe(fs.statSync(path.join(assets, name)).size);
    expect(report.output.bytes).toBeLessThanOrEqual(8 * 1024 * 1024);
    const evidence = report.motion.rawEvidence;
    expect(evidence.periodEndpointVsFirst.max_8bit).toBe(0);
    // Necessary regression checks only; pixel changes do not establish natural
    // motion, a pleasing look or native playback smoothness.
    expect(evidence.regionFirstToQuarter.logo.mae_8bit).toBeGreaterThan(5);
    // The graphite night water has much less luminance range than daylight.
    expect(evidence.regionFirstToQuarter.lake.mae_8bit).toBeGreaterThan(theme === "day" ? 5 : 1);
    // This wide top band includes a few pixels of the original PNG's halo;
    // illumination may change there, but the landscape must remain stationary.
    expect(evidence.regionFirstToQuarter.sky.mae_8bit).toBeLessThan(.05);
    expect(evidence.regionFirstToQuarter.sky.max_8bit).toBeLessThanOrEqual(3);
    expect(evidence.regionFirstToQuarter.foreground_boat_core.max_8bit).toBe(0);
    expect(evidence.lastToFirst.mae_8bit / evidence.penultimateToLast.mae_8bit).toBeLessThan(1.5);
    expect(report.sourceLogo.sha256).toBe(sha("dashboard-logo-reference.png"));
    expect(report.sourceComposite.sha256).toBe(sha(theme === "day" ? "floating-logo-lake-flow-day.webp" : "floating-logo-lake-flow.webp"));
  });

  it("retains the original source and former motion assets unchanged", () => {
    expect(sha("dashboard-logo-reference.png")).toBe("362ddefd73d57d3da8c1467fbf2e0f0f7a8e8ff4aa44d34b6660715ebf37f055");
    expect(sha("floating-logo-lake-flow-day.webp")).toBe("b68c2c89e15cfeb07dc9611f27f37dc04c54a3676d7703a50ec1a864c5fffdd4");
    expect(sha("floating-logo-lake-loop-day.mp4")).toBe("e1e4c9f7d0cee192767e520b797d80567316829adb6e97379f0506b9aba524eb");
    expect(sha("floating-logo-lake-loop.mp4")).toBe("b8bcb0c921b0456b5cec62177f78e3cf135961d185aa33f2a318ffa56935622e");
  });
});
