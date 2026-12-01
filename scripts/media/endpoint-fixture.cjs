// Test-only: shorten our existing eight-frame, four-color synthetic MP4 to one
// second without encoding new pictures. The last half second then contains two
// visibly different colors. This catches a near-tail first-frame extraction
// being mislabeled as the exact final frame. Never processes user media.
const assert = require("node:assert/strict");

function syntheticTailFixture(fixtures) {
  const bytes = Buffer.from(fixtures.landscape4, "base64");
  const original = Buffer.from(bytes); const scales = [];
  function visit(start, end) {
    for (let offset = start; offset < end;) {
      assert.ok(offset + 8 <= end, "Complete synthetic MP4 box header");
      const size = bytes.readUInt32BE(offset), type = bytes.toString("ascii", offset + 4, offset + 8);
      assert.ok(size >= 8 && offset + size <= end, "Bounded ordinary synthetic MP4 box");
      if (["moov", "trak", "mdia"].includes(type)) visit(offset + 8, offset + size);
      if (["mvhd", "mdhd"].includes(type)) {
        assert.equal(bytes[offset + 8], 0, "Known version-zero synthetic timeline");
        const position = offset + 20; assert.ok(position + 8 <= offset + size);
        const before = bytes.readUInt32BE(position); assert.ok(before > 0 && before < 0x40000000);
        bytes.writeUInt32BE(before * 4, position); scales.push({ type, position, before, after: before * 4 });
      }
      offset += size;
    }
  }
  visit(0, bytes.length);
  assert.deepEqual(scales.map(item => item.type).sort(), ["mdhd", "mvhd"]);
  return { bytes, original, scales };
}

module.exports = { syntheticTailFixture };
