import { createHash } from "node:crypto";
import { deflateSync } from "node:zlib";

/** Real, small synchronous PNGs for upload orchestration tests. No fake image
 * headers or metadata mocks: the production dimension reader decodes these. */
export function pngImageFixture(label = "fixture", width = 320, height = 320): Buffer {
  const chunk = (name: string, data: Buffer) => {
    const type = Buffer.from(name), bytes = Buffer.concat([type, data]);
    let crc = 0xffffffff;
    for (const byte of bytes) { crc ^= byte; for (let bit = 0; bit < 8; bit++) crc = (crc >>> 1) ^ (crc & 1 ? 0xedb88320 : 0); }
    const prefix = Buffer.alloc(4), suffix = Buffer.alloc(4);
    prefix.writeUInt32BE(data.length); suffix.writeUInt32BE((crc ^ 0xffffffff) >>> 0);
    return Buffer.concat([prefix, bytes, suffix]);
  };
  const header = Buffer.alloc(13); header.writeUInt32BE(width); header.writeUInt32BE(height, 4); header[8] = 8; header[9] = 2;
  const row = Buffer.alloc(1 + width * 3); row.fill(createHash("sha256").update(label).digest().subarray(0, 3), 1);
  const pixels = Buffer.alloc(row.length * height); for (let y = 0; y < height; y++) row.copy(pixels, y * row.length);
  return Buffer.concat([Buffer.from("89504e470d0a1a0a", "hex"), chunk("IHDR", header), chunk("IDAT", deflateSync(pixels)), chunk("IEND", Buffer.alloc(0))]);
}
