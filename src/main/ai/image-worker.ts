import { parentPort, workerData } from "node:worker_threads";
import sharp from "sharp";

sharp.cache(false);
sharp.concurrency(1);
async function main(): Promise<void> {
  try {
    const bytes = Buffer.from(workerData.bytes as Uint8Array);
    const options = { limitInputPixels: 40_000_000, failOn: "warning" as const, pages: 1 };
    const metadata = await sharp(bytes, options).metadata();
    if (!metadata.width || !metadata.height || !["jpeg", "png", "webp", "gif", "heif"].includes(metadata.format ?? "")) throw new Error("图片格式不支持");
    const { data, info } = await sharp(bytes, options).autoOrient().resize({ width: 1536, height: 1536, fit: "inside", withoutEnlargement: true })
      .flatten({ background: "#ffffff" }).jpeg({ quality: 85 }).toBuffer({ resolveWithObject: true });
    if (data.length > 2 * 1024 * 1024) throw new Error("分析预览超过 2 MB，请缩小图片后重试");
    const rotated = [5, 6, 7, 8].includes(metadata.orientation ?? 1);
    parentPort!.postMessage({ result: { mimeType: "image/jpeg", data: data.toString("base64"), width: info.width, height: info.height,
      originalWidth: rotated ? metadata.height : metadata.width, originalHeight: rotated ? metadata.width : metadata.height, warnings: ["仅提供本地缩放后的分析预览（最长边1536像素），原图不变；本地查看不会自动发送云端或上传心影。",
        ...(metadata.hasAlpha ? ["分析预览的透明背景铺白，原图透明通道不变。"] : []),
        ...((metadata.pages ?? 1) > 1 ? ["动画仅提取第一帧，不能代表完整动作。"] : [])] } });
  } catch { parentPort!.postMessage({ error: "图片损坏、格式不支持或超过4000万像素解码上限；原文件未修改" }); }
}
void main();
