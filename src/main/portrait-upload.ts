import path from "node:path";
import type { Locator } from "playwright-core";

export interface PortraitUploadRow {
  fileName: string;
  uploading: boolean;
  previewUrl: string;
  nameInputPresent: boolean;
  displayName?: string;
}

/** DOM only: uploading placeholders deliberately have editable name inputs too. */
export function readPortraitUploadRows(elements: Element[]): PortraitUploadRow[] {
  return elements.map(element => ({
    fileName: (element.querySelector(".card_header > div")?.textContent ?? "").trim(),
    uploading: Boolean(element.querySelector(".image_preview.uploading")),
    previewUrl: element.querySelector(".image_preview:not(.uploading) img")?.getAttribute("src") ?? "",
    nameInputPresent: element.querySelectorAll("input[placeholder*='人像名称']").length === 1,
    displayName: element.querySelector<HTMLInputElement>("input[placeholder*='人像名称']")?.value ?? "",
  }));
}

export function portraitUploadFileNames(filePaths: readonly string[]): string[] | null {
  const names = filePaths.map(file => path.win32.basename(file).slice(0, 50).trim());
  return names.length > 0 && names.every(Boolean) && new Set(names).size === names.length ? names : null;
}

function completed(row: PortraitUploadRow): boolean {
  if (row.uploading || !row.nameInputPresent) return false;
  try {
    const url = new URL(row.previewUrl);
    return url.protocol === "https:" && !url.username && !url.password;
  } catch { return false; }
}

/** Native saved rows use completion order, not file selection order. */
export function portraitUploadRowOrder(rows: PortraitUploadRow[], names: readonly string[]): number[] | null {
  if (!names.length || new Set(names).size !== names.length || rows.length !== names.length || !rows.every(completed)) return null;
  const order = names.map(name => rows.findIndex(row => row.fileName === name));
  return order.every(index => index >= 0) && new Set(order).size === names.length ? order : null;
}

type UploadFailure = { status: "failed"; code: string; message: string };
type UploadReady = { status: "ready"; order: number[] };
export interface PortraitUploadSnapshot { rows: PortraitUploadRow[]; failure?: string }

export async function waitForPortraitUploadRows(
  read: () => Promise<PortraitUploadSnapshot>,
  names: readonly string[],
  options: { timeoutMs?: number; pollMs?: number } = {},
): Promise<UploadReady | UploadFailure> {
  const started = Date.now();
  if (!names.length || new Set(names).size !== names.length) return identityFailure();
  while (true) {
    const snapshot = await read();
    if (snapshot.failure) return { status: "failed", code: "PORTRAIT_UPLOAD_REJECTED", message: snapshot.failure };
    const order = portraitUploadRowOrder(snapshot.rows, names);
    if (order) return { status: "ready", order };
    if (snapshot.rows.length > names.length
      || (snapshot.rows.length === names.length && snapshot.rows.every(completed))) return identityFailure();
    if (Date.now() - started >= (options.timeoutMs ?? 90_000)) {
      return { status: "failed", code: "PORTRAIT_UPLOAD_TIMEOUT", message: `心影未在规定时间内完成 ${names.length} 项人像素材的上传或解析；未点击授权提交` };
    }
    await new Promise(resolve => setTimeout(resolve, options.pollMs ?? 250));
  }
}

const identityFailure = (): UploadFailure => ({
  status: "failed", code: "PORTRAIT_UPLOAD_IDENTITY_UNCONFIRMED",
  message: "无法按文件名唯一核对本批已上传人像素材，已停止；不会按行号猜测或提交其他素材",
});

export async function waitForPortraitUpload(dialog: Locator, filePaths: readonly string[], timeoutMs: number): Promise<UploadReady | UploadFailure> {
  const names = portraitUploadFileNames(filePaths);
  if (!names) return identityFailure();
  return waitForPortraitUploadRows(async () => {
    const failures = dialog.getByText(/上传失败|文件不支持|素材解析失败|图片校验失败|视频校验失败/).filter({ visible: true }).first();
    return {
      rows: await dialog.locator(".image_card_wrapper").filter({ visible: true }).evaluateAll(readPortraitUploadRows),
      failure: (await failures.count()) > 0 ? (await failures.innerText()).trim() : undefined,
    };
  }, names, { timeoutMs });
}

/** Recheck after metadata/scopes: a remount or user edit must not submit mismatched rows. */
export async function portraitUploadMetadataMatches(dialog: Locator, entries: ReadonlyArray<{ filePath: string; displayName: string }>): Promise<boolean> {
  const names = portraitUploadFileNames(entries.map(entry => entry.filePath));
  if (!names) return false;
  const rows = await dialog.locator(".image_card_wrapper").filter({ visible: true }).evaluateAll(readPortraitUploadRows);
  const order = portraitUploadRowOrder(rows, names);
  return Boolean(order && entries.every((entry, index) => rows[order[index]].displayName === entry.displayName));
}

/** Bare ID arrays have no documented association with input/completion order. */
export function namedPortraitUploadReceiptIds(payload: unknown, names: readonly string[]): Map<string, string> {
  const object = (value: unknown): Record<string, unknown> => value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
  const root = object(payload), data = object(root.data);
  if (!names.length || new Set(names).size !== names.length) return new Map();
  for (const candidate of [data.items, data.list]) {
    if (!Array.isArray(candidate) || candidate.length !== names.length) continue;
    const ids = new Map<string, string>();
    for (const item of candidate) {
      const record = object(item), name = record.display_name, id = record.portrait_id ?? record.portraitId;
      if (typeof name !== "string" || !names.includes(name) || ids.has(name)
        || !(typeof id === "string" && id.trim() || typeof id === "number" && Number.isSafeInteger(id) && id > 0)) break;
      ids.set(name, String(id).trim());
    }
    if (ids.size === names.length && new Set(ids.values()).size === ids.size) return ids;
  }
  return new Map();
}
