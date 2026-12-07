import { createHash } from "node:crypto";
import type { PreparedAiAudio } from "../../src/main/ai/audio-preparation";
const sha = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
export function preparedAudio(seconds = 2.036375, sample = (index: number) => index >= 9600 && index < 22400 ? Math.round(16384 * Math.sin(index * Math.PI / 20)) : 0, chunkSamples = 16000): PreparedAiAudio {
  const pcm = Buffer.alloc(Math.round(seconds * 16000) * 2);
  for (let i = 0; i < pcm.length / 2; i++) pcm.writeInt16LE(sample(i), i * 2);
  const buffers: Buffer[] = [];
  for (let offset = 0; offset < pcm.length; offset += chunkSamples * 2) {
    const data = pcm.subarray(offset, Math.min(pcm.length, offset + chunkSamples * 2)), bytes = Buffer.alloc(44 + data.length);
    bytes.write("RIFF", 0); bytes.writeUInt32LE(36 + data.length, 4); bytes.write("WAVEfmt ", 8); bytes.writeUInt32LE(16, 16);
    bytes.writeUInt16LE(1, 20); bytes.writeUInt16LE(1, 22); bytes.writeUInt32LE(16000, 24); bytes.writeUInt32LE(32000, 28);
    bytes.writeUInt16LE(2, 32); bytes.writeUInt16LE(16, 34); bytes.write("data", 36); bytes.writeUInt32LE(data.length, 40); data.copy(bytes, 44); buffers.push(bytes);
  }
  return { sourceDurationSeconds: seconds, startSeconds: 0, endSeconds: pcm.length / 32000, durationSeconds: pcm.length / 32000, completeSource: true,
    encoding: "pcm-s16le-wav", sampleRate: 16000, channels: 1, audioSha256: sha(pcm), warnings: [],
    chunks: buffers.map((bytes, index) => ({ index, startSeconds: index * chunkSamples / 16000, endSeconds: Math.min((index + 1) * chunkSamples, pcm.length / 2) / 16000, bytes: bytes.length, sha256: sha(bytes) })),
    readChunk: async index => Buffer.from(buffers[index]) };
}
