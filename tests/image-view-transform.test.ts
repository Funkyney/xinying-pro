import { describe, expect, it } from "vitest";
import { boundImageView, imageFitScale, zoomImageView } from "../src/renderer/image-view-transform";

describe("image detail viewport geometry", () => {
  const image = { width: 4000, height: 2000 }, viewport = { width: 1000, height: 600 };
  it("fits portrait and landscape without cropping or enlarging small files", () => {
    expect(imageFitScale(image, viewport)).toBe(.25);
    expect(imageFitScale({ width: 2000, height: 4000 }, viewport)).toBe(.15);
    expect(imageFitScale({ width: 200, height: 100 }, viewport)).toBe(1);
    expect(imageFitScale(image, { width: 0, height: 0 })).toBe(1);
  });
  it("keeps the point under the cursor stationary during zoom", () => {
    const original = { scale: .5, x: 100, y: -50 }, anchor = { x: 220, y: 100 };
    const next = zoomImageView(original, 1, anchor, image, viewport);
    expect(next).toEqual({ scale: 1, x: -20, y: -200 });
    expect((anchor.x - original.x) / original.scale).toBe((anchor.x - next.x) / next.scale);
    expect((anchor.y - original.y) / original.scale).toBe((anchor.y - next.y) / next.scale);
  });
  it("bounds dragging so the image cannot be lost beyond an edge", () => {
    expect(boundImageView({ scale: 1, x: 9999, y: -9999 }, image, viewport)).toEqual({ scale: 1, x: 1500, y: -700 });
    expect(boundImageView({ scale: .25, x: 99, y: -50 }, image, viewport)).toEqual({ scale: .25, x: 0, y: 0 });
  });
  it("bounds zoom extremes and restores a stable view after a resize", () => {
    expect(zoomImageView({ scale: .25, x: 0, y: 0 }, 99, { x: 0, y: 0 }, image, viewport).scale).toBe(8);
    expect(boundImageView({ scale: -1, x: NaN, y: Infinity }, image, viewport)).toEqual({ scale: .0625, x: 0, y: 0 });
    expect(boundImageView({ scale: NaN, x: 0, y: 0 }, image, viewport).scale).toBe(.25);
    expect(boundImageView({ scale: .5, x: 500, y: 300 }, image, { width: 1800, height: 900 })).toEqual({ scale: .5, x: 100, y: 50 });
  });
});
