import crypto from "node:crypto";
import fs from "node:fs";
import { AppError } from "../../core/errors";
import type { ReferenceAsset } from "../../shared/contracts";

export async function assertUploadSnapshot(reference: ReferenceAsset): Promise<void> {
  try {
    const stat = await fs.promises.lstat(reference.filePath);
    if (!stat.isFile() || stat.size !== reference.fileSize) throw new Error("Snapshot is not the approved file");
    const hash = crypto.createHash("sha256");
    for await (const chunk of fs.createReadStream(reference.filePath)) hash.update(chunk);
    if (hash.digest("hex") !== reference.sha256) throw new Error("Snapshot digest changed");
  } catch {
    throw new AppError("REFERENCE_CHANGED", "素材快照发生变化或无法校验，官方通道已停止提交；未自动重复上传或生成");
  }
}
