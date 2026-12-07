/** Dialog cancellation is an outcome, never a successful export receipt. */
export interface DownloadCanceled { downloadStatus: "canceled" }
export interface DownloadPartial { downloadStatus: "partial"; savedCount: number; totalCount: number }
export const canceledDownload = (): DownloadCanceled => ({ downloadStatus: "canceled" });
export function downloadFeedback(value: unknown): { canceled?: true; error?: string } | null {
  if (!value || typeof value !== "object" || !("downloadStatus" in value)) return null;
  if (value.downloadStatus === "canceled") return { canceled: true };
  if (value.downloadStatus === "partial" && "savedCount" in value && "totalCount" in value)
    return { error: `仅保存了 ${value.savedCount} / ${value.totalCount} 个原片。下载中断，已保存的文件保留；未继续或自动重复下载。` };
  return null;
}
