import type { Locator, Page } from "playwright-core";
import { AppError } from "../core/errors";
import type { SelectorPack } from "./selector-pack";

type MediaKind = "image" | "video" | "audio";
const extensions: Record<MediaKind, Set<string>> = {
  image: new Set([".png", ".jpg", ".jpeg", ".webp", ".gif", ".avif", ".bmp", ".tif", ".tiff", ".heic", ".heif"]),
  video: new Set([".mp4", ".mov", ".webm", ".mkv", ".m4v", ".avi", ".f4v"]),
  audio: new Set([".wav", ".mp3", ".m4a", ".aac", ".ogg", ".flac", ".ape", ".alac", ".opus", ".aiff"]),
};

/** A generic chat attachment picker is not a generation-material picker. */
export function acceptsOnlyMediaKind(accept: string, kind: MediaKind): boolean {
  const tokens = accept.toLowerCase().split(",").map(token => token.trim()).filter(Boolean);
  return tokens.length > 0 && tokens.every(token => token.startsWith(`${kind}/`) || extensions[kind].has(token));
}

async function dedicatedInputs(scope: Locator, kind: MediaKind): Promise<Locator[]> {
  const inputs = scope.locator("input[type='file']");
  const accepts = await inputs.evaluateAll(nodes => nodes.map(node => (node as HTMLInputElement).accept));
  return accepts.flatMap((accept, index) => acceptsOnlyMediaKind(accept, kind) ? [inputs.nth(index)] : []);
}

/** Match a live composer or its own ARIA-linked teleported menu, never a global first input. */
export async function referenceUploadInput(page: Page, selectors: SelectorPack["generation"], kind: MediaKind, frame?: "首帧" | "尾帧"): Promise<Locator> {
  const composers = page.locator(selectors.composer.join(", ")).filter({ visible: true });
  if (await composers.count() !== 1) throw new AppError("REFERENCE_UPLOAD_INPUT_UNCONFIRMED", "无法唯一确认当前生成编辑器，未上传素材；请检查原网页后更新心影Pro");
  const composer = composers.first();
  const pick = (inputs: Locator[]): Locator | undefined => frame
    ? inputs.length === 2 ? inputs[frame === "首帧" ? 0 : 1] : inputs.length === 1 ? inputs[0] : undefined
    : inputs.length === 1 ? inputs[0] : undefined;
  const direct = pick(await dedicatedInputs(composer, kind));
  if (direct) return direct;
  const triggers = frame
    ? [`.ContentChatUploadItem:has-text('${frame}') [aria-haspopup='menu']`]
    : kind === "image" ? selectors.imageUploadTrigger : kind === "video" ? selectors.videoUploadTrigger : selectors.audioUploadTrigger;
  let trigger: Locator | undefined;
  for (const selector of triggers) {
    const candidates = page.locator(selector).filter({ visible: true });
    const root = await composer.elementHandle();
    if (!root) break;
    try {
      const scoped = await candidates.evaluateAll((nodes, parent) => nodes.flatMap((node, index) => parent?.contains(node) ? [index] : []), root);
      if (scoped.length === 1) { trigger = candidates.nth(scoped[0]); break; }
    } finally { await root.dispose(); }
  }
  if (!trigger) throw new AppError("REFERENCE_UPLOAD_INPUT_UNCONFIRMED", `找不到当前生成编辑器的${frame ?? ({ image: "图片", video: "视频", audio: "音频" }[kind])}专用上传入口，未使用通用附件入口`);
  const linkedInput = async (): Promise<Locator | undefined> => {
    const ids = ((await trigger!.getAttribute("aria-controls")) || (await trigger!.getAttribute("aria-owns")) || (await trigger!.getAttribute("aria-describedby")) || "").split(/\s+/).filter(Boolean);
    const inputs: Locator[] = [];
    for (const id of ids) {
      const escaped = await page.evaluate(value => CSS.escape(value), id);
      const menu = page.locator(`#${escaped}`);
      if (await menu.count() === 1) inputs.push(...await dedicatedInputs(menu, kind));
    }
    return inputs.length === 1 ? inputs[0] : undefined;
  };
  let input = await linkedInput();
  if (input) return input;
  // Lazy-mounted menus are opened once; only the exact trigger's linked menu
  // may supply a file input, including when other hidden menus are present.
  if (await trigger.getAttribute("aria-expanded") !== "true") await trigger.evaluate(node => (node as HTMLElement).click());
  const deadline = Date.now() + 3_000;
  while (Date.now() < deadline) {
    input = await linkedInput();
    if (input) return input;
    const mounted = pick(await dedicatedInputs(composer, kind));
    if (mounted) return mounted;
    await page.waitForTimeout(100);
  }
  throw new AppError("REFERENCE_UPLOAD_INPUT_UNCONFIRMED", "官网未提供可核验的专用素材上传框，已停止；不会尝试通用附件或隐藏编辑器");
}

export interface MaterialUploadSnapshot { count: number; pending: boolean; failure?: string }

/** Keep the normal upload window while there is real activity, fail early when nothing starts. */
export async function waitForMaterialUpload(read: () => Promise<MaterialUploadSnapshot>, expected: number, options: {
  timeoutMs?: number; idleMs?: number; pollMs?: number; onProgress?: (count: number, pending: boolean) => void;
} = {}): Promise<void> {
  const started = Date.now();
  let changedAt = started, lastCount = -1, lastPending: boolean | undefined;
  while (true) {
    const state = await read();
    if (state.failure) throw new AppError("MATERIAL_UPLOAD_REJECTED", `心影素材上传被拒绝：${state.failure}；已停止，未重复上传或提交生成`);
    if (state.count !== lastCount || state.pending !== lastPending) {
      changedAt = Date.now(); lastCount = state.count; lastPending = state.pending;
      options.onProgress?.(state.count, state.pending);
    }
    if (state.count >= expected && !state.pending) return;
    if (!state.pending && Date.now() - changedAt >= (options.idleMs ?? 15_000)) throw new AppError("MATERIAL_UPLOAD_NOT_STARTED", `心影生成素材槽仅确认 ${state.count}/${expected} 项，且未检测到正在上传；已停止等待，不会清空后重复上传`);
    if (Date.now() - started >= (options.timeoutMs ?? 90_000)) throw new AppError("MATERIAL_UPLOAD_TIMEOUT", `等待心影素材上传确认超时（${state.count}/${expected}）；保留页面素材，未重复上传或提交生成`);
    await new Promise(resolve => setTimeout(resolve, options.pollMs ?? 250));
  }
}
