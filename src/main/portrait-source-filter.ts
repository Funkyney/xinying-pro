import type { Locator, Page } from "playwright-core";
import { AppError } from "../core/errors";
import { webGenerationUrl } from "./web-generation-url";

/** Project-wide role-library navigation only. Never use for generating,
 * receipt matching, adopting contexts or changing the user's binding. */
export function portraitLibraryNavigation(approvedUrl: string, currentUrl: string): URL | null {
  const approved = webGenerationUrl(approvedUrl);
  try {
    const current = webGenerationUrl(currentUrl), original = new URL(currentUrl);
    // Reuse an already-open generation page in this same project, leaving its
    // conversation, prompt and reference selection untouched.
    if (current.searchParams.get("projectId") === approved.searchParams.get("projectId")
      && original.pathname === "/agentlab" && original.searchParams.get("tab") === "generation"
      && !original.searchParams.has("view") && !original.searchParams.has("homeView")) return null;
  } catch { /* A management/home page has no generation composer to reuse. */ }
  // An MCP execution-context ID is not necessarily a browser conversation.
  // Opening it can asynchronously redirect and destroy an open role picker.
  // Role lookup needs this project, not a new or substituted conversation.
  approved.searchParams.delete("sessionId");
  return approved;
}

/** Only the role picker's source filter, never application scope or consent. */
export async function selectPortraitSourceFilter(page: Page, dialog: Locator, label: "全部" | "上传人像"): Promise<void> {
  const changed = (message: string) => new AppError("PORTRAIT_FILTER_CHANGED", message);
  const trigger = dialog.locator(".filter-trigger").filter({ visible: true });
  try { await trigger.first().waitFor({ state: "visible", timeout: 5_000 }); }
  catch { throw changed("心影角色来源筛选入口尚未就绪"); }
  if (await trigger.count() !== 1) throw changed("心影角色来源筛选入口不唯一或不存在");
  if (!(await trigger.isEnabled())) throw changed("心影角色来源筛选暂不可用");
  // The current site mounts its portal asynchronously. A fixed 150 ms check
  // races that mount; clicking an already-open trigger would close it again.
  if (await trigger.getAttribute("aria-expanded") !== "true") await trigger.evaluate(element => (element as HTMLElement).click());
  const panels = page.locator(".filter-panel").filter({ visible: true });
  try { await panels.first().waitFor({ state: "visible", timeout: 5_000 }); }
  catch { throw changed("心影角色来源筛选未展开，已停止操作"); }
  if (await panels.count() !== 1) throw changed("心影存在多个角色筛选浮层，未选择或确认");
  const panel = panels.first();
  // Both 来源 and 应用范围 now contain 全部. Never use the first global tag.
  const source = panel.locator(".filter-section").filter({ hasText: /^\s*来源\s*/ });
  if (await source.count() !== 1) throw changed("心影角色筛选的来源分组不唯一或不存在");
  const exactLabel = new RegExp(`^\\s*${label}\\s*$`);
  const target = source.locator(".filter-tag").filter({ hasText: exactLabel, visible: true });
  if (await target.count() !== 1) throw changed(`心影角色来源中找不到唯一的“${label}”`);
  const disabled = await target.evaluate(element => element.getAttribute("aria-disabled") === "true"
    || element.hasAttribute("disabled") || element.classList.contains("disabled") || element.classList.contains("is-disabled"));
  if (disabled) throw changed(`心影角色来源“${label}”不可用`);
  if (!(await target.evaluate(element => element.classList.contains("active")))) {
    await target.evaluate(element => (element as HTMLElement).click());
  }
  const selected = source.locator(".filter-tag.active").filter({ hasText: exactLabel, visible: true });
  try { await selected.waitFor({ state: "visible", timeout: 3_000 }); }
  catch { throw changed(`心影未确认角色来源“${label}”，未提交筛选`); }
  if (await panels.count() !== 1 || await source.count() !== 1 || await target.count() !== 1
    || await source.locator(".filter-tag.active").count() !== 1) throw changed("心影角色来源选择发生变化，未提交筛选");
  const confirm = panel.locator(".confirm-btn").filter({ visible: true });
  if (await confirm.count() !== 1 || !(await confirm.isEnabled())) throw changed("心影角色筛选确认按钮不唯一或不可用");
  await confirm.evaluate(element => (element as HTMLElement).click());
  try { await panel.waitFor({ state: "hidden", timeout: 5_000 }); }
  catch { throw changed("心影未完成角色来源筛选，已停止操作"); }
  // Retain the existing list rendering settle allowance. Readiness of the
  // portal and selected tag is now observed, not inferred from this delay.
  await page.waitForTimeout(650);
}
