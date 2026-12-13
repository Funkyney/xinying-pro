import crypto from "node:crypto";
import fs from "node:fs";
import path from "node:path";
import { chromium, type Browser, type Locator, type Page, type Response, type Route } from "playwright-core";
import type {
  HumanCheckpoint,
  Job,
  GenerationCapabilities,
  WebComposerInspection,
  ConversationHistoryPage,
  ConversationHistorySource,
  PlatformCatalogSnapshot,
  PlatformConversation,
  PlatformProject,
  PlatformProjectBinding,
  PlatformProjectCreateInput,
  PlatformPortrait,
  PlatformPortraitDeleteResult,
  PlatformPortraitDeleteProgress,
  PlatformResult,
  PlatformResultMediaKind,
  Project,
  PlatformWorkspace,
  PortraitAsset,
  SessionState,
} from "../shared/contracts";
import type { AppPaths } from "../core/paths";
import { AppError } from "../core/errors";
import { setLocalInputFiles } from "./local-file-upload";
import { namedPortraitUploadReceiptIds, portraitUploadFileNames, portraitUploadMetadataMatches, waitForPortraitUpload } from "./portrait-upload";
import { portraitLibraryNavigation, selectPortraitSourceFilter } from "./portrait-source-filter";
import { readRenderedPortraitCards, uniquePortraitCardIndex, type RenderedPortraitCard } from "./portrait-card-identity";
import { acceptedWebGenerationScope, assertWebGenerationScope, requestedWebGenerationScope } from "./web-generation-scope";
import { webGenerationUrl } from "./web-generation-url";
import { enrichPortraitSyncIdentities } from "../core/portrait-sync-identity";
import { inspectWebSessionMetadata, webSessionInspectionMessage } from "./web-session-inspection";
import { assertBoundWebComposer } from "./web-composer-scope";
import { createWebSessionAccessGuard } from "./web-session-access";
import { confirmedWebExecutionId, confirmedWebSubmissionUrl, recoverableWebSubmission, unconfirmedWebSubmission } from "./web-submission-recovery";
import { withSelectedConversationComposer } from "./web-composer-presentation";
import { guardedWebGenerationRequest } from "./web-generation-request";
import { assertWebMaterialOrder, waitForUploadedMaterialRun } from "./web-material-order";
import { prepareWebCompatibilitySession, type WebCompatibilitySessionStore } from "./web-compatibility-session";
import { assertWebResultScopeUnchanged, webHistoryResultOutcomes } from "./web-generation-results";
import { referenceUploadInput, waitForMaterialUpload } from "./reference-upload";
import { generationOptions } from "../shared/generation-options";
import { parseGenerationCapabilities } from "../shared/generation-capabilities";
import { historyMaterialsMatch, historySourceMatches, parseConversationHistory } from "../shared/conversation-history";
import { historyMaterialOrder, resolveHistoryMaterials } from "../shared/history-material-order";
import { emptyHistoryMaterials, historyCloudIdentity, historyComposerMaterials, historyMaterialSlots, type HistoryComposerMaterials, type HistoryMaterialSlot } from "./history-composer";
import type { SelectorPack } from "./selector-pack";
import { classifyPlatformNavigation, platformHomeUrl, sessionNavigationPriority } from "./platform-navigation";
import { parseMaterialKey, portraitMaterialKey, referenceMaterialKey } from "../shared/material-order";
import {
  assignMediaLabels,
  canonicalizePromptMaterialReferences,
  mediaKindFromMime,
  portraitMediaKindFromPreviewUrl,
  promptMaterialLabels,
} from "../shared/media";
import { canonicalPlatformOutputUrl, originalPlatformVideoUrlFromPoster } from "../shared/platform-results";
import { attachPlatformFavorites, platformFavoriteFlag } from "../shared/platform-favorites";
import { readPlatformFavoriteVideos } from "./platform-favorites";
import {
  AutomationFastPathCache,
  pageShellFingerprint,
  type FastPathLookupMode,
  type PageShellSnapshot,
} from "./automation-fast-path";
import {
  capturePageControlSnapshot,
  locatorFromDescriptor,
  locatorFromSnapshot,
  PageControlRecoveryCache,
  validateRecoveredControl,
} from "./page-control-recovery";
import {
  acceptedPageRecoveryCandidate,
  type PageRecoveryAction,
  type PageRecoveryAdvisor,
} from "./typesafe-page-recovery";

import type { ExecutionOutcome as AdapterOutcome } from "./execution-outcome";
export type { ExecutionOutcome as AdapterOutcome } from "./execution-outcome";

interface ChatTaskRef {
  projectId: string;
  sessionId: string;
  userIndex: number;
}

interface MatchedChatResponse {
  response: Locator;
  userIndex: number;
}

interface UploadedMaterialSnapshot {
  label: string;
  previewText: string;
}

interface PlatformGenerationTaskRecord {
  task_id?: string | number;
  task_name?: string;
  status?: string;
  progress?: number;
  project_id?: string;
}

interface PlatformPortraitApiRecord {
  portraitId: string;
  displayName: string;
  previewUrl: string;
  ownerType: PlatformPortrait["ownerType"];
  md5: string;
  size: number;
  mediaKind: PlatformPortrait["mediaKind"];
}

interface PlatformPortraitApiSnapshot {
  projectId: string;
  capturedAt: number;
  records: PlatformPortraitApiRecord[];
  pendingTotal: number | null;
}

interface PortraitApiSession {
  listUrl: string;
  deleteUrl: string;
  headers: Record<string, string>;
  listTemplate: Record<string, unknown>;
  teamId: string;
  originalModel: string;
}

interface PlatformCatalogApiData {
  currentRemoteId: string;
  currentWorkspaceKey: string;
  workspaces: Array<{
    key: string;
    kind: PlatformWorkspace["kind"];
    name: string;
  }>;
  projects: Array<{
    workspaceKey: string;
    remoteId: string;
    name: string;
    shortId: string;
  }>;
  customerOptions: string[];
  creationTypeOptions: string[];
}

const pageFastPathCaches = new WeakMap<Page, AutomationFastPathCache>();
const pageShellFingerprints = new WeakMap<Page, { route: string; value: Promise<string> }>();
const pageFastPathListeners = new WeakSet<Page>();

function bindFastPathCache(page: Page, cache: AutomationFastPathCache): void {
  pageFastPathCaches.set(page, cache);
  if (pageFastPathListeners.has(page)) return;
  pageFastPathListeners.add(page);
  page.on("framenavigated", (frame) => {
    if (frame === page.mainFrame()) pageShellFingerprints.delete(page);
  });
}

function pageRoute(page: Page): string {
  try {
    const url = new URL(page.url());
    return `${url.origin}${url.pathname}`;
  } catch {
    return page.url().split(/[?#]/, 1)[0] ?? page.url();
  }
}

async function pageShellFingerprintFor(page: Page): Promise<string> {
  const route = pageRoute(page);
  const cached = pageShellFingerprints.get(page);
  if (cached?.route === route) return cached.value;
  const value = page.evaluate((): Omit<PageShellSnapshot, "url"> => {
    const assetPath = (value: string): string => {
      if (!value) return "";
      try {
        return new URL(value, window.location.href).pathname;
      } catch {
        return value.split(/[?#]/, 1)[0] ?? value;
      }
    };
    const roots = Array.from(document.body?.children ?? []).slice(0, 16).map((element) => {
      const id = element.id ? `#${element.id}` : "";
      const classes = Array.from(element.classList).slice(0, 8).sort().join(".");
      return `${element.tagName.toLowerCase()}${id}${classes ? `.${classes}` : ""}`;
    });
    return {
      bodyClass: document.body?.className ?? "",
      assets: [
        ...Array.from(document.scripts).map((script) => assetPath(script.src)),
        ...Array.from(document.querySelectorAll<HTMLLinkElement>("link[rel='stylesheet']")).map((link) => assetPath(link.href)),
      ].filter(Boolean),
      roots,
    };
  }).then((snapshot) => pageShellFingerprint({ url: page.url(), ...snapshot })).catch(() => pageShellFingerprint({
    url: page.url(),
    bodyClass: "",
    assets: [],
    roots: [],
  }));
  pageShellFingerprints.set(page, { route, value });
  return value;
}

async function selectorLookup(
  page: Page,
  selectors: string[],
  mode: FastPathLookupMode,
): Promise<{ ordered: string[]; remember: (selector: string) => void }> {
  const cache = pageFastPathCaches.get(page);
  if (!cache || selectors.length < 2) return { ordered: selectors, remember: () => undefined };
  const shell = await pageShellFingerprintFor(page);
  const preferred = cache.preferred(shell, mode, selectors);
  return {
    ordered: preferred ? [preferred, ...selectors.filter((selector) => selector !== preferred)] : selectors,
    remember: (selector) => cache.remember(shell, mode, selectors, selector),
  };
}

async function firstVisible(page: Page, selectors: string[]): Promise<Locator | null> {
  const lookup = await selectorLookup(page, selectors, "visible");
  for (const selector of lookup.ordered) {
    const locator = page.locator(selector).filter({ visible: true }).first();
    if ((await locator.count()) > 0) {
      lookup.remember(selector);
      return locator;
    }
  }
  return null;
}

async function firstExisting(page: Page, selectors: string[]): Promise<Locator | null> {
  const lookup = await selectorLookup(page, selectors, "existing");
  for (const selector of lookup.ordered) {
    const locator = page.locator(selector).first();
    if ((await locator.count()) > 0) {
      lookup.remember(selector);
      return locator;
    }
  }
  return null;
}

async function firstCollection(page: Page, selectors: string[]): Promise<Locator | null> {
  const lookup = await selectorLookup(page, selectors, "collection");
  for (const selector of lookup.ordered) {
    const locator = page.locator(selector).filter({ visible: true });
    if ((await locator.count()) > 0) {
      lookup.remember(selector);
      return locator;
    }
  }
  return null;
}

async function firstVisibleWithin(scope: Locator, selectors: string[]): Promise<Locator | null> {
  for (const selector of selectors) {
    const locator = scope.locator(selector).filter({ visible: true }).first();
    if ((await locator.count()) > 0) return locator;
  }
  return null;
}

async function firstExistingWithin(scope: Locator, selectors: string[]): Promise<Locator | null> {
  for (const selector of selectors) {
    const locator = scope.locator(selector).first();
    if ((await locator.count()) > 0) return locator;
  }
  return null;
}

async function firstCollectionWithin(scope: Locator, selectors: string[]): Promise<Locator | null> {
  for (const selector of selectors) {
    const locator = scope.locator(selector).filter({ visible: true });
    if ((await locator.count()) > 0) return locator;
  }
  return null;
}

async function waitForCollectionWithin(scope: Locator, selectors: string[], timeoutMs: number): Promise<Locator | null> {
  const immediate = await firstCollectionWithin(scope, selectors);
  if (immediate) return immediate;
  return Promise.any(selectors.map(async (selector) => {
    const collection = scope.locator(selector).filter({ visible: true });
    await collection.first().waitFor({ state: "visible", timeout: timeoutMs });
    return collection;
  })).catch(() => null);
}

async function waitForFirstVisible(page: Page, selectors: string[], timeoutMs: number, checkAccess?: () => Promise<void>): Promise<Locator | null> {
  if (checkAccess) {
    const deadline = Date.now() + timeoutMs;
    do {
      await checkAccess();
      const found = await waitForFirstVisible(page, selectors, Math.max(1, Math.min(200, deadline - Date.now())));
      await checkAccess();
      if (found) return found;
    } while (Date.now() < deadline);
    return null;
  }
  const immediate = await firstVisible(page, selectors);
  if (immediate) return immediate;
  const lookup = await selectorLookup(page, selectors, "visible");
  return Promise.any(lookup.ordered.map(async (selector) => {
    const locator = page.locator(selector).filter({ visible: true }).first();
    await locator.waitFor({ state: "visible", timeout: timeoutMs });
    lookup.remember(selector);
    return locator;
  })).catch(() => null);
}

async function waitForExactText(page: Page, texts: string[], timeoutMs: number): Promise<Locator | null> {
  for (const text of texts) {
    const immediate = page.getByText(text, { exact: true }).filter({ visible: true }).last();
    if ((await immediate.count()) > 0) return immediate;
  }
  return Promise.any(texts.map(async (text) => {
    const locator = page.getByText(text, { exact: true }).filter({ visible: true }).last();
    await locator.waitFor({ state: "visible", timeout: timeoutMs });
    return locator;
  })).catch(() => null);
}

async function waitForCollectionGrowth(
  page: Page,
  selectors: string[],
  previousCount: number,
  timeoutMs: number,
): Promise<boolean> {
  const collection = await firstCollection(page, selectors);
  if (collection && (await collection.count()) > previousCount) return true;
  const lookup = await selectorLookup(page, selectors, "collection");
  return Promise.any(lookup.ordered.map(async (selector) => {
    const next = page.locator(selector).filter({ visible: true }).nth(previousCount);
    await next.waitFor({ state: "visible", timeout: timeoutMs });
    lookup.remember(selector);
    return true;
  })).catch(() => false);
}

async function clickDom(locator: Locator): Promise<void> {
  await locator.evaluate((element) => {
    if (!(element instanceof HTMLElement)) throw new Error("目标节点不是可点击的 HTML 元素");
    element.click();
  });
}

function stringParameter(job: Job, key: string): string {
  const value = job.parameters[key];
  return typeof value === "string" ? value.trim() : "";
}

function explicitParameterValue(job: Job, key: string): string | null {
  const value = stringParameter(job, key);
  return !value || value.toLowerCase() === "auto" ? null : value;
}

function durationMatchesSummary(text: string, duration: number): boolean {
  const match = text.match(/(?:^|[^\d.])(\d+(?:\.\d+)?)\s*s\b/i);
  return Boolean(match && Number(match[1]) === duration);
}

function aspectMatchesSummary(text: string, aspectRatio: string): boolean {
  const parts = text.split(/[·|/\n]/).map((item) => item.trim()).filter(Boolean);
  if (aspectRatio === "自适应") {
    return parts.some((part) => part === "自适应" || part === "自适应比例" || /^比例[:：]?\s*自适应$/.test(part));
  }
  return parts.some((part) => part.includes(aspectRatio)) || text.includes(aspectRatio);
}

function parseSelectedPortraitCount(text: string): number | null {
  const match = text.match(/已选\s*(\d+)\s*(?:项|个)/);
  if (!match) return null;
  const count = Number(match[1]);
  return Number.isInteger(count) ? count : null;
}

function canonicalPlatformMaterialLabel(text: string): string | null {
  const match = text.replace(/\s+/g, "").match(/^(图|视频|音频)(\d+)(?:\/\d+)?$/);
  return match ? `${match[1]}${match[2]}` : null;
}

function remapPromptLabels(prompt: string, mapping: ReadonlyMap<string, string>): string {
  return canonicalizePromptMaterialReferences(prompt).replace(/@(图|视频|音频)\d+/g, (label) => mapping.get(label) ?? label);
}

function normalizePromptLabels(prompt: string): string {
  return canonicalizePromptMaterialReferences(prompt).replace(/@(图|视频|音频)\d+/g, "@$1#");
}

function normalizeReusablePrompt(prompt: string): string {
  return normalizePromptLabels(prompt).replace(/\s+/g, " ").trim();
}

function platformPortraitsParameter(job: Job): PlatformPortrait[] {
  const value = job.parameters.platformPortraits;
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is PlatformPortrait => Boolean(
    item && typeof item === "object" && typeof (item as PlatformPortrait).id === "string"
      && typeof (item as PlatformPortrait).displayName === "string" && typeof (item as PlatformPortrait).previewUrl === "string",
  ));
}

function materialOrderParameter(job: Job): string[] {
  const value = job.parameters.materialOrder;
  if (!Array.isArray(value)) return [];
  return value.filter((item): item is string => typeof item === "string" && parseMaterialKey(item) !== null);
}

function configurablePortraitOptions(portrait: PortraitAsset): Array<{ index: number; value: string }> {
  return [portrait.gender, portrait.ageGroup, portrait.ethnicity]
    .map((value, index) => ({ index, value }))
    .filter((item) => item.value !== "");
}

interface PortraitOptionCandidate {
  value: string;
  disabled: boolean;
}

function resolvePortraitOptionValue(candidates: PortraitOptionCandidate[], requested: string): string | null {
  const available = candidates.filter((candidate) => candidate.value && !candidate.disabled);
  const exact = available.find((candidate) => candidate.value === requested);
  if (exact) return exact.value;
  // “其他”是 APP 为无人值守审核填写的默认元数据。心影部分表单没有该项时，
  // 使用平台提供的第一个可用值继续提交；用户明确选择的具体值仍要求精确匹配。
  return requested === "其他" ? available[0]?.value ?? null : null;
}

function portraitOptionIsSelected(current: string, requested: string): boolean {
  const value = current.trim();
  if (!value || /请选择|please select/i.test(value)) return false;
  return value === requested || requested === "其他";
}

function platformPortraitIdentity(displayName: string, previewUrl: string, workspaceId = ""): { id: string; platformAssetId: string } {
  let platformAssetId = "";
  try {
    platformAssetId = path.basename(new URL(previewUrl).pathname, path.extname(new URL(previewUrl).pathname));
  } catch {
    platformAssetId = "unknown";
  }
  return {
    id: crypto.createHash("sha256").update(`${workspaceId}\n${displayName}\n${previewUrl.split("?")[0]}`).digest("hex"),
    platformAssetId,
  };
}

function normalizedRemoteAssetUrl(value: string): string {
  return value.split("?")[0]?.trim() ?? "";
}

function platformPortraitCardMatches(
  portrait: Pick<PlatformPortrait, "displayName" | "previewUrl" | "platformAssetId" | "officialPortraitId">,
  card: Pick<RenderedPortraitCard, "displayName" | "previewUrl"> & Partial<Pick<RenderedPortraitCard, "officialPortraitId" | "identityStatus">>,
): boolean {
  if (card.identityStatus === "conflict" || card.identityStatus === "unavailable") return false;
  if (portrait.officialPortraitId) return card.officialPortraitId === portrait.officialPortraitId;
  const cardIdentity = platformPortraitIdentity(card.displayName, card.previewUrl);
  const targetAssetId = portrait.platformAssetId.trim();
  if (targetAssetId && targetAssetId !== "unknown" && cardIdentity.platformAssetId === targetAssetId) return true;
  if (card.displayName.trim() !== portrait.displayName.trim()) return false;
  const cardUrl = normalizedRemoteAssetUrl(card.previewUrl);
  const targetUrl = normalizedRemoteAssetUrl(portrait.previewUrl);
  return !cardUrl || !targetUrl || cardUrl === targetUrl;
}

function matchSyncedPlatformPortraitApiRecord(
  portrait: Pick<PlatformPortrait, "displayName" | "previewUrl" | "platformAssetId" | "officialPortraitId">,
  records: PlatformPortraitApiRecord[],
): { record: PlatformPortraitApiRecord | null; ambiguous: boolean } {
  if (portrait.officialPortraitId) {
    const exact = records.filter(record => record.portraitId === portrait.officialPortraitId);
    // A name-filtered query cannot prove a missing known ID is deleted: it
    // might have been renamed. Never substitute an identical-looking role.
    return exact.length === 1 ? { record: exact[0], ambiguous: false } : { record: null, ambiguous: true };
  }
  const targetAssetId = portrait.platformAssetId.trim();
  if (targetAssetId && targetAssetId !== "unknown") {
    const assetMatches = records.filter((record) => (
      platformPortraitIdentity(record.displayName, record.previewUrl).platformAssetId === targetAssetId
    ));
    if (assetMatches.length === 1) return { record: assetMatches[0], ambiguous: false };
    if (assetMatches.length > 1) {
      const namedAssetMatches = assetMatches.filter((record) => record.displayName.trim() === portrait.displayName.trim());
      if (namedAssetMatches.length === 1) return { record: namedAssetMatches[0], ambiguous: false };
      return { record: null, ambiguous: true };
    }
  }

  const targetUrl = normalizedRemoteAssetUrl(portrait.previewUrl);
  if (targetUrl) {
    const urlMatches = records.filter((record) => normalizedRemoteAssetUrl(record.previewUrl) === targetUrl);
    if (urlMatches.length === 1) return { record: urlMatches[0], ambiguous: false };
    if (urlMatches.length > 1) {
      const namedUrlMatches = urlMatches.filter((record) => record.displayName.trim() === portrait.displayName.trim());
      if (namedUrlMatches.length === 1) return { record: namedUrlMatches[0], ambiguous: false };
      return { record: null, ambiguous: true };
    }
  }

  const nameMatches = records.filter((record) => record.displayName.trim() === portrait.displayName.trim());
  if (nameMatches.length === 1) return { record: nameMatches[0], ambiguous: false };
  return { record: null, ambiguous: nameMatches.length > 1 };
}

function platformWorkspaceIdentity(kind: PlatformWorkspace["kind"], name: string): string {
  return crypto.createHash("sha256").update(`workspace\n${kind}\n${name.trim()}`).digest("hex");
}

function platformProjectIdentity(workspaceId: string, name: string, shortId: string): string {
  return crypto.createHash("sha256").update(`project\n${workspaceId}\n${shortId.trim()}\n${name.trim()}`).digest("hex");
}

function recordValue(value: unknown): Record<string, unknown> {
  return value && typeof value === "object" && !Array.isArray(value) ? value as Record<string, unknown> : {};
}

function platformMutationResult(payload: unknown, httpOk = true): { ok: boolean; message: string } {
  const root = recordValue(payload);
  const data = recordValue(root.data);
  const rawCode = root.code;
  const code = typeof rawCode === "number" ? rawCode : typeof rawCode === "string" && rawCode.trim() ? Number(rawCode) : null;
  const explicitSuccess = typeof root.success === "boolean"
    ? root.success
    : typeof data.success === "boolean"
      ? data.success
      : null;
  const ok = httpOk && (explicitSuccess ?? (code === null || code === 0 || code === 200));
  const message = nonEmptyString(root.message, root.msg, root.error_message, data.message, data.msg);
  return { ok, message };
}

function submittedPortraitIds(payload: unknown): string[] {
  const root = recordValue(payload);
  const data = recordValue(root.data);
  const portraitIdValue = (...values: unknown[]) => {
    const value = values.find((candidate) => (typeof candidate === "string" && Boolean(candidate.trim()))
      || (typeof candidate === "number" && Number.isFinite(candidate)));
    return value === undefined ? "" : String(value).trim();
  };
  const direct = portraitIdValue(root.portrait_id, root.portraitId, data.portrait_id, data.portraitId);
  if (direct) return [direct];
  const arrays = [root.portrait_ids, data.portrait_ids, data.items, data.list];
  for (const candidate of arrays) {
    if (!Array.isArray(candidate)) continue;
    const ids: string[] = [];
    for (const item of candidate) {
      if (typeof item === "string" || typeof item === "number") {
        ids.push(String(item));
        continue;
      }
      const value = recordValue(item);
      const id = portraitIdValue(value.portrait_id, value.portraitId);
      if (id) ids.push(id);
    }
    if (ids.length) return ids;
  }
  return [];
}

function submittedPortraitId(payload: unknown): string {
  return submittedPortraitIds(payload)[0] ?? "";
}

function platformPortraitApiRecords(payload: unknown): PlatformPortraitApiRecord[] {
  const root = recordValue(payload);
  const data = recordValue(root.data);
  const portraits = Array.isArray(data.portraits) ? data.portraits : [];
  return portraits.map((value): PlatformPortraitApiRecord | null => {
    const portrait = recordValue(value);
    const portraitId = nonEmptyString(portrait.portrait_id, portrait.portraitId);
    const sourceInfo = recordValue(recordValue(portrait.source_info).SourceInfo);
    const displayName = typeof portrait.display_name === "string" ? portrait.display_name.trim() : "";
    const rawOwnerType = typeof portrait.owner_type === "string" ? portrait.owner_type.trim().toLowerCase() : "";
    const ownerType: PlatformPortrait["ownerType"] = rawOwnerType === "public" || rawOwnerType === "team" || rawOwnerType === "personal"
      ? rawOwnerType
      : "unknown";
    const previewUrl = [portrait.thumbnail_url, portrait.cdn_url, portrait.post_cdn_url]
      .find((candidate): candidate is string => typeof candidate === "string" && candidate.startsWith("https://")) ?? "";
    const md5 = typeof sourceInfo.Md5 === "string" ? sourceInfo.Md5.trim().toLowerCase() : "";
    const size = Number(sourceInfo.Size);
    const assetType = typeof portrait.asset_type === "string" ? portrait.asset_type.toLowerCase() : "";
    const mediaKind: PlatformPortrait["mediaKind"] = assetType === "video" ? "video"
      : assetType === "image" ? "image"
        : portraitMediaKindFromPreviewUrl(previewUrl);
    if (!displayName || !previewUrl) return null;
    return { portraitId, displayName, previewUrl, ownerType, md5, size: Number.isFinite(size) ? size : 0, mediaKind };
  }).filter((record): record is PlatformPortraitApiRecord => Boolean(record));
}

function matchPlatformPortraitApiRecord(
  records: PlatformPortraitApiRecord[],
  fingerprint: { md5: string; size: number; mediaKind: PlatformPortrait["mediaKind"] },
): PlatformPortraitApiRecord | null {
  if (fingerprint.md5) {
    const byMd5 = records.find((record) => record.md5 && record.md5 === fingerprint.md5);
    if (byMd5) return byMd5;
  }
  // Heart exposes MD5 for images, while video rows currently expose the
  // original byte size instead. Exact size + media type is sufficiently
  // stable for identifying a re-upload of the same local video.
  if (fingerprint.mediaKind !== "video") return null;
  return records.find((record) => fingerprint.size > 0
    && record.size === fingerprint.size
    && record.mediaKind === fingerprint.mediaKind) ?? null;
}

function matchStagedPortraitApiRecord(
  records: PlatformPortraitApiRecord[],
  displayName: string,
  fingerprint: { md5: string; size: number; mediaKind: PlatformPortrait["mediaKind"] },
): PlatformPortraitApiRecord | null {
  // Unassociated batch IDs are deliberately not guessed. Require both the
  // assigned name and source metadata, and never take the first size match.
  const matches = records.filter(record => record.displayName === displayName
    && record.mediaKind === fingerprint.mediaKind
    && fingerprint.size > 0 && record.size === fingerprint.size
    && (fingerprint.mediaKind === "video" || Boolean(fingerprint.md5 && record.md5 === fingerprint.md5)));
  return matches.length === 1 ? matches[0] : null;
}

function platformPortraitPendingTotal(payload: unknown): number | null {
  const total = Number(recordValue(recordValue(payload).data).total);
  return Number.isInteger(total) && total >= 0 ? total : null;
}

async function fileMd5(filePath: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const hash = crypto.createHash("md5");
    const stream = fs.createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

function nonEmptyString(...values: unknown[]): string {
  return values.find((value): value is string => typeof value === "string" && Boolean(value.trim()))?.trim() ?? "";
}

function normalizedConversationTimestamp(...values: unknown[]): string {
  for (const value of values) {
    if (typeof value === "number" && Number.isFinite(value)) {
      const milliseconds = value < 10_000_000_000 ? value * 1_000 : value;
      const parsed = new Date(milliseconds);
      if (Number.isFinite(parsed.getTime())) return parsed.toISOString();
    }
    if (typeof value === "string" && value.trim()) {
      const numeric = Number(value);
      if (Number.isFinite(numeric) && /^\d+(?:\.\d+)?$/.test(value.trim())) {
        const milliseconds = numeric < 10_000_000_000 ? numeric * 1_000 : numeric;
        const parsed = new Date(milliseconds);
        if (Number.isFinite(parsed.getTime())) return parsed.toISOString();
      }
      const timestamp = Date.parse(value);
      if (Number.isFinite(timestamp)) return new Date(timestamp).toISOString();
    }
  }
  return "";
}

function platformConversationsFromApi(
  body: unknown,
  projectId: string,
  currentSessionId = "",
): PlatformConversation[] {
  const envelope = recordValue(body);
  if (Number(envelope.code) !== 0) return [];
  const data = recordValue(envelope.data);
  const rows = Array.isArray(data.sessions) ? data.sessions : Array.isArray(data.list) ? data.list : [];
  const conversations = new Map<string, PlatformConversation>();
  for (const value of rows) {
    const row = recordValue(value);
    const id = nonEmptyString(row.avp_session_id, row.session_id, row.id);
    if (!id || conversations.has(id)) continue;
    conversations.set(id, {
      id,
      projectId,
      title: nonEmptyString(row.session_title, row.title, row.name) || "未命名对话",
      updatedAt: normalizedConversationTimestamp(row.updated_at, row.update_time, row.updatedAt, row.created_at, row.create_time),
      isCurrent: id === currentSessionId,
      isPinned: row.is_pinned === true || row.is_pinned === 1,
      pinnedAt: normalizedConversationTimestamp(row.pinned_at),
    });
  }
  return [...conversations.values()].sort((left, right) => {
    // Match Heart's sidebar: pinned conversations first, then recent activity.
    // Selection is a highlight, not a reason to move an old row to the top.
    if (left.isPinned !== right.isPinned) return left.isPinned ? -1 : 1;
    if (left.isPinned && left.pinnedAt !== right.pinnedAt) return (right.pinnedAt ?? "").localeCompare(left.pinnedAt ?? "");
    return right.updatedAt.localeCompare(left.updatedAt);
  });
}

function safeHttpsUrl(...values: unknown[]): string | null {
  const value = nonEmptyString(...values);
  if (!value) return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.toString() : null;
  } catch {
    return null;
  }
}

function normalizedMaterialTimestamp(value: unknown, fallback: string, order: number): string {
  if (typeof value === "string" && value.trim()) {
    const parsed = Date.parse(value);
    if (Number.isFinite(parsed)) return new Date(parsed).toISOString();
  }
  return new Date(Date.parse(fallback) - order).toISOString();
}

function platformMaterialResult(
  project: Project,
  remoteProjectId: string,
  mediaKind: PlatformResultMediaKind,
  raw: Record<string, unknown>,
  syncedAt: string,
  order: number,
): PlatformResult | null {
  const outputUrl = canonicalPlatformOutputUrl(safeHttpsUrl(raw.cdn_url));
  if (!outputUrl) return null;
  const materialId = nonEmptyString(raw.material_id === undefined || raw.material_id === null ? "" : String(raw.material_id), raw.vlc_id, outputUrl);
  if (!materialId) return null;
  const parameters = recordValue(raw.task_create_parmas);
  const name = nonEmptyString(raw.material_name, path.basename(new URL(outputUrl).pathname), `${mediaKind}-${materialId}`);
  const prompt = nonEmptyString(parameters.prompt, parameters.text, parameters.rich_text);
  const previewUrl = mediaKind === "image" ? safeHttpsUrl(raw.post_cdn_url, outputUrl) : safeHttpsUrl(raw.post_cdn_url);
  const createdAt = normalizedMaterialTimestamp(raw.show_updated_time, syncedAt, order);
  return {
    id: crypto.createHash("sha256").update(`project-material\n${remoteProjectId}\n${mediaKind}\n${materialId}`).digest("hex"),
    projectId: project.id,
    platformProjectId: project.platformProjectId || remoteProjectId,
    platformTaskId: `material:${remoteProjectId}:${materialId}`,
    jobId: null,
    source: "project",
    mediaKind,
    name,
    prompt,
    outputUrl,
    previewUrl,
    outputPath: null,
    marked: false,
    platformMarked: platformFavoriteFlag(raw),
    available: true,
    createdAt,
    lastSeenAt: syncedAt,
  };
}

function platformCatalogFromApi(
  data: PlatformCatalogApiData,
  syncedAt: string,
  baseUrl: string,
  homePath: string,
): PlatformCatalogSnapshot {
  const seenWorkspaceKeys = new Set<string>();
  const workspaces = data.workspaces.filter((workspace) => {
    if (!workspace.key.trim() || !workspace.name.trim() || seenWorkspaceKeys.has(workspace.key)) return false;
    seenWorkspaceKeys.add(workspace.key);
    return true;
  }).map((workspace, sortOrder): PlatformWorkspace => ({
    id: platformWorkspaceIdentity(workspace.kind, workspace.name),
    name: workspace.name.trim(),
    kind: workspace.kind,
    description: workspace.kind === "personal" ? "数据仅自己可见" : "项目与虚拟人像对团队成员共享",
    available: true,
    isCurrent: false,
    sortOrder,
    lastSeenAt: syncedAt,
  }));
  const workspaceByKey = new Map<string, PlatformWorkspace>();
  for (const workspace of data.workspaces) {
    const matched = workspaces.find((item) => item.id === platformWorkspaceIdentity(workspace.kind, workspace.name));
    if (matched && !workspaceByKey.has(workspace.key)) workspaceByKey.set(workspace.key, matched);
  }

  const origin = baseUrl.replace(/\/$/, "");
  const projects = data.projects.flatMap((project, sortOrder): PlatformProject[] => {
    const workspace = workspaceByKey.get(project.workspaceKey);
    const name = project.name.trim();
    const shortId = project.shortId.trim();
    const remoteId = project.remoteId.trim();
    if (!workspace || !name || !shortId || !remoteId) return [];
    return [{
      id: platformProjectIdentity(workspace.id, name, shortId),
      workspaceId: workspace.id,
      name,
      shortId,
      remoteId,
      homeUrl: `${origin}${homePath}?projectId=${encodeURIComponent(remoteId)}`,
      available: true,
      isCurrent: remoteId === data.currentRemoteId,
      sortOrder,
      lastSeenAt: syncedAt,
    }];
  });
  const currentProject = projects.find((project) => project.isCurrent);
  const currentWorkspace = currentProject
    ? workspaces.find((workspace) => workspace.id === currentProject.workspaceId)
    : workspaceByKey.get(data.currentWorkspaceKey);
  for (const workspace of workspaces) workspace.isCurrent = workspace.id === currentWorkspace?.id;

  return {
    workspaces,
    projects,
    currentWorkspaceId: currentWorkspace?.id ?? "",
    currentProjectId: currentProject?.id ?? "",
    customerOptions: [...new Set(data.customerOptions.map((item) => item.trim()).filter(Boolean))],
    creationTypeOptions: [...new Set(data.creationTypeOptions.map((item) => item.trim()).filter(Boolean))],
    syncedAt,
  };
}

function classifyPortraitCardText(text: string): "failed" | "running" | "completed" {
  if (/审核不通过|审核失败|已拒绝|上传失败|(?:国内|海外)✗/.test(text)) return "failed";
  if (/正在审核|审核中|待审核|(?:国内|海外)⏳/.test(text)) return "running";
  return "completed";
}

function classifyGenerationCard(text: string, className: string, hasOutputControl: boolean): "failed" | "running" | "completed" {
  if (/生成失败|审核不通过|任务失败|任务创建失败|限流状态|限流|操作频繁|系统繁忙|稍后再试|已超额打工|余额不足|积分不足|算力不足/.test(text)) return "failed";
  if (className.includes("_isLoading") || /生成中|排队中|处理中|等待生成/.test(text) || !hasOutputControl) return "running";
  return "completed";
}

function extractBaseTaskId(value: unknown): string | null {
  return confirmedWebExecutionId(value);
}

function taskListRecords(value: unknown): PlatformGenerationTaskRecord[] {
  if (!value || typeof value !== "object") return [];
  const root = value as Record<string, unknown>;
  const data = root.data && typeof root.data === "object" ? root.data as Record<string, unknown> : root;
  return Array.isArray(data.tasks_list) ? data.tasks_list as PlatformGenerationTaskRecord[] : [];
}

function encodeChatTaskRef(ref: ChatTaskRef): string {
  return `chat:${ref.projectId}:${ref.sessionId}:${ref.userIndex}`;
}

function encodePendingTaskRef(ref: ChatTaskRef): string {
  return `pending-chat:${ref.projectId}:${ref.sessionId}:${ref.userIndex}`;
}

function decodeChatTaskRef(value: string | null): ChatTaskRef | null {
  if (!value?.startsWith("chat:")) return null;
  const parts = value.split(":");
  const userIndex = Number(parts[3]);
  if (parts.length !== 4 || !parts[1] || !parts[2] || !Number.isInteger(userIndex) || userIndex < 0) return null;
  return { projectId: parts[1], sessionId: parts[2], userIndex };
}

function decodePendingTaskRef(value: string | null): ChatTaskRef | null {
  if (!value?.startsWith("pending-chat:")) return null;
  const parts = value.split(":");
  const userIndex = Number(parts[3]);
  if (parts.length !== 4 || !parts[1] || !parts[2] || !Number.isInteger(userIndex) || userIndex < 0) return null;
  return { projectId: parts[1], sessionId: parts[2], userIndex };
}

function safeGenerationUrl(rawUrl: string): URL | null {
  try {
    const url = new URL(rawUrl);
    return url.protocol === "https:" && url.hostname === "blueaivideo.com" && ["/avpAgent", "/agentlab"].includes(url.pathname)
      ? url
      : null;
  } catch {
    return null;
  }
}

function matchesGenerationTarget(rawUrl: string, target: URL): boolean {
  const current = safeGenerationUrl(rawUrl);
  if (!current || current.searchParams.get("projectId") !== target.searchParams.get("projectId")) return false;
  const targetSessionId = target.searchParams.get("sessionId") ?? "";
  return !targetSessionId || current.searchParams.get("sessionId") === targetSessionId;
}

function hostMatches(hostname: string, expected: string): boolean {
  return hostname === expected || hostname.endsWith(`.${expected}`);
}

export class PlaywrightXinyingAdapter {
  private browser: Browser | null = null;
  private portraitApiSnapshot: PlatformPortraitApiSnapshot | null = null;
  private readonly fastPaths: AutomationFastPathCache;
  private readonly recoveryPaths: PageControlRecoveryCache;
  private readonly pageRecoveryBudgets = new WeakMap<Page, { shell: string; calls: number }>();

  constructor(
    private readonly cdpPort: number,
    private readonly selectors: SelectorPack,
    private readonly paths: AppPaths,
    private readonly captureDownload?: (prefix: string, timeoutMs: number) => Promise<string>,
    private readonly cancelDownloadCapture?: (prefix: string, reason?: string) => boolean,
    private readonly persistPendingTaskRef?: (jobId: string, platformTaskId: string, platformExecutionId?: string) => void,
    private readonly persistPlatformPortraitMediaKind?: (portraitId: string, mediaKind: PlatformPortrait["mediaKind"]) => void,
    private readonly pageRecoveryAdvisor?: () => PageRecoveryAdvisor | null,
    private readonly reportGenerationProgress?: (jobId: string, stage: Job["automationStage"], detail: string, current?: number, total?: number) => void,
    private readonly webCompatibilitySessionStore?: WebCompatibilitySessionStore,
  ) {
    this.fastPaths = new AutomationFastPathCache(path.join(paths.dataDir, "automation-fast-paths.json"));
    this.recoveryPaths = new PageControlRecoveryCache(path.join(paths.dataDir, "automation-control-recovery.json"));
  }

  async close(): Promise<void> {
    await this.browser?.close().catch(() => undefined);
    this.browser = null;
  }

  private async connect(): Promise<Browser> {
    if (this.browser?.isConnected()) return this.browser;
    this.browser = await chromium.connectOverCDP(`http://127.0.0.1:${this.cdpPort}`, { timeout: 8_000 });
    return this.browser;
  }

  async page(): Promise<Page> {
    const browser = await this.connect().catch((error: unknown) => {
      throw new AppError("PLAYWRIGHT_NOT_CONNECTED", "无法连接心影页面自动化通道", error);
    });
    const pages = browser.contexts().flatMap((context) => context.pages()).filter((candidate) => {
      try {
        return hostMatches(new URL(candidate.url()).hostname, "blueaivideo.com");
      } catch {
        return false;
      }
    });
    const preferred = [...pages].reverse().find((candidate) => /\/(agentlab|avpAgent|aiCharacter)/.test(new URL(candidate.url()).pathname));
    const page = preferred ?? pages.at(-1);
    if (!page) throw new AppError("PLATFORM_PAGE_NOT_FOUND", "尚未打开心影官方页面");
    bindFastPathCache(page, this.fastPaths);
    return page;
  }

  async sessionState(): Promise<SessionState> {
    const checkedAt = new Date().toISOString();
    try {
      const browser = await this.connect();
      const pages = browser.contexts().flatMap((context) => context.pages());
      const candidates = [...pages].reverse().map((candidate) => ({
        page: candidate,
        kind: classifyPlatformNavigation(candidate.url(), this.selectors.authenticatedUrlPatterns),
      })).filter(({ page }) => {
        try {
          const host = new URL(page.url()).hostname;
          return hostMatches(host, "blueaivideo.com") || hostMatches(host, "feishu.cn") || hostMatches(host, "larksuite.com");
        } catch {
          return false;
        }
      });
      candidates.sort((left, right) => sessionNavigationPriority(right.kind) - sessionNavigationPriority(left.kind));
      const selected = candidates[0];
      if (!selected) throw new AppError("PLATFORM_PAGE_NOT_FOUND", "尚未打开心影或飞书登录页面");
      const { page, kind } = selected;
      const url = page.url();
      if (kind === "auth-provider") {
        return { status: "needs-human", url, reason: "请使用飞书/豆包移动端扫码并在手机上确认登录", checkedAt };
      }
      if (kind === "login") return { status: "logged-out", url, checkedAt };
      if (kind === "authenticated") {
        const greeting = page.getByText(/^Hi[，,]/).filter({ visible: true }).first();
        const accountLabel = (await greeting.count()) ? (await greeting.innerText()).trim() : undefined;
        return { status: "logged-in", url, ...(accountLabel ? { accountLabel } : {}), checkedAt };
      }
      return { status: "unknown", url, reason: "无法从当前地址确认登录状态", checkedAt };
    } catch (error) {
      return {
        status: "unknown",
        url: "",
        reason: error instanceof Error ? error.message : "无法检查登录状态",
        checkedAt,
      };
    }
  }

  private requireAuthenticatedPage(page: Page): void {
    const kind = classifyPlatformNavigation(page.url(), this.selectors.authenticatedUrlPatterns);
    if (kind === "login" || kind === "auth-provider") {
      throw new AppError("PLATFORM_LOGIN_REQUIRED", "心影登录已失效，请先完成飞书扫码登录");
    }
    if (kind !== "authenticated") {
      throw new AppError("PLATFORM_PAGE_NOT_READY", "心影页面尚未进入工作台，请先完成登录");
    }
  }

  /**
   * Heart's frontend stores the signed-in bearer token in its own origin.
   * Build the authorization headers inside that page and keep the credential
   * there; only the requested JSON response crosses back to the app process.
   */
  private async authenticatedGet(page: Page, pathAndQuery: string): Promise<unknown> {
    return this.authenticatedRequest(page, pathAndQuery);
  }

  private async authenticatedRequest(page: Page, pathAndQuery: string, payload?: Record<string, unknown>): Promise<unknown> {
    this.requireAuthenticatedPage(page);
    return page.evaluate(async ({ requestedUrl, payload }) => {
      const stored = window.localStorage.getItem("token");
      if (!stored) throw new Error("心影登录凭据不存在");
      let token = stored;
      try {
        const parsed = JSON.parse(stored) as unknown;
        if (typeof parsed === "string") token = parsed;
      } catch {
        // Older Heart builds stored the raw token instead of a JSON string.
      }
      const response = await fetch(new URL(requestedUrl, window.location.origin).toString(), {
        method: payload ? "POST" : "GET",
        credentials: "include",
        headers: { authorization: `Bearer ${token}`, "mb-token": `Bearer ${token}`, ...(payload ? { "content-type": "application/json" } : {}) },
        ...(payload ? { body: JSON.stringify(payload) } : {}),
        signal: AbortSignal.timeout(15_000),
      });
      if (!response.ok) throw new Error(`HTTP ${response.status}`);
      return response.json();
    }, { requestedUrl: pathAndQuery, payload });
  }

  async generationCapabilities(): Promise<GenerationCapabilities> {
    const page = await this.page();
    const response = await this.authenticatedGet(page, `/api/generation_model_config_list?select_tag_list=${encodeURIComponent("全部")}`);
    return parseGenerationCapabilities(response);
  }

  async conversationHistory(project: Project, sessionId: string, beforeEventId?: string): Promise<ConversationHistoryPage> {
    const target = safeGenerationUrl(project.platformUrl);
    const remoteId = target?.searchParams.get("projectId");
    if (!remoteId || !sessionId || target?.searchParams.get("sessionId") !== sessionId) {
      throw new AppError("HISTORY_SCOPE_MISMATCH", "请先选择项目对话，再查看该对话的生成记录");
    }
    if (beforeEventId !== undefined && !/^\d+$/.test(beforeEventId)) throw new AppError("INVALID_HISTORY_CURSOR", "生成记录分页标识无效，请刷新");
    const query = new URLSearchParams({ project_id: remoteId, avp_session_id: sessionId });
    if (beforeEventId) query.set("event_id", beforeEventId);
    const page = await this.page();
    const result = parseConversationHistory(await this.authenticatedGet(page, `/api/generation_history?${query}`), remoteId, sessionId);
    if (beforeEventId && result.entries.some((entry) => Number(entry.eventId) >= Number(beforeEventId))) {
      throw new AppError("HISTORY_PAGE_STALLED", "心影未返回更早的生成记录，请刷新重试");
    }
    return result;
  }

  /** Prepare only: reuse original cloud records and upload only explicit replacements. */
  private async restoreConversationHistory(page: Page, job: Job, source: ConversationHistorySource): Promise<HumanCheckpoint | { promptForPlatform: string; materials: HistoryComposerMaterials }> {
    const targetUrl = stringParameter(job, "platformUrl");
    if (!historySourceMatches(source, targetUrl)) return { reason: "page-changed", message: "历史生成记录不属于本次提交的项目对话，已停止" };
    const query = new URLSearchParams({ project_id: source.remoteProjectId, avp_session_id: source.sessionId, check_event_ids: source.eventId });
    const payload = await this.authenticatedGet(page, `/api/generation_history?${query}`);
    const history = parseConversationHistory(payload, source.remoteProjectId, source.sessionId);
    const entry = history.entries.find((item) => item.eventId === source.eventId);
    if (!entry || entry.editUnavailableReason) return { reason: "page-changed", message: entry?.editUnavailableReason || "原生成记录已删除或不可访问，请重新选择记录" };
    if (entry.prompt !== source.prompt || !historyMaterialsMatch(entry.source.materials, source.materials)) {
      return { reason: "page-changed", message: "原记录的提示词或素材已变化，请刷新历史记录后重新编辑" };
    }
    if (!historySourceMatches(source, page.url())) return { reason: "page-changed", message: "原记录的对话未正确加载，已停止" };
    const records = recordValue(recordValue(payload).data).grouped_records;
    const raw = recordValue((Array.isArray(records) ? records : []).find((record: any) => String(record.event_id) === source.eventId));
    const params = recordValue(raw.task_create_params ?? raw.task_create_parmas);
    const selectedPortraits = platformPortraitsParameter(job);
    const planned = resolveHistoryMaterials(source, job.references, selectedPortraits);
    if (planned.some((item) => item.unavailable || item.kind === "unknown") || new Set(planned.map((item) => item.key)).size !== planned.length) {
      return { reason: "page-changed", message: "历史编辑素材清单不完整或重复，已停止提交" };
    }
    const firstLast = stringParameter(job, "mode") === "first-last-frame";
    if (firstLast && (planned.length !== 2 || planned.some((item) => item.kind !== "image" || item.portrait))) return { reason: "approval", message: "首尾帧历史编辑需要正好两张图片" };
    const prepared = new Map<string, { slot: HistoryMaterialSlot; material: Record<string, any> }>();
    const initial = emptyHistoryMaterials();
    for (const [index, item] of planned.entries()) {
      if (!item.cloud) continue;
      const [originalSlot, originalIndex] = item.cloud.key.split(":");
      const originals = params[originalSlot];
      const material = Array.isArray(originals) ? originals[Number(originalIndex)] : undefined;
      if (!material || typeof material !== "object") return { reason: "page-changed", message: `原记录缺少 ${item.label} 的云端素材，已停止` };
      const slot: HistoryMaterialSlot = firstLast ? index === 0 ? "firstFrame" : "tailFrame" : item.kind as "image" | "video" | "audio";
      // Saved UI keys can collide with fresh uploads. Let the official composer
      // allocate its normal keys; cloud/approval metadata stays unchanged.
      const retained = { ...material };
      delete retained._uid;
      initial[slot].push(retained); prepared.set(item.key, { slot, material: retained });
    }
    try {
      await historyComposerMaterials(page, initial);
      if (selectedPortraits.length) {
        const checkpoint = await this.selectPlatformPortraits(page, selectedPortraits, prepared.size + selectedPortraits.length);
        if (checkpoint) return checkpoint;
        const snapshots = await this.uploadedMaterialSnapshots(page), current = await historyComposerMaterials(page);
        for (const item of planned.filter((item) => item.portrait)) {
          const matches = snapshots.filter((snapshot) => snapshot.previewText.includes(item.portrait!.platformAssetId));
          if (matches.length !== 1) return { reason: "page-changed", message: `无法唯一确认虚拟人像“${item.name}”的素材编号` };
          const slot = this.mediaKindFromPlatformLabel(matches[0].label) as "image" | "video" | "audio";
          const material = current[slot][Number(matches[0].label.match(/\d+$/)?.[0]) - 1];
          if (!material) return { reason: "page-changed", message: "官网未返回已选虚拟人像的有效数据" };
          prepared.set(item.key, { slot, material });
        }
      }
      const local = planned.filter((item) => item.reference);
      for (let cursor = 0; cursor < local.length;) {
        const item = local[cursor], before = await historyComposerMaterials(page);
        let input: Locator | null;
        const slot: HistoryMaterialSlot = firstLast ? planned.indexOf(item) === 0 ? "firstFrame" : "tailFrame" : item.kind as "image" | "video" | "audio";
        input = await this.referenceUploadInput(page, item.reference!.mimeType, firstLast ? slot === "firstFrame" ? "首帧" : "尾帧" : undefined);
        if (!input || !(await input.count())) return { reason: "page-changed", message: `找不到 ${item.label} 的本地上传入口` };
        const run = [item];
        if (!firstLast && await input.getAttribute("multiple") !== null) {
          while (cursor + run.length < local.length && local[cursor + run.length].kind === item.kind) run.push(local[cursor + run.length]);
        }
        this.reportGenerationProgress?.(job.id, "preparing", `正在上传历史编辑的新素材：${run.length} 项`);
        await setLocalInputFiles(page, input, run.map((selection) => selection.reference!.filePath));
        const expected = historyMaterialSlots.reduce((sum, key) => sum + before[key].length, 0) + run.length;
        if (!await this.waitForMaterialCount(page, expected, job)) return { reason: "approval", message: `新素材上传未完成或被心影拒绝：${run.map((selection) => selection.name).join("、")}` };
        // The website renders a deletable upload placeholder before it commits
        // the parsed cloud record to its controlled config. DOM count alone is
        // not proof that a new material is ready to reuse/reorder.
        const uploaded = await waitForUploadedMaterialRun(() => historyComposerMaterials(page), before, slot, run.map(selection => selection.reference!));
        run.forEach((selection, index) => prepared.set(selection.key, { slot, material: uploaded[index] }));
        cursor += run.length;
      }
      const final = emptyHistoryMaterials();
      for (const item of planned) {
        const selection = prepared.get(item.key);
        if (!selection) return { reason: "page-changed", message: "缺少编辑后的素材，已停止提交" };
        final[selection.slot].push(selection.material);
      }
      const accepted = await historyComposerMaterials(page, final);
      if (historyMaterialSlots.some((slot) => accepted[slot].length !== final[slot].length || final[slot].some((material, index) => historyCloudIdentity(material) !== historyCloudIdentity(accepted[slot][index])))) {
        return { reason: "page-changed", message: "官网未完整接受编辑后的素材与顺序，已停止提交" };
      }
      const counts = { image: 0, video: 0, audio: 0 };
      const actualLabels = planned.map((item) => {
        const slot = prepared.get(item.key)!.slot;
        const kind = slot === "firstFrame" || slot === "tailFrame" ? "image" : slot;
        return `@${kind === "image" ? "图" : kind === "video" ? "视频" : "音频"}${++counts[kind]}`;
      });
      return { materials: accepted, promptForPlatform: remapPromptLabels(job.promptSnapshot, new Map(planned.map((item, index) => [item.label, actualLabels[index]]))) };
    } catch (error) {
      if (error instanceof AppError) throw error;
      return { reason: "page-changed", message: error instanceof Error ? error.message : "官网素材编辑失败，已停止提交" };
    }
  }

  private async readPlatformCatalogDirect(
    page: Page,
    syncedAt: string,
    previous?: PlatformCatalogSnapshot,
  ): Promise<PlatformCatalogSnapshot> {
    const currentRemoteId = safeGenerationUrl(page.url())?.searchParams.get("projectId")
      ?? new URL(page.url()).searchParams.get("projectId")
      ?? "";
    const groupPayload = recordValue(await this.authenticatedGet(page, "/api/group/list"));
    if (Number(groupPayload.code) !== 0) throw new Error(nonEmptyString(groupPayload.message) || "心影空间接口拒绝访问");
    const groupRows = Array.isArray(groupPayload.data) ? groupPayload.data.map(recordValue) : [recordValue(groupPayload.data)];
    const groupId = nonEmptyString(groupRows[0]?.group_id);
    if (!groupId) throw new Error("心影没有返回公司空间 ID");

    const teamPayload = recordValue(await this.authenticatedGet(page, `/api/team/list/?group_id=${encodeURIComponent(groupId)}`));
    if (Number(teamPayload.code) !== 0 || !Array.isArray(teamPayload.data)) {
      throw new Error(nonEmptyString(teamPayload.message) || "心影没有返回个人/团队空间");
    }
    const teamRows = teamPayload.data.map(recordValue).filter((row) => row.space_type === "PRIVATE"
      || (typeof row.team_id === "string" && row.team_id.trim()));
    const workspaces = teamRows.flatMap((row) => {
      const personal = row.space_type === "PRIVATE";
      const teamId = nonEmptyString(row.team_id);
      const name = personal ? "个人空间" : nonEmptyString(row.team_name);
      if (!personal && (!teamId || !name)) return [];
      return [{
        key: personal ? `personal:${groupId}` : `team:${teamId}`,
        kind: personal ? "personal" as const : "team" as const,
        name,
        teamId,
      }];
    });

    const projectGroups = await Promise.all(workspaces.map(async (workspace) => {
      const query = new URLSearchParams({
        app_domain: "VIDEO_PRODUCER",
        project_type: workspace.kind === "personal" ? "PERSONAL_PROJECT" : "TEAM_PROJECT",
        group_id: groupId,
      });
      if (workspace.kind === "team") query.set("team_id", workspace.teamId);
      const payload = recordValue(await this.authenticatedGet(page, `/api/project/list?${query.toString()}`));
      if (Number(payload.code) !== 0 || !Array.isArray(payload.data)) {
        throw new Error(nonEmptyString(payload.message) || `心影没有返回“${workspace.name}”的项目`);
      }
      return payload.data.map(recordValue).flatMap((row) => {
        const remoteId = nonEmptyString(row.project_id);
        const name = nonEmptyString(row.project_name);
        const shortId = nonEmptyString(row.project_short_id);
        return remoteId && name && shortId ? [{ workspaceKey: workspace.key, remoteId, name, shortId }] : [];
      });
    }));

    const skuPayload = recordValue(await this.authenticatedGet(page, `/api/project/sku_type?group_id=${encodeURIComponent(groupId)}`).catch(() => null));
    const creationTypeOptions = Number(skuPayload.code) === 0 && Array.isArray(skuPayload.data)
      ? skuPayload.data.map(recordValue).map((row) => nonEmptyString(row.merchant_name)).filter(Boolean)
      : previous?.creationTypeOptions ?? [];
    const clientPayload = recordValue(await this.authenticatedGet(page, `/api/client/list?group_id=${encodeURIComponent(groupId)}`).catch(() => null));
    const customerOptions = Number(clientPayload.code) === 0 && Array.isArray(clientPayload.data)
      ? clientPayload.data.map(recordValue).map((row) => nonEmptyString(row.client_name)).filter(Boolean)
      : previous?.customerOptions ?? [];
    const currentWorkspaceKey = projectGroups.flat().find((project) => project.remoteId === currentRemoteId)?.workspaceKey
      ?? workspaces[0]?.key
      ?? "";
    return platformCatalogFromApi({
      currentRemoteId,
      currentWorkspaceKey,
      workspaces: workspaces.map(({ key, kind, name }) => ({ key, kind, name })),
      projects: projectGroups.flat(),
      customerOptions,
      creationTypeOptions,
    }, syncedAt, this.selectors.baseUrl, this.selectors.projects.homePath);
  }

  private async ensureHomePage(page: Page): Promise<Page> {
    let current: URL;
    try {
      current = new URL(page.url());
    } catch {
      throw new AppError("PLATFORM_PAGE_NOT_FOUND", "当前心影页面地址无效");
    }
    this.requireAuthenticatedPage(page);
    if (current.pathname !== this.selectors.projects.homePath) {
      await page.goto(platformHomeUrl(current.toString(), this.selectors.baseUrl, this.selectors.projects.homePath), {
        waitUntil: "domcontentloaded",
        timeout: 30_000,
      });
    }
    this.requireAuthenticatedPage(page);
    const trigger = await this.waitForVisible(page, this.selectors.projects.selectorTrigger, 20_000);
    if (!trigger) throw new AppError("PROJECT_SELECTOR_NOT_FOUND", "心影空间与项目选择器未加载");
    return page;
  }

  private isTransientProjectNavigationError(error: unknown): boolean {
    if (error instanceof AppError) {
      return new Set([
        "PLATFORM_PAGE_NOT_READY",
        "PROJECT_SELECTOR_NOT_FOUND",
        "WORKSPACE_LIST_NOT_FOUND",
        "PROJECT_LIST_NOT_FOUND",
        "PLATFORM_PROJECT_NOT_FOUND",
        "PLATFORM_PROJECT_SWITCH_FAILED",
        "GENERATION_SESSION_CREATE_FAILED",
      ]).has(error.code);
    }
    const message = error instanceof Error ? error.message : String(error);
    return /timeout|detached|execution context was destroyed|target page/i.test(message);
  }

  private async recoverProjectNavigation(page: Page, attempt: number): Promise<void> {
    await page.keyboard.press("Escape").catch(() => undefined);
    const current = page.url();
    await page.goto(platformHomeUrl(current, this.selectors.baseUrl, this.selectors.projects.homePath), {
      waitUntil: "domcontentloaded",
      timeout: 30_000,
    }).catch(() => undefined);
    await page.waitForTimeout(350 * attempt);
  }

  private async retryProjectNavigation<T>(page: Page, operation: () => Promise<T>, attempts = 3): Promise<T> {
    let lastError: unknown;
    for (let attempt = 1; attempt <= attempts; attempt += 1) {
      try {
        return await operation();
      } catch (error) {
        lastError = error;
        if (attempt >= attempts || !this.isTransientProjectNavigationError(error)) throw error;
        await this.recoverProjectNavigation(page, attempt);
      }
    }
    throw lastError;
  }

  private async openProjectSelector(page: Page): Promise<Locator> {
    const existing = await firstVisible(page, this.selectors.projects.selectorPanel);
    if (existing) return existing;
    const trigger = await this.waitForVisible(page, this.selectors.projects.selectorTrigger, 20_000);
    if (!trigger) throw new AppError("PROJECT_SELECTOR_NOT_FOUND", "找不到心影空间与项目选择器");
    await clickDom(trigger);
    const panel = await this.waitForVisible(page, this.selectors.projects.selectorPanel, 8_000);
    if (!panel) throw new AppError("PROJECT_SELECTOR_NOT_FOUND", "心影空间与项目列表未展开");
    return panel;
  }

  private async showWorkspaceLayer(page: Page, panel: Locator): Promise<Locator> {
    if ((await panel.getByText("项目列表", { exact: true }).filter({ visible: true }).count()) > 0) {
      const back = panel.getByText("返回", { exact: true }).filter({ visible: true }).first();
      if ((await back.count()) > 0) {
        await clickDom(back);
      }
    }
    const workspaces = await waitForCollectionWithin(panel, this.selectors.projects.workspaceItems, 8_000);
    if (!workspaces) throw new AppError("WORKSPACE_LIST_NOT_FOUND", "心影没有显示个人或团队空间列表");
    return workspaces;
  }

  private async readWorkspaceList(items: Locator, syncedAt: string, currentName: string): Promise<PlatformWorkspace[]> {
    const rows = await items.evaluateAll((elements) => elements.map((element, index) => ({
      text: (element.textContent ?? "").replace(/\s+/g, " ").trim(),
      active: element.classList.contains("is-active"),
      sortOrder: index,
    })).filter((item) => item.text));
    return rows.map((row) => {
      const personal = row.text.includes("个人空间") || row.text.includes("数据不与他人互通");
      const name = personal ? "个人空间" : row.text.replace(/数据不与他人互通/g, "").trim();
      const kind: PlatformWorkspace["kind"] = personal ? "personal" : "team";
      return {
        id: platformWorkspaceIdentity(kind, name),
        name,
        kind,
        description: personal ? "数据仅自己可见" : "项目与虚拟人像对团队成员共享",
        available: true,
        isCurrent: row.active || name === currentName,
        sortOrder: row.sortOrder,
        lastSeenAt: syncedAt,
      };
    });
  }

  private async chooseWorkspace(page: Page, panel: Locator, workspace: PlatformWorkspace): Promise<void> {
    let currentPanel = panel;
    for (let attempt = 0; attempt < 3; attempt += 1) {
      currentPanel = await this.openProjectSelector(page);
      const items = await this.showWorkspaceLayer(page, currentPanel);
      const clicked = await items.evaluateAll((elements, target) => {
        const match = elements.find((element) => {
          const text = ((element as HTMLElement).innerText ?? "").replace(/\s+/g, " ").trim();
          return target.kind === "personal" ? text.includes("个人空间") : text === target.name;
        });
        if (!(match instanceof HTMLElement)) return false;
        match.click();
        return true;
      }, { name: workspace.name, kind: workspace.kind }).catch(() => false);
      if (!clicked) throw new AppError("WORKSPACE_NOT_FOUND", `找不到心影空间：${workspace.name}`);
      const deadline = Date.now() + 4_000;
      while (Date.now() < deadline) {
        const heading = currentPanel.locator(".selector-back .elp1").filter({ visible: true }).first();
        const headingText = (await heading.innerText().catch(() => "")).replace(/\s+/g, " ").trim();
        const hasProjectLayer = (await currentPanel.getByText("项目列表", { exact: true }).filter({ visible: true }).count()) > 0;
        if (hasProjectLayer && headingText === workspace.name) return;
        await page.waitForTimeout(150);
      }
    }
    throw new AppError("PROJECT_LIST_NOT_FOUND", `未能打开“${workspace.name}”的项目列表`);
  }

  private async readProjectList(
    panel: Locator,
    workspace: PlatformWorkspace,
    syncedAt: string,
    currentName: string,
    currentRemoteId: string,
  ): Promise<PlatformProject[]> {
    const primarySelector = this.selectors.projects.projectItems[0] ?? ".selector-project-item";
    const projectCards = panel.locator(primarySelector).filter({ visible: true });
    await projectCards.first().waitFor({ state: "visible", timeout: 3_000 }).catch(() => undefined);
    const rows = await ((await projectCards.count()) > 0 ? projectCards : panel.locator("div").filter({ visible: true })).evaluateAll((elements) => {
      const records: Array<{ name: string; shortId: string; active: boolean; top: number }> = [];
      for (const element of elements) {
        const text = (element as HTMLElement).innerText?.trim() ?? "";
        const matches = text.match(/ID[：:]\s*([^\s]+)/g) ?? [];
        if (matches.length !== 1) continue;
        const lines = text.split(/\r?\n/).map((line) => line.trim()).filter(Boolean);
        const idIndex = lines.findIndex((line) => /^ID[：:]/.test(line));
        if (idIndex <= 0) continue;
        const name = lines[idIndex - 1];
        const shortId = lines[idIndex].replace(/^ID[：:]\s*/, "").trim();
        if (!name || !shortId || ["全部项目", "项目列表", "返回"].includes(name)) continue;
        const rect = element.getBoundingClientRect();
        records.push({ name, shortId, active: element.classList.contains("is-active"), top: rect.top });
      }
      const unique = new Map<string, { name: string; shortId: string; active: boolean; top: number }>();
      for (const row of records.sort((a, b) => a.top - b.top)) {
        const key = `${row.name}\n${row.shortId}`;
        if (!unique.has(key)) unique.set(key, row);
      }
      return [...unique.values()];
    });
    return rows.map((row, index) => {
      const current = row.active || row.name === currentName;
      const remoteId = current ? currentRemoteId : "";
      return {
        id: platformProjectIdentity(workspace.id, row.name, row.shortId),
        workspaceId: workspace.id,
        name: row.name,
        shortId: row.shortId,
        remoteId,
        homeUrl: remoteId ? `${this.selectors.baseUrl.replace(/\/$/, "")}${this.selectors.projects.homePath}?projectId=${encodeURIComponent(remoteId)}` : "",
        available: true,
        isCurrent: current,
        sortOrder: index,
        lastSeenAt: syncedAt,
      };
    });
  }

  private async chooseProject(page: Page, panel: Locator, project: PlatformProject): Promise<string> {
    const previousRemoteId = new URL(page.url()).searchParams.get("projectId") ?? "";
    const primarySelector = this.selectors.projects.projectItems[0] ?? ".selector-project-item";
    const cards = panel.locator(primarySelector).filter({ visible: true });
    const loaded = await cards.first().waitFor({ state: "visible", timeout: 8_000 }).then(() => true).catch(() => false);
    if (!loaded) throw new AppError("PLATFORM_PROJECT_NOT_FOUND", `找不到心影项目：${project.name}`);
    const clicked = await cards.evaluateAll((elements, target) => {
      const match = elements.find((element) => {
        const name = element.querySelector(".project-item-name")?.textContent?.trim()
          ?? (element as HTMLElement).innerText.split(/\r?\n/)[0]?.trim()
          ?? "";
        const text = ((element as HTMLElement).innerText ?? "").replace(/\s+/g, " ");
        return name === target.name && (!target.shortId || text.includes(target.shortId));
      });
      if (!(match instanceof HTMLElement)) return false;
      match.click();
      return true;
    }, { name: project.name, shortId: project.shortId }).catch(() => false);
    if (!clicked) throw new AppError("PLATFORM_PROJECT_NOT_FOUND", `找不到心影项目：${project.name}`);
    const deadline = Date.now() + 12_000;
    let stableRemoteId = "";
    let stableRounds = 0;
    while (Date.now() < deadline) {
      const remoteId = new URL(page.url()).searchParams.get("projectId") ?? "";
      const trigger = await firstVisible(page, this.selectors.projects.selectorTrigger);
      const triggerText = (await trigger?.innerText().catch(() => "")) ?? "";
      if (remoteId && triggerText.includes(project.name)) return remoteId;
      if (remoteId && remoteId === stableRemoteId) stableRounds += 1;
      else {
        stableRemoteId = remoteId;
        stableRounds = remoteId ? 1 : 0;
      }
      // The projectId is the authoritative switch result. Heart sometimes
      // updates the selector caption noticeably later than the URL.
      if (remoteId && remoteId !== previousRemoteId && stableRounds >= 3) return remoteId;
      await page.waitForTimeout(200);
    }
    throw new AppError("PLATFORM_PROJECT_SWITCH_FAILED", `心影未能切换到项目：${project.name}`);
  }

  private async openGenerationSession(page: Page, remoteProjectId: string, conversationId?: string): Promise<string> {
    this.requireAuthenticatedPage(page);
    const targetUrl = new URL(`${this.selectors.baseUrl.replace(/\/$/, "")}/agentlab?tab=generation`);
    targetUrl.searchParams.set("projectId", remoteProjectId);
    let sessionId = conversationId?.trim() ?? "";
    if (!sessionId) {
      // Verified against Heart's content-generation frontend. Do not click the
      // new Agent sidebar's “新建会话”: that starts a designer/chat session.
      // Create exactly once; a timeout is ambiguous and must not be retried.
      const envelope = recordValue(await this.authenticatedRequest(page, "/api/avp_agent/session/create", {
        session_type: "creation", project_id: remoteProjectId,
      }));
      sessionId = nonEmptyString(recordValue(envelope.data).avp_session_id);
      if (Number(envelope.code) !== 0 || !sessionId || sessionId === safeGenerationUrl(page.url())?.searchParams.get("sessionId")) {
        throw new AppError("GENERATION_SESSION_CREATE_FAILED", nonEmptyString(envelope.message) || "心影未确认新建会话，请刷新对话列表确认；不会自动重复创建");
      }
    }
    targetUrl.searchParams.set("sessionId", sessionId);
    // Binding need not navigate the embedded page or clear its staged draft.
    return targetUrl.toString();
  }

  private async readPlatformCatalogApi(
    page: Page,
    syncedAt: string,
    previous?: PlatformCatalogSnapshot,
  ): Promise<PlatformCatalogSnapshot> {
    this.requireAuthenticatedPage(page);
    const currentRemoteId = new URL(page.url()).searchParams.get("projectId") ?? "";
    let currentContext: Record<string, unknown> = {};
    let teamRows: Array<Record<string, unknown>> = [];
    let skuRows: Array<Record<string, unknown>> = [];
    let clientRows: Array<Record<string, unknown>> = [];
    const selectorCaption = await firstVisible(page, this.selectors.projects.selectorTrigger);
    const currentWorkspaceName = ((await selectorCaption?.innerText().catch(() => "")) ?? "")
      .split(/[｜|]/)[0]?.trim() ?? "";
    const projectLists = new Map<string, Array<Record<string, unknown>>>();
    const pending = new Set<Promise<void>>();
    const rowsFromEnvelope = (value: unknown): Array<Record<string, unknown>> => {
      if (!value || typeof value !== "object") return [];
      const envelope = value as { code?: unknown; data?: unknown };
      if (Number(envelope.code) !== 0 || !Array.isArray(envelope.data)) return [];
      return envelope.data.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"));
    };
    const onResponse = (response: Response): void => {
      let url: URL;
      try {
        url = new URL(response.url());
      } catch {
        return;
      }
      if (!hostMatches(url.hostname, "blueaivideo.com") || response.request().method() !== "GET") return;
      if (!["/api/user/info/", "/api/team/list/", "/api/project/list", "/api/project/sku_type", "/api/client/list"].includes(url.pathname)) return;
      const task = response.json().then((body: unknown) => {
        if (url.pathname === "/api/user/info/") {
          const envelope = body && typeof body === "object" ? body as { code?: unknown; data?: unknown } : {};
          const data = Number(envelope.code) === 0 && envelope.data && typeof envelope.data === "object"
            ? envelope.data as Record<string, unknown>
            : {};
          currentContext = data.cur_group_team_info && typeof data.cur_group_team_info === "object"
            ? data.cur_group_team_info as Record<string, unknown>
            : {};
          return;
        }
        const rows = rowsFromEnvelope(body);
        if (url.pathname === "/api/team/list/") teamRows = rows;
        else if (url.pathname === "/api/project/sku_type") skuRows = rows;
        else if (url.pathname === "/api/client/list") clientRows = rows;
        else {
          const projectType = url.searchParams.get("project_type") ?? "";
          const teamId = url.searchParams.get("team_id") ?? "";
          projectLists.set(projectType === "PERSONAL_PROJECT" ? "personal" : `team:${teamId}`, rows);
        }
      }).catch(() => undefined).finally(() => pending.delete(task));
      pending.add(task);
    };

    page.on("response", onResponse);
    try {
      const homeUrl = platformHomeUrl(page.url(), this.selectors.baseUrl, this.selectors.projects.homePath);
      await page.goto(homeUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
      const panel = await this.openProjectSelector(page);
      await this.showWorkspaceLayer(page, panel);
      const metadataDeadline = Date.now() + 3_000;
      while (Date.now() < metadataDeadline && !teamRows.length) {
        if (pending.size) await Promise.allSettled([...pending]);
        await page.waitForTimeout(50);
      }
      if (!teamRows.length) throw new Error("心影页面没有返回空间目录响应");
      const currentTeamId = typeof currentContext.team_id === "string" ? currentContext.team_id.trim() : "";
      const targets = teamRows.flatMap((row, sortOrder): Array<PlatformWorkspace & { listKey: string; teamId: string }> => {
        const personal = row.space_type === "PRIVATE";
        const teamId = typeof row.team_id === "string" ? row.team_id.trim() : "";
        const name = personal ? "个人空间" : typeof row.team_name === "string" ? row.team_name.trim() : "";
        if (!personal && (!teamId || !name)) return [];
        const kind: PlatformWorkspace["kind"] = personal ? "personal" : "team";
        return [{
          id: platformWorkspaceIdentity(kind, name),
          name,
          kind,
          description: personal ? "数据仅自己可见" : "项目与虚拟人像对团队成员共享",
          available: true,
          isCurrent: currentTeamId ? teamId === currentTeamId : name === currentWorkspaceName,
          sortOrder,
          lastSeenAt: syncedAt,
          listKey: personal ? "personal" : `team:${teamId}`,
          teamId,
        }];
      }).sort((left, right) => Number(left.isCurrent) - Number(right.isCurrent));
      let changedWorkspace = false;
      for (const target of targets) {
        if (target.isCurrent && !changedWorkspace && projectLists.has(target.listKey)) continue;
        const panel = await this.openProjectSelector(page);
        const items = await this.showWorkspaceLayer(page, panel);
        const responsePromise = page.waitForResponse((response) => {
          try {
            const url = new URL(response.url());
            if (url.pathname !== "/api/project/list" || response.request().method() !== "GET") return false;
            const personal = url.searchParams.get("project_type") === "PERSONAL_PROJECT";
            const teamId = url.searchParams.get("team_id") ?? "";
            return target.kind === "personal" ? personal : !personal && teamId === target.teamId;
          } catch {
            return false;
          }
        }, { timeout: 5_000 });
        let clicked = false;
        try {
          clicked = await items.evaluateAll((elements, requested) => {
            const match = elements.find((element) => {
              const text = ((element as HTMLElement).innerText ?? "").replace(/\s+/g, " ").trim();
              return requested.kind === "personal" ? text.includes("个人空间") : text === requested.name;
            });
            if (!(match instanceof HTMLElement)) return false;
            match.click();
            return true;
          }, { name: target.name, kind: target.kind });
        } catch (error) {
          void responsePromise.catch(() => undefined);
          throw error;
        }
        if (!clicked) {
          void responsePromise.catch(() => undefined);
          throw new Error(`心影找不到空间“${target.name}”`);
        }
        await responsePromise;
        if (!target.isCurrent) changedWorkspace = true;
        if (pending.size) await Promise.allSettled([...pending]);
        if (!projectLists.has(target.listKey)) throw new Error(`心影没有返回“${target.name}”的项目目录响应`);
      }
      if (pending.size) await Promise.allSettled([...pending]);
      await page.keyboard.press("Escape").catch(() => undefined);
    } finally {
      page.off("response", onResponse);
    }
    const expectedProjectLists = teamRows.filter((row) => row.space_type === "PRIVATE"
      || (typeof row.team_id === "string" && row.team_id.trim())).length;
    if (!teamRows.length || !expectedProjectLists || projectLists.size < expectedProjectLists) {
      throw new Error(`心影页面没有返回完整的空间或项目目录响应（应有 ${expectedProjectLists}，实际 ${projectLists.size}）`);
    }

    const groupId = typeof currentContext.group_id === "string" && currentContext.group_id
      ? currentContext.group_id
      : teamRows.find((row) => typeof row.group_id === "string" && row.group_id)?.group_id as string | undefined ?? "current";
    const workspaces = teamRows.flatMap((row) => {
      const personal = row.space_type === "PRIVATE";
      const teamId = typeof row.team_id === "string" ? row.team_id.trim() : "";
      const name = personal ? "个人空间" : typeof row.team_name === "string" ? row.team_name.trim() : "";
      if (!personal && (!teamId || !name)) return [];
      return [{
        key: personal ? `personal:${groupId}` : `team:${teamId}`,
        kind: personal ? "personal" as const : "team" as const,
        name,
        projectListKey: personal ? "personal" : `team:${teamId}`,
      }];
    });
    const projects = workspaces.flatMap((workspace) => (projectLists.get(workspace.projectListKey) ?? []).flatMap((row) => {
      const remoteId = typeof row.project_id === "string" ? row.project_id.trim() : "";
      const name = typeof row.project_name === "string" ? row.project_name.trim() : "";
      const shortId = typeof row.project_short_id === "string" ? row.project_short_id.trim() : "";
      return remoteId && name && shortId ? [{ workspaceKey: workspace.key, remoteId, name, shortId }] : [];
    }));
    const currentTeamId = typeof currentContext.team_id === "string" ? currentContext.team_id.trim() : "";
    const currentWorkspaceKey = currentTeamId
      ? `team:${currentTeamId}`
      : workspaces.find((workspace) => workspace.name === currentWorkspaceName)?.key ?? `personal:${groupId}`;
    let customerOptions = clientRows.flatMap((row) => typeof row.client_name === "string" ? [row.client_name] : []);
    let creationTypeOptions = skuRows.flatMap((row) => typeof row.merchant_name === "string" ? [row.merchant_name] : []);
    if (!customerOptions.length) customerOptions = previous?.customerOptions ?? [];
    if (!creationTypeOptions.length) creationTypeOptions = previous?.creationTypeOptions ?? [];
    if (!customerOptions.length && workspaces.some((workspace) => workspace.kind === "team")) {
      customerOptions = await this.readProjectCustomerOptions(page).catch(() => []);
    }
    if (!creationTypeOptions.length) {
      const options = await this.readProjectFormOptions(page);
      if (!customerOptions.length) customerOptions = options.customerOptions;
      creationTypeOptions = options.creationTypeOptions;
    }
    return platformCatalogFromApi({
      currentRemoteId,
      currentWorkspaceKey,
      workspaces: workspaces.map(({ key, kind, name }) => ({ key, kind, name })),
      projects,
      customerOptions,
      creationTypeOptions,
    }, syncedAt, this.selectors.baseUrl, this.selectors.projects.homePath);
  }

  private async readProjectCustomerOptions(page: Page): Promise<string[]> {
    let dialog = await firstVisible(page, this.selectors.projects.newProjectDialog);
    if (dialog) {
      const existingCancel = dialog.getByText("取消", { exact: true }).filter({ visible: true }).first();
      if ((await existingCancel.count()) > 0) await clickDom(existingCancel).catch(() => undefined);
    }
    await page.keyboard.press("Escape").catch(() => undefined);
    const button = await firstVisible(page, this.selectors.projects.newProjectButtons);
    if (!button) return [];
    const responsePromise = page.waitForResponse((response) => {
      try {
        const url = new URL(response.url());
        return hostMatches(url.hostname, "blueaivideo.com")
          && url.pathname === "/api/client/list" && response.request().method() === "GET";
      } catch {
        return false;
      }
    }, { timeout: 5_000 });
    try {
      await clickDom(button);
      dialog = await this.waitForVisible(page, this.selectors.projects.newProjectDialog, 5_000);
      if (!dialog) return [];
      const customerInput = await firstVisibleWithin(dialog, this.selectors.projects.customerInputs);
      if (customerInput) await clickDom(customerInput);
      const response = await responsePromise;
      const body = await response.json() as { code?: unknown; data?: unknown };
      if (Number(body.code) !== 0 || !Array.isArray(body.data)) return [];
      return [...new Set(body.data.flatMap((item) => item && typeof item === "object"
        && typeof (item as { client_name?: unknown }).client_name === "string"
        ? [(item as { client_name: string }).client_name.trim()]
        : []).filter(Boolean))];
    } finally {
      void responsePromise.catch(() => undefined);
      if (dialog) {
        const cancel = dialog.getByText("取消", { exact: true }).filter({ visible: true }).first();
        if ((await cancel.count()) > 0) await clickDom(cancel).catch(() => undefined);
      }
    }
  }

  private async readProjectFormOptions(page: Page): Promise<{ customerOptions: string[]; creationTypeOptions: string[] }> {
    const existingDialog = await firstVisible(page, this.selectors.projects.newProjectDialog);
    if (existingDialog) {
      const existingCancel = existingDialog.getByText("取消", { exact: true }).filter({ visible: true }).first();
      if ((await existingCancel.count()) > 0) {
        await clickDom(existingCancel);
        await existingDialog.waitFor({ state: "hidden", timeout: 8_000 }).catch(() => undefined);
      }
    }
    await page.keyboard.press("Escape").catch(() => undefined);
    await page.waitForTimeout(150);
    const button = await firstVisible(page, this.selectors.projects.newProjectButtons);
    if (!button) return { customerOptions: [], creationTypeOptions: [] };
    await clickDom(button);
    const dialog = await this.waitForVisible(page, this.selectors.projects.newProjectDialog, 8_000);
    if (!dialog) return { customerOptions: [], creationTypeOptions: [] };
    const read = async (input: Locator | null, chooseFirst: boolean): Promise<string[]> => {
      if (!input) return [];
      await clickDom(input);
      const control = await input.getAttribute("aria-controls");
      const options = control ? page.locator(`[id="${control}"] [role="option"]`).filter({ visible: true }) : page.getByRole("option").filter({ visible: true });
      await options.first().waitFor({ state: "visible", timeout: 3_000 }).catch(() => undefined);
      const values = (await options.allTextContents()).map((item) => item.trim()).filter(Boolean);
      if (chooseFirst && values.length && !(await input.inputValue()).trim()) await clickDom(options.first());
      else await page.keyboard.press("Escape");
      return values;
    };
    try {
      const customerInput = await firstVisibleWithin(dialog, this.selectors.projects.customerInputs);
      const creationTypeInput = await firstVisibleWithin(dialog, this.selectors.projects.creationTypeInputs);
      const customerOptions = await read(customerInput, true);
      const creationTypeOptions = await read(creationTypeInput, false);
      return { customerOptions, creationTypeOptions };
    } finally {
      const cancel = dialog.getByText("取消", { exact: true }).filter({ visible: true }).first();
      if ((await cancel.count()) > 0) await clickDom(cancel).catch(() => undefined);
    }
  }

  async syncPlatformCatalog(previous?: PlatformCatalogSnapshot): Promise<PlatformCatalogSnapshot> {
    const page = await this.page();
    const originalUrl = page.url();
    const syncedAt = new Date().toISOString();
    try {
      // Fast path: request every accessible project list with Heart's own
      // signed-in browser credential. This avoids switching each workspace in
      // the selector and leaves the user's current page untouched.
      return await this.readPlatformCatalogDirect(page, syncedAt, previous);
    } catch {
      // Keep the response-capture and DOM paths below for Heart deployments
      // whose account policy does not allow same-origin direct requests.
    }
    try {
      // Capture the read-only JSON responses that Heart's own selector issues.
      // This keeps the official workspace switch behavior while avoiding slow
      // card-by-card DOM reconstruction and returns every full projectId in one
      // sync. Keep the DOM route as a compatibility fallback if the response
      // schema changes.
      return await this.readPlatformCatalogApi(page, syncedAt, previous);
    } catch {
      // Fall through to the selector-driven compatibility path below.
    }
    const currentUrl = new URL(originalUrl);
    const currentRemoteId = currentUrl.searchParams.get("projectId") ?? "";
    const readCatalog = async (): Promise<PlatformCatalogSnapshot> => {
      await this.ensureHomePage(page);
      const trigger = await this.waitForVisible(page, this.selectors.projects.selectorTrigger, 20_000);
      const triggerParts = ((await trigger?.innerText().catch(() => "")) ?? "").split("｜").map((item) => item.trim());
      const currentWorkspaceName = triggerParts[0] ?? "";
      const currentProjectName = triggerParts[1] ?? "";
      let panel = await this.openProjectSelector(page);
      const workspaceItems = await this.showWorkspaceLayer(page, panel);
      const workspaces = await this.readWorkspaceList(workspaceItems, syncedAt, currentWorkspaceName);
      const projects: PlatformProject[] = [];
      for (const workspace of workspaces) {
        panel = await this.openProjectSelector(page);
        await this.chooseWorkspace(page, panel, workspace);
        projects.push(...await this.readProjectList(panel, workspace, syncedAt, workspace.isCurrent ? currentProjectName : "", workspace.isCurrent ? currentRemoteId : ""));
        const back = panel.getByText("返回", { exact: true }).filter({ visible: true }).first();
        if ((await back.count()) > 0) await clickDom(back);
      }
      const options = await this.readProjectFormOptions(page);
      const currentProject = projects.find((project) => project.isCurrent);
      return {
        workspaces,
        projects,
        currentWorkspaceId: workspaces.find((workspace) => workspace.isCurrent)?.id ?? "",
        currentProjectId: currentProject?.id ?? "",
        ...options,
        syncedAt,
      };
    };
    try {
      return await this.retryProjectNavigation(page, readCatalog);
    } finally {
      if (page.url() !== originalUrl) {
        await page.goto(originalUrl, { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => undefined);
      }
    }
  }

  async listPlatformConversations(catalog: PlatformCatalogSnapshot, projectId: string): Promise<PlatformConversation[]> {
    const project = catalog.projects.find((item) => item.id === projectId && item.available);
    if (!project) throw new AppError("PLATFORM_PROJECT_NOT_FOUND", "所选心影项目不在当前同步目录中");
    const workspace = catalog.workspaces.find((item) => item.id === project.workspaceId && item.available);
    if (!workspace) throw new AppError("WORKSPACE_NOT_FOUND", "所选项目的心影空间当前不可用");
    const page = await this.page();
    const resolveRemoteId = async (): Promise<string> => {
      if (project.remoteId) return project.remoteId;
      await this.ensureHomePage(page);
      const panel = await this.openProjectSelector(page);
      await this.chooseWorkspace(page, panel, workspace);
      return this.chooseProject(page, panel, project);
    };
    const remoteId = await this.retryProjectNavigation(page, resolveRemoteId);
    const current = safeGenerationUrl(page.url());
    const currentSessionId = current?.searchParams.get("projectId") === remoteId
      ? current.searchParams.get("sessionId") ?? ""
      : "";
    let lastError: unknown;
    for (const endpoint of ["/api/agentproxy/api/avp_agent/skill/session_list", "/api/avp_agent/session/list"]) {
      try {
        const sessions = new Map<string, unknown>();
        let offset = 0;
        for (let pageNumber = 1; pageNumber <= 100; pageNumber += 1) {
          const query = new URLSearchParams({ project_id: remoteId, page_size: "40", page: String(pageNumber), offset: String(offset), keyword: "" });
          if (endpoint === "/api/avp_agent/session/list") query.set("session_biz_type", "stooory");
          const envelope = recordValue(await this.authenticatedGet(page, `${endpoint}?${query}`));
          if (Number(envelope.code) !== 0) throw new Error(nonEmptyString(envelope.message) || "心影返回了错误状态");
          const data = recordValue(envelope.data);
          if (!Array.isArray(data.sessions)) throw new Error("心影对话列表结构已变化");
          const before = sessions.size;
          for (const value of data.sessions) {
            const row = recordValue(value);
            const id = nonEmptyString(row.avp_session_id, row.session_id, row.id);
            if (id) sessions.set(id, value);
          }
          offset += data.sessions.length;
          const total = Number(data.total);
          if ((Number.isFinite(total) && offset >= total) || (!Number.isFinite(total) && data.sessions.length < 40)) {
            return platformConversationsFromApi({ code: 0, data: { sessions: [...sessions.values()] } }, project.id, currentSessionId);
          }
          if (!data.sessions.length || before === sessions.size) throw new Error("心影对话分页未返回完整记录");
        }
        throw new Error("心影对话记录超过单次读取上限");
      } catch (cause) {
        lastError = cause;
      }
    }
    // Never click through the sidebar to enumerate sessions: it destroys the
    // current draft, is slow, and can return the previous URL for a new row.
    throw new AppError("PLATFORM_CONVERSATIONS_UNAVAILABLE", `暂时无法读取心影对话，请重试；不会切换或新建对话。${lastError instanceof Error ? lastError.message : ""}`);
  }

  async openPlatformProject(catalog: PlatformCatalogSnapshot, projectId: string, conversationId?: string): Promise<PlatformProjectBinding> {
    const project = catalog.projects.find((item) => item.id === projectId && item.available);
    if (!project) throw new AppError("PLATFORM_PROJECT_NOT_FOUND", "所选心影项目不在当前同步目录中");
    const workspace = catalog.workspaces.find((item) => item.id === project.workspaceId && item.available);
    if (!workspace) throw new AppError("WORKSPACE_NOT_FOUND", "所选项目的心影空间当前不可用");
    const page = await this.page();
    const open = async () => {
      // Once a project has been opened, its full remoteId is persisted. Going
      // straight to avpAgent avoids the slow and occasionally stale selector.
      if (project.remoteId) {
        return project.remoteId;
      }
      await this.ensureHomePage(page);
      const panel = await this.openProjectSelector(page);
      await this.chooseWorkspace(page, panel, workspace);
      const remoteId = await this.chooseProject(page, panel, project);
      return remoteId;
    };
    const remoteId = await this.retryProjectNavigation(page, open);
    const generationUrl = await this.openGenerationSession(page, remoteId, conversationId);
    return {
      workspace: { ...workspace, isCurrent: true, lastSeenAt: new Date().toISOString() },
      project: {
        ...project,
        remoteId,
        homeUrl: `${this.selectors.baseUrl.replace(/\/$/, "")}${this.selectors.projects.homePath}?projectId=${encodeURIComponent(remoteId)}`,
        isCurrent: true,
        lastSeenAt: new Date().toISOString(),
      },
      generationUrl,
    };
  }

  async createPlatformProject(catalog: PlatformCatalogSnapshot, input: PlatformProjectCreateInput): Promise<PlatformProjectBinding> {
    const workspace = catalog.workspaces.find((item) => item.id === input.workspaceId && item.available);
    if (!workspace) throw new AppError("WORKSPACE_NOT_FOUND", "请选择有效的个人或团队空间");
    const name = input.name.trim();
    if (!name) throw new AppError("INVALID_PROJECT", "项目名称不能为空");
    const page = await this.page();
    await this.ensureHomePage(page);
    let panel = await this.openProjectSelector(page);
    await this.chooseWorkspace(page, panel, workspace);
    const anchorProject = catalog.projects.find((project) => project.workspaceId === workspace.id && project.available);
    if (anchorProject) {
      await this.chooseProject(page, panel, anchorProject);
      await this.ensureHomePage(page);
    }
    await page.keyboard.press("Escape").catch(() => undefined);
    const existingDialog = await firstVisible(page, this.selectors.projects.newProjectDialog);
    if (existingDialog) {
      const existingCancel = existingDialog.getByText("取消", { exact: true }).filter({ visible: true }).first();
      if ((await existingCancel.count()) > 0) {
        await clickDom(existingCancel);
        await existingDialog.waitFor({ state: "hidden", timeout: 8_000 }).catch(() => undefined);
      }
    }
    const button = await firstVisible(page, this.selectors.projects.newProjectButtons);
    if (!button) throw new AppError("NEW_PROJECT_BUTTON_NOT_FOUND", "找不到心影“新建项目”入口");
    await clickDom(button);
    const dialog = await this.waitForVisible(page, this.selectors.projects.newProjectDialog, 8_000);
    if (!dialog) throw new AppError("NEW_PROJECT_DIALOG_NOT_FOUND", "心影新建项目表单未打开");
    const nameInput = await firstVisibleWithin(dialog, this.selectors.projects.projectNameInputs);
    if (!nameInput) throw new AppError("NEW_PROJECT_FORM_CHANGED", "找不到心影项目名称输入框");
    await nameInput.fill(name);
    const choose = async (combo: Locator, value: string): Promise<void> => {
      await clickDom(combo);
      const option = page.getByRole("option", { name: value, exact: true }).filter({ visible: true }).first();
      await option.waitFor({ state: "visible", timeout: 8_000 });
      await clickDom(option);
    };
    const customerCombo = await firstVisibleWithin(dialog, this.selectors.projects.customerInputs);
    const creationTypeCombo = await firstVisibleWithin(dialog, this.selectors.projects.creationTypeInputs);
    if (customerCombo) {
      if (!input.customer.trim()) throw new AppError("NEW_PROJECT_CUSTOMER_REQUIRED", "团队空间新建项目必须选择所属客户");
      await choose(customerCombo, input.customer);
    }
    if (!creationTypeCombo) throw new AppError("NEW_PROJECT_FORM_CHANGED", "心影新建项目缺少“视频创作类型”字段");
    await choose(creationTypeCombo, input.creationType);
    const confirm = dialog.getByText("确认", { exact: true }).filter({ visible: true }).first();
    if ((await confirm.count()) === 0 || !(await confirm.isEnabled())) throw new AppError("NEW_PROJECT_FORM_INCOMPLETE", "心影新建项目表单尚未满足提交条件");
    await clickDom(confirm);
    await dialog.waitFor({ state: "hidden", timeout: 20_000 });
    const deadline = Date.now() + 20_000;
    let remoteId = "";
    while (Date.now() < deadline) {
      remoteId = new URL(page.url()).searchParams.get("projectId") ?? "";
      const trigger = await firstVisible(page, this.selectors.projects.selectorTrigger);
      if (remoteId && ((await trigger?.innerText().catch(() => "")) ?? "").includes(name)) break;
      await page.waitForTimeout(250);
    }
    if (!remoteId) throw new AppError("PLATFORM_PROJECT_CREATE_FAILED", "心影未返回新项目编号");
    panel = await this.openProjectSelector(page);
    if ((await panel.getByText("项目列表", { exact: true }).filter({ visible: true }).count()) === 0) await this.chooseWorkspace(page, panel, workspace);
    const rows = await this.readProjectList(panel, workspace, new Date().toISOString(), name, remoteId);
    const created = rows.find((item) => item.name === name) ?? {
      id: platformProjectIdentity(workspace.id, name, remoteId),
      workspaceId: workspace.id,
      name,
      shortId: remoteId.slice(0, 8),
      remoteId,
      homeUrl: `${this.selectors.baseUrl.replace(/\/$/, "")}${this.selectors.projects.homePath}?projectId=${encodeURIComponent(remoteId)}`,
      available: true,
      isCurrent: true,
      sortOrder: 0,
      lastSeenAt: new Date().toISOString(),
    };
    const generationUrl = await this.openGenerationSession(page, remoteId);
    return { workspace: { ...workspace, isCurrent: true }, project: { ...created, remoteId, isCurrent: true }, generationUrl };
  }

  async syncPlatformPortraits(targetUrl?: string, modelName = "Seedance 2.5 全能参考", workspaceId = ""): Promise<PlatformPortrait[]> {
    const page = await this.page();
    const originalUrl = page.url();
    const target = targetUrl ? safeGenerationUrl(targetUrl) : safeGenerationUrl(originalUrl);
    if (!target) throw new AppError("GENERATION_PAGE_REQUIRED", "请先绑定或打开一个心影内容生成会话，再同步虚拟人像库");
    const libraryNavigation = portraitLibraryNavigation(target.toString(), originalUrl);
    if (libraryNavigation) {
      await page.goto(libraryNavigation.toString(), { waitUntil: "domcontentloaded", timeout: 30_000 });
    }
    this.requireAuthenticatedPage(page);
    const composer = await this.waitForVisible(page, this.selectors.generation.composer, 20_000);
    if (!composer) throw new AppError("GENERATION_PAGE_NOT_READY", "心影内容生成页未完成加载");
    const modelToggle = await firstVisible(page, this.selectors.generation.modelToggle);
    const originalModel = (await modelToggle?.innerText().catch(() => ""))?.trim() ?? "";
    // Capture only business rows already requested by the visible picker. No
    // headers/cookies are read and no extra management request is sent.
    const confirmed = new Map<string, PlatformPortraitApiRecord>();
    const pendingReads: Promise<void>[] = [];
    const readPortraitResponse = (response: Response) => {
      try {
        const url = new URL(response.url());
        if (!response.ok() || url.origin !== target.origin || url.pathname !== "/api/portraits/list" || response.request().method() !== "POST" || pendingReads.length >= 200) return;
        if (String(recordValue(response.request().postDataJSON()).project_id ?? "") !== target.searchParams.get("projectId")) return;
        pendingReads.push(response.json().then(payload => {
          if (!platformMutationResult(payload, true).ok) return;
          for (const record of platformPortraitApiRecords(payload)) if (record.portraitId) confirmed.set(record.portraitId, record);
        }).catch(() => undefined));
      } catch { /* Missing business metadata must not block the existing picker. */ }
    };
    const modelCheckpoint = await this.configureModel(page, modelName);
    if (modelCheckpoint) throw new AppError("PORTRAIT_MODEL_UNAVAILABLE", modelCheckpoint.message);
    const entry = await this.findVisibleWithRecovery(page, this.selectors.generation.portraitEntry, "打开心影认证虚拟人像选择器", "click", ["button", "link"]);
    if (!entry) throw new AppError("PORTRAIT_PICKER_NOT_FOUND", "当前心影模型未显示“+V角色”入口");

    let dialog: Locator | null = null;
    try {
      page.on("response", readPortraitResponse);
      await clickDom(entry);
      dialog = await this.waitForVisible(page, this.selectors.generation.portraitDialog, 8_000);
      if (!dialog) throw new AppError("PORTRAIT_PICKER_NOT_FOUND", "心影认证角色库未打开");
      await dialog.waitFor({ state: "visible", timeout: 8_000 });
      await this.setPortraitSourceFilter(page, dialog, "全部");
      const cards = await waitForCollectionWithin(dialog, this.selectors.generation.portraitCards, 20_000);
      if (!cards) throw new AppError("PORTRAIT_LIBRARY_EMPTY", "心影认证角色库没有可同步的人像卡片");
      // “全部人像”会持续按约 45 张一批追加，实际不是一个可穷尽的快照。
      // 读取最新的一段窗口并由本地增量合并；不能因本轮未滚到旧角色而将其失效。
      await this.loadPortraitCards(cards, 30, 6, 400);
      const syncedAt = new Date().toISOString();
      const entries = await this.readPortraitCardEntries(cards);
      const unique = new Map<string, PlatformPortrait>();
      for (const [index, item] of entries.entries()) {
        const identity = platformPortraitIdentity(item.displayName, item.previewUrl, workspaceId);
        unique.set(identity.id, {
          ...identity,
          displayName: item.displayName,
          previewUrl: item.previewUrl,
          workspaceId,
          ownerType: "public",
          mediaKind: portraitMediaKindFromPreviewUrl(item.previewUrl),
          sortOrder: index,
          deleteSortOrder: null,
          canDelete: item.canDelete && (unique.get(identity.id)?.canDelete ?? true),
          available: true,
          lastSeenAt: syncedAt,
        });
      }
      await this.setPortraitSourceFilter(page, dialog, "上传人像");
      const uploadedCards = await waitForCollectionWithin(dialog, this.selectors.generation.portraitCards, 20_000);
      if (!uploadedCards) throw new AppError("PORTRAIT_LIBRARY_EMPTY", "心影上传人像筛选结果为空");
      await this.loadPortraitCards(uploadedCards, 30, 6, 400);
      const uploadedEntries = await this.readPortraitCardEntries(uploadedCards);
      for (const [index, item] of uploadedEntries.entries()) {
        const identity = platformPortraitIdentity(item.displayName, item.previewUrl, workspaceId);
        const existing = unique.get(identity.id);
        unique.set(identity.id, {
          ...identity,
          displayName: item.displayName,
          previewUrl: item.previewUrl,
          workspaceId,
          ownerType: "team",
          mediaKind: existing?.mediaKind ?? portraitMediaKindFromPreviewUrl(item.previewUrl),
          sortOrder: existing?.sortOrder ?? unique.size,
          deleteSortOrder: index,
          canDelete: item.canDelete && (existing?.canDelete ?? true),
          available: true,
          lastSeenAt: syncedAt,
        });
      }
      await this.setPortraitSourceFilter(page, dialog, "全部");
      // Identity enrichment is optional; a slow response body must not stall
      // the existing library sync or delay the user's next submission.
      let identityTimeout: ReturnType<typeof setTimeout> | undefined;
      try {
        await Promise.race([Promise.all(pendingReads), new Promise<void>(resolve => { identityTimeout = setTimeout(resolve, 1_500); })]);
      } finally { if (identityTimeout) clearTimeout(identityTimeout); }
      return enrichPortraitSyncIdentities([...unique.values()], [...confirmed.values()]);
    } finally {
      page.off("response", readPortraitResponse);
      if (dialog && (await dialog.isVisible().catch(() => false))) {
        const cancel = dialog.getByText("取消", { exact: true }).filter({ visible: true }).first();
        if ((await cancel.count()) > 0) await clickDom(cancel).catch(() => undefined);
      }
      if (originalModel && originalModel !== modelName && safeGenerationUrl(page.url())) {
        await this.configureModel(page, originalModel).catch(() => undefined);
      }
      if (originalUrl !== page.url()) {
        let restore: URL | null = null;
        try {
          const parsed = new URL(originalUrl);
          if (hostMatches(parsed.hostname, "blueaivideo.com")) restore = parsed;
        } catch {
          restore = null;
        }
        if (restore) await page.goto(restore.toString(), { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => undefined);
      }
    }
  }

  private async setPortraitSourceFilter(page: Page, dialog: Locator, label: "全部" | "上传人像"): Promise<void> {
    return selectPortraitSourceFilter(page, dialog, label);
  }

  private async readPortraitCardEntries(cards: Locator): Promise<Array<{ displayName: string; previewUrl: string; canDelete: boolean }>> {
    return cards.evaluateAll((elements) => elements.map((card) => ({
      displayName: (card.querySelector(".face-name-text")?.textContent ?? card.textContent ?? "").replace(/\s+/g, " ").trim(),
      previewUrl: card.querySelector<HTMLImageElement>("img:not(.previewBg)")?.src
        ?? card.querySelector<HTMLImageElement>("img")?.src
        ?? "",
      canDelete: Boolean(card.querySelector(".icon-shanchu")),
    })).filter((item) => item.displayName && item.previewUrl));
  }

  private async loadPortraitCards(cards: Locator, maxRounds: number, stableThreshold: number, delayMs: number): Promise<void> {
    let stableRounds = 0;
    let highestCount = -1;
    for (let round = 0; round < maxRounds && stableRounds < stableThreshold; round += 1) {
      const count = await cards.count();
      if (count > 0) await cards.last().scrollIntoViewIfNeeded().catch(() => undefined);
      // The list normally appends a new card batch well before the old fixed delay.
      // Wait for the first new card and return immediately when it appears; only pay
      // the full delay while confirming that the list is actually stable.
      await cards.nth(count).waitFor({ state: "attached", timeout: delayMs }).catch(() => undefined);
      const nextCount = await cards.count();
      if (nextCount > highestCount) {
        highestCount = nextCount;
        stableRounds = 0;
      } else {
        stableRounds += 1;
      }
    }
  }

  private async findPlatformPortraitCard(cards: Locator, portrait: PlatformPortrait): Promise<Locator | null> {
    const entries = await cards.evaluateAll(readRenderedPortraitCards);
    const index = uniquePortraitCardIndex(entries, entry => platformPortraitCardMatches(portrait, entry));
    return index !== null ? cards.nth(index) : null;
  }

  private async openPortraitApiSession(page: Page, target: URL, modelName: string): Promise<PortraitApiSession> {
    const projectId = target.searchParams.get("projectId") ?? "";
    if (!matchesGenerationTarget(page.url(), target)) {
      await page.goto(target.toString(), { waitUntil: "domcontentloaded", timeout: 30_000 });
    }
    this.requireAuthenticatedPage(page);
    const composer = await this.waitForVisible(page, this.selectors.generation.composer, 20_000);
    if (!composer) throw new AppError("GENERATION_PAGE_NOT_READY", "心影内容生成页未完成加载");
    const modelToggle = await firstVisible(page, this.selectors.generation.modelToggle);
    const originalModel = (await modelToggle?.innerText().catch(() => ""))?.trim() ?? "";
    const modelCheckpoint = await this.configureModel(page, modelName);
    if (modelCheckpoint) throw new AppError("PORTRAIT_MODEL_UNAVAILABLE", modelCheckpoint.message);

    let dialog: Locator | null = null;
    try {
      const existingDialog = await firstVisible(page, this.selectors.generation.portraitDialog);
      if (existingDialog) {
        const cancel = existingDialog.getByText("取消", { exact: true }).filter({ visible: true }).last();
        if ((await cancel.count()) > 0) await clickDom(cancel).catch(() => undefined);
        await existingDialog.waitFor({ state: "hidden", timeout: 5_000 }).catch(() => undefined);
      }
      const entry = await this.findVisibleWithRecovery(page, this.selectors.generation.portraitEntry, "打开心影认证虚拟人像选择器", "click", ["button", "link"]);
      if (!entry) throw new AppError("PORTRAIT_PICKER_NOT_FOUND", "当前心影模型未显示“+V角色”入口");
      const listResponsePromise = page.waitForResponse((response) => {
        try {
          if (response.request().method() !== "POST" || new URL(response.url()).pathname !== "/api/portraits/list") return false;
          return String(recordValue(response.request().postDataJSON()).project_id ?? "") === projectId;
        } catch {
          return false;
        }
      }, { timeout: 20_000 }).catch(() => null);
      await clickDom(entry);
      dialog = await this.waitForVisible(page, this.selectors.generation.portraitDialog, 8_000);
      if (!dialog) throw new AppError("PORTRAIT_PICKER_NOT_FOUND", "心影认证角色库未打开");
      const listResponse = await listResponsePromise;
      if (!listResponse) throw new AppError("PORTRAIT_LIBRARY_API_UNAVAILABLE", "心影角色选择器没有返回列表数据，请刷新后重试");
      const listPayload = await listResponse.json().catch(() => null) as unknown;
      const listMutation = platformMutationResult(listPayload, listResponse.ok());
      if (!listMutation.ok) {
        throw new AppError("PORTRAIT_LIBRARY_API_REJECTED", listMutation.message || "心影角色列表读取失败");
      }

      const request = listResponse.request();
      const sourceHeaders = await request.allHeaders();
      const allowedHeaders = ["accept", "content-type", "authorization", "mb-token", "accept-language"];
      const headers: Record<string, string> = {};
      for (const name of allowedHeaders) {
        const value = sourceHeaders[name];
        if (value) headers[name] = value;
      }
      headers.accept ||= "application/json, text/plain, */*";
      headers["content-type"] ||= "application/json";
      headers.origin = sourceHeaders.origin || new URL(listResponse.url()).origin;
      headers.referer = sourceHeaders.referer || target.toString();
      if (!headers.authorization && !headers["mb-token"]) {
        throw new AppError("PORTRAIT_LIBRARY_AUTH_UNAVAILABLE", "心影角色库请求缺少登录凭证，请刷新原网页后重试");
      }

      let listTemplate: Record<string, unknown> = {};
      try {
        listTemplate = recordValue(request.postDataJSON());
      } catch {
        listTemplate = {};
      }
      const teamId = typeof listTemplate.team_id === "string" ? listTemplate.team_id : "";
      return {
        listUrl: listResponse.url(),
        deleteUrl: new URL("/api/portraits/delete", listResponse.url()).toString(),
        headers,
        listTemplate: { ...listTemplate, project_id: projectId },
        teamId,
        originalModel,
      };
    } catch (error) {
      if (originalModel && originalModel !== modelName && safeGenerationUrl(page.url())) {
        await this.configureModel(page, originalModel).catch(() => undefined);
      }
      throw error;
    } finally {
      if (dialog && (await dialog.isVisible().catch(() => false))) {
        const cancel = dialog.getByText("取消", { exact: true }).filter({ visible: true }).last();
        if ((await cancel.count()) > 0) await clickDom(cancel).catch(() => undefined);
      }
    }
  }

  private async queryPortraitManagementApi(
    page: Page,
    session: PortraitApiSession,
    keyword: string,
  ): Promise<PlatformPortraitApiRecord[]> {
    const response = await page.context().request.post(session.listUrl, {
      headers: session.headers,
      data: {
        ...session.listTemplate,
        keyword,
        page: 1,
        page_size: 100,
      },
      failOnStatusCode: false,
      timeout: 15_000,
    });
    const payload = await response.json().catch(() => null) as unknown;
    const mutation = platformMutationResult(payload, response.ok());
    if (!mutation.ok) {
      throw new AppError("PORTRAIT_LIBRARY_QUERY_REJECTED", mutation.message || `心影角色库查询“${keyword}”失败`);
    }
    return platformPortraitApiRecords(payload).filter((record) => Boolean(record.portraitId));
  }

  async deletePlatformPortraits(
    targetUrl: string,
    modelName: string,
    portraits: PlatformPortrait[],
    onProgress?: (progress: PlatformPortraitDeleteProgress) => void,
  ): Promise<PlatformPortraitDeleteResult> {
    const result: PlatformPortraitDeleteResult = {
      requestedIds: portraits.map((portrait) => portrait.id),
      deletedIds: [],
      alreadyAbsentIds: [],
    };
    const report = (
      status: PlatformPortraitDeleteProgress["status"],
      index: number,
      portrait: PlatformPortrait | null,
      message: string,
    ) => onProgress?.({
      status,
      requestedIds: result.requestedIds,
      deletedIds: [...result.deletedIds],
      currentId: portrait?.id ?? null,
      currentName: portrait?.displayName ?? null,
      current: index,
      total: portraits.length,
      message,
    });
    const page = await this.page();
    const originalUrl = page.url();
    const target = safeGenerationUrl(targetUrl);
    if (!target) throw new AppError("GENERATION_PAGE_REQUIRED", "请先选择一个已绑定的心影项目，再删除虚拟人像");
    const projectId = target.searchParams.get("projectId");
    if (!projectId) throw new AppError("GENERATION_PROJECT_REQUIRED", "当前心影项目缺少 projectId，无法管理角色库");
    let currentPortrait: PlatformPortrait | null = portraits[0] ?? null;
    let currentIndex = 0;
    let originalModel = "";
    try {
      const session = await this.openPortraitApiSession(page, target, modelName);
      originalModel = session.originalModel;
      const resolved: Array<{ portrait: PlatformPortrait; record: PlatformPortraitApiRecord; index: number }> = [];
      for (const [index, portrait] of portraits.entries()) {
        currentPortrait = portrait;
        currentIndex = index + 1;
        report("deleting", currentIndex, portrait, `正在核对 ${currentIndex} / ${portraits.length}：${portrait.displayName}`);
        const records = await this.queryPortraitManagementApi(page, session, portrait.displayName);
        const matched = matchSyncedPlatformPortraitApiRecord(portrait, records);
        if (matched.ambiguous) {
          throw new AppError(
            "PLATFORM_PORTRAIT_DELETE_AMBIGUOUS",
            portrait.officialPortraitId
              ? `无法按已同步的官方编号唯一确认“${portrait.displayName}”；为避免误删，本地记录已保留，请重新同步`
              : `心影角色库中有多个同名的“${portrait.displayName}”，且素材地址无法唯一对应；为避免误删，本地记录已保留`,
          );
        }
        if (!matched.record) {
          result.deletedIds.push(portrait.id);
          result.alreadyAbsentIds.push(portrait.id);
          report("deleted", currentIndex, portrait, `心影角色库已不存在“${portrait.displayName}”，已清理本地过期记录`);
          continue;
        }
        resolved.push({ portrait, record: matched.record, index: currentIndex });
      }

      if (resolved.length > 0) {
        currentPortrait = resolved[0].portrait;
        currentIndex = resolved[0].index;
        const deleteResponse = await page.context().request.post(session.deleteUrl, {
          headers: session.headers,
          data: {
            portrait_ids: resolved.map(({ record }) => record.portraitId),
            ...(session.teamId ? { team_id: session.teamId } : {}),
          },
          failOnStatusCode: false,
          timeout: 20_000,
        });
        const deletePayload = await deleteResponse.json().catch(() => null) as unknown;
        const deleteMutation = platformMutationResult(deletePayload, deleteResponse.ok());
        if (!deleteMutation.ok) {
          throw new AppError("PLATFORM_PORTRAIT_DELETE_REJECTED", deleteMutation.message || "心影拒绝批量删除虚拟人像");
        }

        // A successful mutation only means the server accepted the batch. Keep
        // every local row until the management API no longer returns its real
        // portrait_id, so the app and Heart cannot silently diverge again.
        const pending = new Map(resolved.map((entry) => [entry.portrait.id, entry]));
        const deadline = Date.now() + 20_000;
        while (pending.size > 0 && Date.now() < deadline) {
          for (const [id, entry] of [...pending.entries()]) {
            currentPortrait = entry.portrait;
            currentIndex = entry.index;
            const records = await this.queryPortraitManagementApi(page, session, entry.portrait.displayName);
            if (records.some((record) => record.portraitId === entry.record.portraitId)) continue;
            pending.delete(id);
            result.deletedIds.push(id);
            report("deleted", entry.index, entry.portrait, `已从心影角色库删除：${entry.portrait.displayName}`);
          }
          if (pending.size > 0) await page.waitForTimeout(650);
        }
        if (pending.size > 0) {
          const entry = pending.values().next().value as typeof resolved[number];
          currentPortrait = entry.portrait;
          currentIndex = entry.index;
          throw new AppError(
            "PLATFORM_PORTRAIT_DELETE_UNCONFIRMED",
            `心影角色库尚未确认删除“${entry.portrait.displayName}”；本地记录已保留，请稍后重试`,
          );
        }
      }
      return result;
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      if (currentPortrait) {
        result.failed = { id: currentPortrait.id, displayName: currentPortrait.displayName, message };
        report("failed", currentIndex, currentPortrait, `删除“${currentPortrait.displayName}”失败：${message}`);
        return result;
      }
      throw error;
    } finally {
      if (originalModel && originalModel !== modelName && safeGenerationUrl(page.url())) {
        await this.configureModel(page, originalModel).catch(() => undefined);
      }
      if (originalUrl !== page.url()) {
        let restore: URL | null = null;
        try {
          const parsed = new URL(originalUrl);
          if (hostMatches(parsed.hostname, "blueaivideo.com")) restore = parsed;
        } catch {
          restore = null;
        }
        if (restore) await page.goto(restore.toString(), { waitUntil: "domcontentloaded", timeout: 30_000 }).catch(() => undefined);
      }
    }
  }

  private async checkpoint(page: Page): Promise<HumanCheckpoint | null> {
    if (page.url().includes("/login")) return { reason: "login", message: "心影登录已失效，请重新飞书扫码" };
    for (const text of this.selectors.humanCheckpointTexts) {
      const candidates = page.getByText(text, { exact: false }).filter({ visible: true });
      let actionable = false;
      for (let index = 0; index < Math.min(await candidates.count(), 20); index += 1) {
        const candidate = candidates.nth(index);
        const outsideConversation = await candidate.evaluate((element) =>
          !element.closest(".ContentChatListItem, .ContentChatInput, .mention-editor"),
        ).catch(() => false);
        if (outsideConversation) {
          actionable = true;
          break;
        }
      }
      if (actionable) {
        const reason: HumanCheckpoint["reason"] = text.includes("支付") || text.includes("余额")
          ? "payment"
          : text.includes("实名")
            ? "identity"
            : text.includes("验证") || text.includes("验证码")
              ? "captcha"
              : text.includes("登录") || text.includes("扫码")
                ? "login"
                : "approval";
        return { reason, message: `心影页面需要人工处理：${text}` };
      }
    }
    return null;
  }

  private async ensureGenerationPage(job: Job): Promise<Page | AdapterOutcome> {
    const page = await this.page();
    const executionScope = requestedWebGenerationScope(job);
    const targetValue = stringParameter(job, "platformUrl");
    if (targetValue) {
      const target = safeGenerationUrl(targetValue);
      if (!target || !target.searchParams.get("projectId")) {
        return {
          status: "needs-human",
          checkpoint: { reason: "page-changed", message: "项目绑定的心影生成链接无效，请重新选择该项目" },
        };
      }
      const entry = webGenerationUrl(target.toString());
      if (job.parameters.webCompatibilitySession !== undefined) entry.searchParams.set("sessionId", executionScope.sessionId);
      const recordedRef = decodeChatTaskRef(job.platformTaskId) ?? decodePendingTaskRef(job.platformTaskId);
      const recordedSessionId = recordedRef?.sessionId && recordedRef.sessionId !== "uninitialized" ? recordedRef.sessionId : "";
      if (!entry.searchParams.get("sessionId") && recordedSessionId) entry.searchParams.set("sessionId", recordedSessionId);
      const current = safeGenerationUrl(page.url());
      const sameProject = current?.searchParams.get("projectId") === entry.searchParams.get("projectId");
      const sameSession = (current?.searchParams.get("sessionId") ?? "") === (entry.searchParams.get("sessionId") ?? "");
      const generationTab = current?.pathname === "/agentlab" && current.searchParams.get("tab") === "generation" && !current.searchParams.get("view") && !current.searchParams.get("homeView");
      if (!sameProject || !sameSession || !generationTab) {
        await page.goto(entry.toString(), { waitUntil: "domcontentloaded", timeout: 30_000 });
      }
    }
    const checkpoint = await this.checkpoint(page);
    if (checkpoint) {
      return checkpoint.reason === "login"
        ? { status: "needs-login", message: checkpoint.message }
        : { status: "needs-human", checkpoint };
    }
    if (!safeGenerationUrl(page.url())) {
      return {
        status: "needs-human",
        checkpoint: { reason: "page-changed", message: "请为项目绑定心影 avpAgent 会话链接，或在原网页模式中打开内容生成会话" },
      };
    }
    const checkAccess = createWebSessionAccessGuard(job, page);
    await checkAccess();
    const composer = await this.waitForVisible(page, this.selectors.generation.composer, 20_000, checkAccess);
    await checkAccess();
    if (!composer) {
      const delayedCheckpoint = await this.checkpoint(page);
      if (delayedCheckpoint) {
        return delayedCheckpoint.reason === "login"
          ? { status: "needs-login", message: delayedCheckpoint.message }
          : { status: "needs-human", checkpoint: delayedCheckpoint };
      }
      return {
        status: "needs-human",
        checkpoint: { reason: "page-changed", message: "心影生成页在 20 秒内未完成加载，请在原网页模式检查页面或刷新后恢复任务" },
      };
    }
    return page;
  }

  private async uploadedMaterialTiles(page: Page): Promise<Locator | null> {
    const list = await firstVisible(page, this.selectors.generation.materialList);
    if (!list) return null;
    const cards = list.locator(":scope > .ContentChatUploadItem");
    // New conversations briefly mount upload controls, skeletons and helper
    // nodes here. They are not selected media. Delete controls can also be
    // mounted only on hover, so their presence must not be the sole identity.
    return list.locator(":scope > [data-material-key]")
      .or(cards.filter({ has: page.locator(".content-preview, .content-delete, .upload-progress") }))
      .or(cards.filter({ hasText: /^(?:图|视频|音频)\s*\d+(?:\s*\/\s*\d+)?(?:\s|$)/ }))
      .filter({ visible: true });
  }

  private async uploadedMaterialCount(page: Page): Promise<number> {
    return (await this.uploadedMaterialTiles(page))?.count() ?? 0;
  }

  private async uploadedMaterialSnapshots(page: Page): Promise<UploadedMaterialSnapshot[]> {
    const list = await firstVisible(page, this.selectors.generation.materialList);
    if (!list) return [];
    const materials = await list.locator(":scope > *").evaluateAll((elements) => elements.map((element) => {
      const rawLabel = (element.textContent ?? "").trim();
      const previewParts = [element.getAttribute("style") ?? ""];
      for (const child of Array.from(element.querySelectorAll("[style], [src], [poster]"))) {
        previewParts.push(child.getAttribute("style") ?? "", child.getAttribute("src") ?? "", child.getAttribute("poster") ?? "");
      }
      return { rawLabel, previewText: previewParts.filter(Boolean).join("\n") };
    }));
    return materials.flatMap((material) => {
      const label = canonicalPlatformMaterialLabel(material.rawLabel);
      return label ? [{ label, previewText: material.previewText }] : [];
    });
  }

  private async clearUploadedMaterials(page: Page): Promise<void> {
    const deadline = Date.now() + 15_000;
    for (let guard = 0; guard < 60 && Date.now() < deadline; guard += 1) {
      const materials = await this.uploadedMaterialTiles(page);
      const before = materials ? await materials.count() : 0;
      if (!before) return;
      const material = materials!.last();
      const remove = material.locator(".content-delete").first();
      if (!(await remove.count())) await material.hover({ timeout: 1_500 }).catch(() => undefined);
      await remove.waitFor({ state: "attached", timeout: Math.min(2_000, Math.max(1, deadline - Date.now())) }).catch(() => undefined);
      if (!(await remove.count())) break;
      await remove.evaluate((element) => (element as HTMLElement).click());
      // Wait for this removal to be acknowledged by Vue. Repeatedly clicking
      // the same stale card during a transition can race session hydration.
      const removedBy = Math.min(deadline, Date.now() + 3_000);
      while ((await this.uploadedMaterialCount(page)) >= before && Date.now() < removedBy) await page.waitForTimeout(50);
      if ((await this.uploadedMaterialCount(page)) >= before) break;
    }
    if ((await this.uploadedMaterialCount(page)) !== 0) throw new AppError("DRAFT_CLEAR_FAILED", "APP 未能清空心影素材草稿");
  }

  private async reuseGenerationDraft(
    page: Page,
    job: Job,
    sourcePlatformTaskId: string,
    expectedMaterialCount: number,
    firstLastMode: boolean,
  ): Promise<{ promptForPlatform: string } | HumanCheckpoint> {
    const sourceRef = decodeChatTaskRef(sourcePlatformTaskId);
    const target = safeGenerationUrl(stringParameter(job, "platformUrl"));
    if (!sourceRef || !target || sourceRef.projectId !== target.searchParams.get("projectId")) {
      return { reason: "page-changed", message: "批次上一条任务缺少可复用的心影会话定位，已安全停止后续提交" };
    }

    const current = safeGenerationUrl(page.url());
    if (sourceRef.sessionId !== "uninitialized" && current?.searchParams.get("sessionId") !== sourceRef.sessionId) {
      target.searchParams.set("sessionId", sourceRef.sessionId);
      await page.goto(target.toString(), { waitUntil: "domcontentloaded", timeout: 30_000 });
      const composer = await this.waitForVisible(page, this.selectors.generation.composer, 20_000);
      if (!composer) return { reason: "page-changed", message: "上一条心影会话未能加载，无法使用“重新编辑”复用提交" };
    }

    await this.clearUploadedMaterials(page).catch(() => undefined);
    const prompt = await this.findVisibleWithRecovery(page, this.selectors.generation.prompt, "定位用于填写视频生成提示词的编辑框", "observe", ["textbox"]);
    if (!prompt) return { reason: "page-changed", message: "找不到心影提示词输入框，无法复用上一条生成" };
    await prompt.fill("");

    const sourcePrompt = stringParameter(job, "reuseSourcePrompt") || job.promptSnapshot;
    const unknownMaterials = job.parameters.reuseUnknownMaterials === true;
    const sourceMaterialLabelCount = new Set(promptMaterialLabels(sourcePrompt)).size;
    let source: Awaited<ReturnType<PlaywrightXinyingAdapter["userForTask"]>> = null;
    const sourceDeadline = Date.now() + 12_000;
    while (Date.now() < sourceDeadline && !source) {
      source = await this.userForTask(page, sourceRef, sourcePrompt);
      if (!source) await page.waitForTimeout(250);
    }
    if (!source) return { reason: "page-changed", message: "找不到待复用的心影消息，无法使用“重新编辑”继续提交" };

    const edit = source.user.locator("a.edit-btn").filter({ visible: true }).first();
    if ((await edit.count()) === 0) {
      return { reason: "page-changed", message: "心影没有显示“重新编辑”入口，已停止后续批次以避免重复上传或错单" };
    }
    await clickDom(edit);

    let promptForPlatform = "";
    const hydrateDeadline = Date.now() + 15_000;
    while (Date.now() < hydrateDeadline) {
      promptForPlatform = (await prompt.innerText().catch(() => "")).trim();
      const materialCount = await this.uploadedMaterialCount(page);
      const promptReady = normalizeReusablePrompt(promptForPlatform) === normalizeReusablePrompt(sourcePrompt);
      const materialsReady = firstLastMode || (unknownMaterials ? materialCount >= sourceMaterialLabelCount : materialCount === expectedMaterialCount);
      if (promptReady && materialsReady) break;
      await page.waitForTimeout(250);
    }
    if (normalizeReusablePrompt(promptForPlatform) !== normalizeReusablePrompt(sourcePrompt)) {
      await this.clearUploadedMaterials(page).catch(() => undefined);
      await prompt.fill("").catch(() => undefined);
      return { reason: "page-changed", message: "心影“重新编辑”还原的提示词与本批次快照不一致，已安全停止" };
    }

    if (!firstLastMode) {
      if (unknownMaterials) {
        let previousCount = -1;
        let stableChecks = 0;
        const settleDeadline = Date.now() + 5_000;
        while (Date.now() < settleDeadline && stableChecks < 3) {
          const currentCount = await this.uploadedMaterialCount(page);
          stableChecks = currentCount === previousCount ? stableChecks + 1 : 0;
          previousCount = currentCount;
          await page.waitForTimeout(250);
        }
      }
      const materials = await this.uploadedMaterialSnapshots(page);
      if (!unknownMaterials && (materials.length !== expectedMaterialCount || new Set(materials.map((material) => material.label)).size !== expectedMaterialCount)) {
        await this.clearUploadedMaterials(page).catch(() => undefined);
        await prompt.fill("").catch(() => undefined);
        return { reason: "page-changed", message: `心影“重新编辑”只还原了 ${materials.length}/${expectedMaterialCount} 项素材，已安全停止` };
      }
      const actualLabels = new Set(materials.map((material) => `@${material.label}`));
      const invalidLabels = [...new Set(promptMaterialLabels(job.promptSnapshot).filter((label) => !actualLabels.has(label)))];
      if (invalidLabels.length) {
        await this.clearUploadedMaterials(page).catch(() => undefined);
        await prompt.fill("").catch(() => undefined);
        return { reason: "page-changed", message: `心影“重新编辑”后的提示词引用了未还原素材：${invalidLabels.join("、")}` };
      }
    }
    return { promptForPlatform: job.promptSnapshot };
  }

  private async referenceUploadInput(page: Page, mimeType: string, frame?: "首帧" | "尾帧"): Promise<Locator> {
    return referenceUploadInput(page, this.selectors.generation, mediaKindFromMime(mimeType), frame);
  }

  private mediaKindFromPlatformLabel(label: string): "image" | "video" | "audio" {
    if (label.startsWith("视频")) return "video";
    if (label.startsWith("音频")) return "audio";
    return "image";
  }

  private async waitForMaterialCount(page: Page, expected: number, job?: Job): Promise<boolean> {
    await waitForMaterialUpload(async () => {
      const list = await firstVisible(page, this.selectors.generation.materialList);
      const pending = list ? await list.locator(".upload-progress, .is-uploading, [aria-busy='true']").filter({ visible: true }).count() > 0 : false;
      const error = page.locator(".el-message--error, .el-notification--error, .ContentChatInput .upload-error, .ContentChatInput .error-message, [role='alert']")
        .filter({ visible: true, hasText: /上传失败|素材解析失败|文件不支持|格式不支持|文件过大|文件太大|审核未通过|审核失败|超出.*限制/ }).first();
      return { count: await this.uploadedMaterialCount(page), pending, failure: await error.count() ? (await error.innerText()).trim().slice(0, 240) : undefined };
    }, expected, { onProgress: (count, pending) => {
      if (job) this.reportGenerationProgress?.(job.id, "preparing", `心影参考素材 ${Math.min(count, expected)}/${expected}：${pending ? "正在上传/解析" : count >= expected ? "已进入生成槽位" : "正在等待进入生成槽位"}`, Math.min(count, expected), expected);
    } });
    return true;
  }

  private async configureModel(page: Page, modelName: string): Promise<HumanCheckpoint | null> {
    if (!modelName) return null;
    const toggle = await this.findVisibleWithRecovery(page, this.selectors.generation.modelToggle, "打开视频生成模型选择器", "click", ["button", "combobox"]);
    if (!toggle) return { reason: "page-changed", message: "找不到心影模型选择入口" };
    // A domestic name is a prefix of the overseas name: substring matching
    // would silently keep the overseas model when switching back to domestic.
    if ((await toggle.innerText().catch(() => "")).trim() === modelName) return null;
    await clickDom(toggle);
    const dialog = await this.waitForVisible(page, this.selectors.generation.modelDialog, 5_000);
    if (!dialog) return { reason: "page-changed", message: "心影模型选择面板未打开" };
    const option = dialog.getByText(modelName, { exact: true }).filter({ visible: true }).first();
    if ((await option.count()) === 0) {
      return { reason: "page-changed", message: `当前心影账号未显示模型：${modelName}` };
    }
    await clickDom(option);
    await dialog.waitFor({ state: "hidden", timeout: 10_000 }).catch(() => undefined);
    const exactModel = new RegExp(`^\\s*${modelName.replace(/[.*+?^${}()|[\]\\]/g, "\\$&")}\\s*$`);
    await toggle.filter({ hasText: exactModel }).waitFor({ state: "visible", timeout: 3_000 }).catch(() => undefined);
    if ((await toggle.innerText()).trim() !== modelName) {
      return { reason: "page-changed", message: `心影未确认切换到模型：${modelName}` };
    }
    return null;
  }

  private async configureParameters(page: Page, job: Job): Promise<HumanCheckpoint | null> {
    const options = generationOptions({ ...job.parameters, modelName: stringParameter(job, "modelName") });
    const draftToggle = page.locator(".ContentChatOptionItem._toggle").filter({ hasText: "样片模式", visible: true }).first();
    if ((await draftToggle.count()) > 0) {
      if (((await draftToggle.getAttribute("class")) ?? "").includes("isActive") !== options.draftMode) await clickDom(draftToggle);
      if (((await draftToggle.getAttribute("class")) ?? "").includes("isActive") !== options.draftMode) {
        return { reason: "page-changed", message: "心影未确认样片模式设置" };
      }
    } else if (options.draftMode) return { reason: "page-changed", message: "当前模型未提供样片模式，已停止提交" };
    const toggle = await this.findVisibleWithRecovery(page, this.selectors.generation.parameterToggle, "打开视频比例、分辨率和时长参数设置", "click", ["button", "combobox"]);
    if (!toggle) return { reason: "page-changed", message: "找不到心影比例、分辨率和时长设置入口" };
    const openPopover = async (): Promise<Locator | null> => {
      const alreadyOpen = await firstVisible(page, this.selectors.generation.parameterPopover);
      if (alreadyOpen) return alreadyOpen;
      const liveToggle = await firstVisible(page, this.selectors.generation.parameterToggle);
      if (!liveToggle) return null;
      await clickDom(liveToggle);
      await page.waitForTimeout(150);
      return firstVisible(page, this.selectors.generation.parameterPopover);
    };

    const aspectRatio = explicitParameterValue(job, "aspectRatio");
    const resolution = options.draftMode ? "480p" : explicitParameterValue(job, "resolution");
    if (aspectRatio) {
      const currentSummary = await toggle.innerText().catch(() => "");
      if (!aspectMatchesSummary(currentSummary, aspectRatio)) {
        const popover = await openPopover();
        if (!popover) return { reason: "page-changed", message: "心影参数面板未打开" };
        // When selecting "自适应" aspect ratio, avoid matching the duration header's "自适应" switch label.
        const candidates = popover.getByText(aspectRatio, { exact: true }).filter({ visible: true });
        let option = candidates.first();
        if (aspectRatio === "自适应") {
          const count = await candidates.count();
          for (let i = 0; i < count; i += 1) {
            const candidate = candidates.nth(i);
            const hasAdjacentSwitch = (await candidate.locator("xpath=..").locator("[role='switch']").count()) > 0;
            if (!hasAdjacentSwitch) { option = candidate; break; }
          }
        }
        if ((await option.count()) === 0) return { reason: "page-changed", message: `当前模型不支持参数：${aspectRatio}` };
        await clickDom(option);
        await page.waitForTimeout(150);
        if (!aspectMatchesSummary(await toggle.innerText().catch(() => ""), aspectRatio)) {
          return { reason: "page-changed", message: `心影未确认参数：${aspectRatio}` };
        }
      }
    }
    if (resolution) {
      if (!(await toggle.innerText().catch(() => "")).includes(resolution)) {
        const popover = await openPopover();
        if (!popover) return { reason: "page-changed", message: "心影参数面板未打开" };
        const option = popover.getByText(resolution, { exact: true }).filter({ visible: true }).first();
        if ((await option.count()) === 0) return { reason: "page-changed", message: `当前模型不支持参数：${resolution}` };
        await clickDom(option);
        await page.waitForTimeout(150);
        if (!(await toggle.innerText().catch(() => "")).includes(resolution)) {
          return { reason: "page-changed", message: `心影未确认参数：${resolution}` };
        }
      }
    }

    const duration = Number(job.parameters.duration);
    if (Number.isInteger(duration) && (duration === 0 || !durationMatchesSummary(await toggle.innerText().catch(() => ""), duration))) {
      const popover = await openPopover();
      if (!popover) return { reason: "page-changed", message: "心影参数面板未打开" };
      // The parameter popover now also contains smart balance. Only the
      // duration header's adaptive switch may be changed when setting seconds.
      // Element Plus can put role/aria-checked on the switch wrapper rather
      // than its hidden input. Locate only the adaptive-duration switch, never
      // the separate smart-balance switch in this same popover.
      let adaptive = popover.getByRole("switch", { name: /^自适应(?:时长)?$/ }).first();
      if (!(await adaptive.count())) {
        const labels = popover.getByText("自适应", { exact: true });
        const labelCount = await labels.count();
        for (let i = 0; i < labelCount; i += 1) {
          const sw = labels.nth(i).locator("xpath=..").locator("[role='switch']").first();
          if ((await sw.count()) > 0) { adaptive = sw; break; }
        }
      }
      const hasAdaptiveSwitch = (await adaptive.count()) > 0;
      const isAdaptive = async () => hasAdaptiveSwitch && (await adaptive.getAttribute("aria-checked")) === "true";
      const wantsAdaptive = duration === 0;
      if (hasAdaptiveSwitch && (await isAdaptive()) !== wantsAdaptive) {
        await adaptive.evaluate(control => {
          const clickable = control.closest(".el-switch") ?? control;
          if (clickable.getAttribute("aria-disabled") !== "true") (clickable as HTMLElement).click();
        });
      }
      if (wantsAdaptive) {
        const deadline = Date.now() + 3_000;
        while (hasAdaptiveSwitch && !(await isAdaptive()) && Date.now() < deadline) await page.waitForTimeout(100);
        if (!(await isAdaptive())) return { reason: "page-changed", message: "当前模型未确认开启自适应时长，本次未生成" };
      } else {
        const durationInput = popover.locator("input[role='spinbutton'], .duration-input input").first();
        if ((await durationInput.count()) === 0) return { reason: "page-changed", message: "找不到心影时长输入框" };
        const editable = async () => (await durationInput.getAttribute("aria-disabled")) !== "true"
          && await durationInput.isEditable()
          && !(await isAdaptive());
        const editableDeadline = Date.now() + 3_000;
        while (!(await editable()) && Date.now() < editableDeadline) await page.waitForTimeout(100);
        if (!(await editable())) {
          return { reason: "unknown", message: "心影未确认关闭自适应时长，或当前时长不可编辑；本次未点击生成，请检查原网页时长设置后恢复原任务" };
        }
        await durationInput.evaluate((input, nextDuration) => {
          const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value")?.set;
          setter?.call(input, String(nextDuration));
          input.dispatchEvent(new Event("input", { bubbles: true }));
          input.dispatchEvent(new Event("change", { bubbles: true }));
          input.dispatchEvent(new FocusEvent("blur", { bubbles: true }));
        }, duration);
        const confirmed = async () => Number(await durationInput.inputValue()) === duration && durationMatchesSummary(await toggle.innerText(), duration);
        const confirmationDeadline = Date.now() + 3_000;
        while (!(await confirmed()) && Date.now() < confirmationDeadline) await page.waitForTimeout(100);
        if (!(await confirmed())) {
          return { reason: "unknown", message: `心影未接受时长参数：${duration} 秒；本次未点击生成，请检查原网页参数后恢复原任务` };
        }
      }
    }

    const balancePopover = await openPopover();
    if (balancePopover) {
      const balanceCheckpoint = await this.configureSwitch(balancePopover, "智能均衡模式", options.smartBalance);
      if (balanceCheckpoint) return balanceCheckpoint;
    } else if (options.smartBalance) return { reason: "page-changed", message: "无法打开智能均衡模式设置" };
    const openAfterConfiguration = await firstVisible(page, this.selectors.generation.parameterPopover);
    if (openAfterConfiguration) await clickDom(toggle).catch(() => undefined);
    const audioToggle = await firstVisible(page, this.selectors.generation.audioToggle);
    const requested = Boolean(job.parameters.audioEnabled);
    if (!audioToggle && requested) {
      return { reason: "page-changed", message: "当前心影模型未显示声音开关，无法确认“生成声音”参数" };
    }
    if (audioToggle) {
      const enabled = audioToggle ? (await audioToggle.getAttribute("class"))?.includes("isActive") === true : false;
      if (enabled !== requested) {
        await clickDom(audioToggle);
        await page.waitForTimeout(100);
      }
      const confirmed = ((await audioToggle.getAttribute("class")) ?? "").includes("isActive");
      if (confirmed !== requested) {
        return { reason: "page-changed", message: `心影未确认声音参数：${requested ? "有声" : "无声"}` };
      }
    }

    const modelName = stringParameter(job, "modelName");
    const isSeedance2 = /^Seedance 2\.(?:0|5)\s/.test(modelName);
    const needsImageAudit = options.autoPortraitAudit && (job.references.some((item) => mediaKindFromMime(item.mimeType) === "image") || job.parameters.reuseUnknownMaterials === true);
    if (isSeedance2 || needsImageAudit || options.promptOptimizer || Object.keys(options.inspiration).length) {
      const advancedToggle = await firstVisible(page, this.selectors.generation.advancedToggle);
      if (!advancedToggle) return { reason: "page-changed", message: "当前心影模型未显示“高级配置”入口" };
      const openAdvanced = async (): Promise<Locator | null> => {
        const existing = await firstVisible(page, this.selectors.generation.advancedPopover);
        if (existing) return existing;
        await clickDom(advancedToggle);
        return this.waitForVisible(page, this.selectors.generation.advancedPopover, 5_000);
      };
      const advanced = await openAdvanced();
      if (!advanced) return { reason: "page-changed", message: "心影高级配置面板未打开" };

      for (const [label, enabled, required] of [
        ["自动图片人像审核", options.autoPortraitAudit, needsImageAudit],
        ["提示词优化", options.promptOptimizer, options.promptOptimizer],
      ] as const) {
        const switchCheckpoint = await this.configureSwitch(advanced, label, enabled, required);
        if (switchCheckpoint) return switchCheckpoint;
      }
      const inspirationCheckpoint = await this.configureInspiration(advanced, options.inspiration);
      if (inspirationCheckpoint) return inspirationCheckpoint;

      const isSeedance25 = modelName.includes("Seedance 2.5");
      const requestedNetwork = isSeedance2 && job.parameters.networkEnabled !== false;
      const networkCheckpoint = await this.configureSwitch(advanced, "联网搜索", requestedNetwork, isSeedance2);
      if (networkCheckpoint) return networkCheckpoint;

      const requestedFormat = options.draftMode ? "mp4" : stringParameter(job, "videoFormat").toLowerCase() || "mp4";
      const formatChip = advanced.locator(".format-chip").filter({ hasText: new RegExp(`^${requestedFormat}$`, "i") }).first();
      if ((await formatChip.count()) === 0) {
        if (isSeedance25 || requestedFormat !== "mp4") return { reason: "page-changed", message: `心影未提供视频格式：${requestedFormat.toUpperCase()}` };
      } else {
        if (!((await formatChip.getAttribute("class")) ?? "").includes("isActive")) {
          await clickDom(formatChip);
          await page.waitForTimeout(150);
        }
        if (!((await formatChip.getAttribute("class")) ?? "").includes("isActive")) {
          return { reason: "page-changed", message: `心影未确认视频格式：${requestedFormat.toUpperCase()}` };
        }
      }
      if (await advanced.isVisible().catch(() => false)) await clickDom(advancedToggle).catch(() => undefined);
    }
    return null;
  }

  private async configureSwitch(root: Locator, label: string, requested: boolean, required = requested): Promise<HumanCheckpoint | null> {
    const row = root.locator(".config-row, .adv-row, .inline-toggle-control").filter({ hasText: label, visible: true }).first();
    const control = row.locator("input[role='switch'], [role='switch']").first();
    if ((await control.count()) === 0) return required ? { reason: "page-changed", message: `当前心影模型未提供“${label}”，已停止提交` } : null;
    const checked = async () => (await control.getAttribute("aria-checked")) === "true";
    if ((await checked()) !== requested) {
      const clickable = row.locator(".el-switch").first();
      await clickDom((await clickable.count()) ? clickable : control);
    }
    if ((await checked()) !== requested) return { reason: "page-changed", message: `心影未确认${label}：${requested ? "开启" : "关闭"}` };
    return null;
  }

  private async configureInspiration(advanced: Locator, requested: Record<string, string>): Promise<HumanCheckpoint | null> {
    const row = advanced.locator(".config-row").filter({ hasText: "灵感镜头", visible: true }).first();
    if (!(await row.count())) return Object.keys(requested).length ? { reason: "page-changed", message: "当前模型不支持灵感镜头" } : null;
    await clickDom(row);
    const panel = advanced.locator(".InspirationPanel").first();
    await panel.waitFor({ state: "visible", timeout: 5_000 }).catch(() => undefined);
    if (!(await panel.isVisible())) return { reason: "page-changed", message: "灵感镜头选项未打开" };
    const clear = panel.locator(".clear-btn");
    if (await clear.count()) await clickDom(clear);
    for (const [category, name] of Object.entries(requested)) {
      const tab = panel.getByText(category, { exact: true }).first();
      if (!(await tab.count())) return { reason: "page-changed", message: `官网灵感镜头分类已变化：${category}` };
      await clickDom(tab);
      const option = panel.locator(".option-item").filter({ has: advanced.page().getByText(name, { exact: true }) }).first();
      if (!(await option.count())) return { reason: "page-changed", message: `官网没有灵感镜头选项：${category} / ${name}` };
      await clickDom(option);
      if (!((await option.getAttribute("class")) ?? "").includes("isActive")) return { reason: "page-changed", message: `官网未确认灵感镜头：${name}` };
    }
    await clickDom(row);
    return null;
  }

  private async selectPlatformPortraits(page: Page, portraits: PlatformPortrait[], expectedMaterialCount = portraits.length): Promise<HumanCheckpoint | null> {
    if (!portraits.length) return null;
    const entry = await this.findVisibleWithRecovery(page, this.selectors.generation.portraitEntry, "打开心影认证虚拟人像选择器", "click", ["button", "link"]);
    if (!entry) return { reason: "page-changed", message: "当前心影模型未显示“+V角色”入口" };
    await clickDom(entry);
    const dialog = await this.waitForVisible(page, this.selectors.generation.portraitDialog, 8_000);
    if (!dialog) return { reason: "page-changed", message: "心影认证角色库未打开" };
    await dialog.waitFor({ state: "visible", timeout: 8_000 }).catch(() => undefined);

    // Automated generation overwhelmingly uses uploaded/authorized portraits.
    // Start with Heart's much smaller upload subset; only expand to the full
    // shared library if a requested card is not there.
    let portraitFilter: "全部" | "上传人像" = "上传人像";
    try {
      await this.setPortraitSourceFilter(page, dialog, portraitFilter);
    } catch {
      portraitFilter = "全部";
      await this.setPortraitSourceFilter(page, dialog, portraitFilter).catch(() => undefined);
    }

    const expectedOfficialIds: string[] = [];
    for (const portrait of portraits) {
      let collection = await waitForCollectionWithin(dialog, this.selectors.generation.portraitCards, 20_000);
      if (!collection) return { reason: "page-changed", message: "心影认证角色库没有可选择的人像卡片" };
      // An old cache without a real official ID must not choose the first
      // identical-looking card before the remaining collection is rendered.
      if (!portrait.officialPortraitId) await this.loadPortraitCards(collection, 80, 4, 300);
      let matched = await this.findPlatformPortraitCard(collection, portrait);
      if (!matched) {
        // Heart lazy-loads the role library and may rewrite CDN query strings after
        // approval. Match by the stable platform asset id and load deeper only on a
        // cache miss, keeping the normal path fast.
        await this.loadPortraitCards(collection, 80, 4, 300);
        matched = await this.findPlatformPortraitCard(collection, portrait);
      }
      if (!matched && portraitFilter !== "全部") {
        // Official/shared characters may not be part of the upload subset.
        portraitFilter = "全部";
        await this.setPortraitSourceFilter(page, dialog, portraitFilter).catch(() => undefined);
        collection = await waitForCollectionWithin(dialog, this.selectors.generation.portraitCards, 8_000);
        if (collection) {
          await this.loadPortraitCards(collection, 80, 4, 300);
          matched = await this.findPlatformPortraitCard(collection, portrait);
        }
      }
      if (!matched) {
        const cancel = dialog.getByText("取消", { exact: true }).filter({ visible: true }).first();
        if ((await cancel.count()) > 0) await clickDom(cancel).catch(() => undefined);
        return { reason: "approval", message: `心影认证角色库中找不到已选虚拟人像：${portrait.displayName}，请重新同步` };
      }
      await matched.scrollIntoViewIfNeeded().catch(() => undefined);
      const [identity] = await matched.evaluateAll(readRenderedPortraitCards);
      if (!identity || identity.identityStatus !== "confirmed" || !identity.officialPortraitId
        || portrait.officialPortraitId && identity.officialPortraitId !== portrait.officialPortraitId
        || expectedOfficialIds.includes(identity.officialPortraitId)) {
        const cancel = dialog.getByText("取消", { exact: true }).filter({ visible: true }).first();
        if ((await cancel.count()) > 0) await clickDom(cancel).catch(() => undefined);
        return { reason: "page-changed", message: `心影虚拟人像身份不唯一或已变化：${portrait.displayName}，已停止选择，请重新同步` };
      }
      expectedOfficialIds.push(identity.officialPortraitId);
      const checkbox = await firstVisibleWithin(matched, this.selectors.generation.portraitCheckbox);
      if (!checkbox) return { reason: "page-changed", message: `虚拟人像不可选择：${portrait.displayName}` };
      const selectionMarker = checkbox.locator(".check-inner, .checkbox-input.is-checked, .check-icon").filter({ visible: true });
      const alreadySelected = (await selectionMarker.count()) > 0;
      if (!alreadySelected) {
        const modernIndicator = checkbox.locator(".checkbox-input").filter({ visible: true }).first();
        await ((await modernIndicator.count()) > 0 ? modernIndicator : checkbox).click({ force: true });
        const selectionDeadline = Date.now() + 3_000;
        while (Date.now() < selectionDeadline && (await selectionMarker.count()) === 0) {
          await page.waitForTimeout(100);
        }
        if ((await selectionMarker.count()) === 0) {
          return { reason: "page-changed", message: `心影没有勾选虚拟人像：${portrait.displayName}` };
        }
      }
    }

    let selectedCount: number | null = null;
    const selectedCountDeadline = Date.now() + 5_000;
    while (Date.now() < selectedCountDeadline) {
      const selectedText = dialog.getByText(/已选\s*\d+\s*(?:项|个)/).filter({ visible: true }).first();
      selectedCount = (await selectedText.count()) > 0
        ? parseSelectedPortraitCount(await selectedText.innerText().catch(() => ""))
        : null;
      if (selectedCount === portraits.length) break;
      await page.waitForTimeout(150);
    }
    if (selectedCount !== portraits.length) {
      const cancel = dialog.getByText("取消", { exact: true }).filter({ visible: true }).first();
      if ((await cancel.count()) > 0) await clickDom(cancel).catch(() => undefined);
      return {
        reason: "page-changed",
        message: `心影角色库显示已选 ${selectedCount ?? "未知"} 项，但 APP 需要 ${portraits.length} 项；已停止提交，请重新同步后再试`,
      };
    }
    // Count alone cannot distinguish an identical-cover role, a stale
    // selection, or a card replaced while clicking. Recheck the actual
    // selected official IDs immediately before confirming this picker.
    const selectedCards = dialog.locator(".faceCard").filter({
      has: page.locator(".check-inner, .checkbox-input.is-checked, .check-icon").filter({ visible: true }),
    });
    const selectedIdentities = await selectedCards.evaluateAll(readRenderedPortraitCards);
    if (selectedIdentities.length !== expectedOfficialIds.length
      || selectedIdentities.some(card => card.identityStatus !== "confirmed" || !card.officialPortraitId || !expectedOfficialIds.includes(card.officialPortraitId))
      || new Set(selectedIdentities.map(card => card.officialPortraitId)).size !== expectedOfficialIds.length) {
      const cancel = dialog.getByText("取消", { exact: true }).filter({ visible: true }).first();
      if ((await cancel.count()) > 0) await clickDom(cancel).catch(() => undefined);
      return { reason: "page-changed", message: "心影已选虚拟人像的官方编号与方案不一致，已停止确认，请重新同步" };
    }
    const confirm = dialog.getByText("确定", { exact: true }).filter({ visible: true }).first();
    if ((await confirm.count()) === 0 || !(await confirm.isEnabled())) return { reason: "page-changed", message: "心影虚拟人像确认按钮不可用" };
    await clickDom(confirm);
    await dialog.waitFor({ state: "hidden", timeout: 10_000 }).catch(() => undefined);
    if (!(await this.waitForMaterialCount(page, expectedMaterialCount))) {
      return { reason: "approval", message: "所选虚拟人像未能进入心影生成素材槽位" };
    }
    return null;
  }

  /** Explicit, no-cost editor check. Inspect only the already-open selected
   * conversation; never navigate, fill, upload, alter review or submit. */
  async inspectWebComposer(project: Pick<Project, "platformUrl">): Promise<WebComposerInspection> {
    webGenerationUrl(project.platformUrl);
    const target = { parameters: { platformUrl: project.platformUrl } };
    const expected = requestedWebGenerationScope(target);
    if (!expected.sessionId) throw new AppError("GENERATION_TARGET_MISMATCH", "请先选择已有心影会话；此检查不会新建会话");
    const page = await this.page();
    const checkAccess = createWebSessionAccessGuard(target, page);
    try { await checkAccess(); assertWebGenerationScope(target, page.url()); }
    catch (error) {
      if (!(error instanceof AppError) || error.code !== "GENERATION_TARGET_MISMATCH") throw error;
      const metadata = await inspectWebSessionMetadata(expected, () => page.url(), query => this.authenticatedGet(page, query));
      throw metadata ? new AppError(error.code, `${error.message}。${webSessionInspectionMessage(metadata)}`) : error;
    }
    return withSelectedConversationComposer(target, page, async presentation => {
      const prompt = await firstVisible(page, this.selectors.generation.prompt);
      if (!prompt) throw new AppError("GENERATION_TARGET_MISMATCH", "所选会话没有可见原生编辑器；未上传或生成");
      await assertBoundWebComposer(target, prompt);
      assertWebGenerationScope(target, page.url());
      return { ...expected, presentation, checkedAt: new Date().toISOString() };
    }, checkAccess);
  }

  async submitGeneration(job: Job, reuseFromPlatformTaskId?: string): Promise<AdapterOutcome> {
    if (job.platformTaskId || job.platformExecutionId) {
      this.reportGenerationProgress?.(job.id, "recovering", "正在按正式任务编号核验原提交，只读查询，不会重新生成");
      const recoverable = recoverableWebSubmission(job);
      if (!recoverable) throw unconfirmedWebSubmission();
      const outcome = (await this.inspectGenerationReceipts([recoverable], true)).get(job.id);
      if (!outcome) throw unconfirmedWebSubmission();
      return outcome;
    }
    // Detect an unavailable/login page before recording a creation intent:
    // no native creation request has been attempted at this point.
    const compatibilityPage = job.parameters.generationExecution ? await this.page() : undefined;
    if (compatibilityPage) {
      const checkpoint = await this.checkpoint(compatibilityPage);
      if (checkpoint) return checkpoint.reason === "login" ? { status: "needs-login", message: checkpoint.message } : { status: "needs-human", checkpoint };
      this.requireAuthenticatedPage(compatibilityPage);
    }
    job = await prepareWebCompatibilitySession(job, this.webCompatibilitySessionStore, async projectId => {
      this.reportGenerationProgress?.(job.id, "preparing", "网页兼容：正在创建本批独立执行会话，原官方上下文保持不变");
      return this.openGenerationSession(compatibilityPage!, projectId);
    });
    this.reportGenerationProgress?.(job.id, "preparing", "网页通道：正在定位当前项目对话和生成编辑器");
    const ensured = await this.ensureGenerationPage(job);
    if (!(ensured instanceof Object) || !("locator" in ensured)) return ensured as AdapterOutcome;
    const page = ensured as Page;
    const checkAccess = createWebSessionAccessGuard(job, page);
    await checkAccess();
    // Navigation can finish on another session after a stale/official-only URL
    // hydrates. Verify the actual target before touching the existing composer.
    assertWebGenerationScope(job, page.url());

    return withSelectedConversationComposer(job, page, (_presentation, checkSelected) => this.submitGenerationInSelectedComposer(job, page, reuseFromPlatformTaskId, checkSelected), checkAccess);
  }

  private async submitGenerationInSelectedComposer(job: Job, page: Page, reuseFromPlatformTaskId?: string, checkAccess = createWebSessionAccessGuard(job, page)): Promise<AdapterOutcome> {
    await checkAccess();
    const prompt = await this.findVisibleWithRecovery(page, this.selectors.generation.prompt, "定位用于填写视频生成提示词的编辑框", "observe", ["textbox"]);
    await checkAccess();
    if (!prompt) {
      return { status: "needs-human", checkpoint: { reason: "page-changed", message: "找不到心影提示词输入框，请在兼容模式中确认页面" } };
    }
    await assertBoundWebComposer(job, prompt);

    const selectedPortraits = platformPortraitsParameter(job);
    const portraitsById = new Map(selectedPortraits.map((portrait) => [portrait.id, portrait]));
    const referencesById = new Map(job.references.map((reference) => [reference.id, reference]));
    const requestedOrder = materialOrderParameter(job);
    const materialOrder = requestedOrder.length
      ? requestedOrder
      : [
        ...selectedPortraits.map((portrait) => portraitMaterialKey(portrait.id)),
        ...[...job.references].sort((a, b) => a.position - b.position).map((reference) => referenceMaterialKey(reference.id)),
      ];
    const orderedReferences = materialOrder
      .map(parseMaterialKey)
      .filter((item): item is { kind: "reference"; id: string } => item?.kind === "reference")
      .map((item) => referencesById.get(item.id))
      .filter((reference): reference is Job["references"][number] => Boolean(reference));
    if (!reuseFromPlatformTaskId && orderedReferences.some((reference) => !fs.existsSync(reference.filePath))) {
      throw new AppError("REFERENCE_FILE_MISSING", "至少一项参考素材文件已丢失");
    }
    const firstLastMode = stringParameter(job, "mode") === "first-last-frame";
    const historySource = job.parameters.conversationHistorySource as ConversationHistorySource | undefined;
    let expectedComposerMaterials: HistoryComposerMaterials | undefined;
    let promptForPlatform = job.promptSnapshot;
    let reusedDraft = false;
    if (historySource && !reuseFromPlatformTaskId) {
      reusedDraft = true;
    } else if (reuseFromPlatformTaskId) {
      const reused = await this.reuseGenerationDraft(page, job, reuseFromPlatformTaskId, historySource ? historyMaterialOrder(historySource).length : materialOrder.length, firstLastMode);
      if ("reason" in reused) return { status: "needs-human", checkpoint: reused };
      promptForPlatform = reused.promptForPlatform;
      reusedDraft = true;
    } else {
      const existingMaterialCount = await this.uploadedMaterialCount(page);
      if (existingMaterialCount > 0) await this.clearUploadedMaterials(page);
    }

    this.reportGenerationProgress?.(job.id, "preparing", "正在核对生成模型、参数和自动图片审核开关");
    const modelCheckpoint = await this.configureModel(page, stringParameter(job, "modelName"));
    if (modelCheckpoint) return { status: "needs-human", checkpoint: modelCheckpoint };
    const parameterCheckpoint = await this.configureParameters(page, job);
    if (parameterCheckpoint) return { status: "needs-human", checkpoint: parameterCheckpoint };
    if (historySource) {
      if (!reuseFromPlatformTaskId) {
        const restored = await this.restoreConversationHistory(page, job, historySource);
        if ("reason" in restored) return { status: "needs-human", checkpoint: restored };
        expectedComposerMaterials = restored.materials;
        promptForPlatform = restored.promptForPlatform;
      } else {
        expectedComposerMaterials = await historyComposerMaterials(page);
        if (historyMaterialSlots.reduce((sum, slot) => sum + expectedComposerMaterials![slot].length, 0) !== historyMaterialOrder(historySource).length) {
          return { status: "needs-human", checkpoint: { reason: "page-changed", message: "批次未完整还原编辑后的历史素材，已停止" } };
        }
      }
    }

    if (!reusedDraft && firstLastMode) {
      for (let index = 0; index < orderedReferences.length; index += 1) {
        const before = await historyComposerMaterials(page);
        const input = await this.referenceUploadInput(page, orderedReferences[index].mimeType, index === 0 ? "首帧" : "尾帧");
        if (!input || (await input.count()) === 0) {
          return { status: "needs-human", checkpoint: { reason: "page-changed", message: `找不到心影参考图上传入口；尚未上传 @图${index + 1}` } };
        }
        this.reportGenerationProgress?.(job.id, "preparing", `正在上传${index === 0 ? "首帧" : "尾帧"}参考图`, index, orderedReferences.length);
        await setLocalInputFiles(page, input, orderedReferences[index].filePath);
        await waitForUploadedMaterialRun(() => historyComposerMaterials(page), before, index === 0 ? "firstFrame" : "tailFrame", [orderedReferences[index]]);
        const failure = page.getByText(/上传失败|素材解析失败|文件不支持/).filter({ visible: true }).first();
        if ((await failure.count()) > 0) {
          return { status: "needs-human", checkpoint: { reason: "approval", message: `@图${index + 1} 未能进入${index === 0 ? "首帧" : "尾帧"}槽位，请人工检查` } };
        }
      }
      expectedComposerMaterials = await historyComposerMaterials(page);
    } else if (!reusedDraft) {
      let materialCount = 0;
      let portraitsAdded = false;
      const actualLabelByKey = new Map<string, string>();
      const prepared = new Map<string, { slot: HistoryMaterialSlot; material: Record<string, any> }>();
      const orderedPortraits = materialOrder
        .map(parseMaterialKey)
        .filter((item): item is { kind: "portrait"; id: string } => item?.kind === "portrait")
        .map((item) => portraitsById.get(item.id))
        .filter((portrait): portrait is PlatformPortrait => Boolean(portrait));
      if (orderedPortraits.length !== selectedPortraits.length) {
        return { status: "needs-human", checkpoint: { reason: "page-changed", message: "任务快照中的虚拟人像顺序不完整，已安全停止" } };
      }
      for (let materialIndex = 0; materialIndex < materialOrder.length; materialIndex += 1) {
        const key = materialOrder[materialIndex];
        const item = parseMaterialKey(key);
        if (item?.kind === "portrait") {
          if (portraitsAdded) continue;
          const portraitCheckpoint = await this.selectPlatformPortraits(page, orderedPortraits, materialCount + orderedPortraits.length);
          if (portraitCheckpoint) return { status: "needs-human", checkpoint: portraitCheckpoint };
          portraitsAdded = true;
          materialCount += orderedPortraits.length;
          const materials = await this.uploadedMaterialSnapshots(page);
          const current = await historyComposerMaterials(page);
          for (const portrait of orderedPortraits) {
            const matches = materials.filter((material) => material.previewText.includes(portrait.platformAssetId));
            if (matches.length !== 1) {
              await this.clearUploadedMaterials(page);
              return {
                status: "needs-human",
                checkpoint: {
                  reason: "page-changed",
                  message: `心影已加入虚拟人像“${portrait.displayName}”，但 APP 无法唯一确认它的实际编号，已安全停止`,
                },
              };
            }
            const actual = matches[0].label;
            const actualKind = this.mediaKindFromPlatformLabel(actual);
            if (actualKind === "audio") {
              await this.clearUploadedMaterials(page);
              return { status: "needs-human", checkpoint: { reason: "page-changed", message: `心影把虚拟人像“${portrait.displayName}”识别成音频，已安全停止` } };
            }
            // Heart can expose an authorized video person as a static @图 role card.
            // Keep the source kind (used by the authored @视频 mapping) and remap it
            // to the actual Heart label below instead of forcing a manual re-upload.
            if (portrait.mediaKind === "unknown") this.persistPlatformPortraitMediaKind?.(portrait.id, actualKind);
            const material = current[actualKind][Number(actual.match(/\d+$/)?.[0]) - 1];
            if (!material) throw new AppError("GENERATION_MATERIAL_ORDER_MISMATCH", "无法确认已选虚拟人像的官网素材数据，已停止提交");
            prepared.set(portraitMaterialKey(portrait.id), { slot: actualKind, material });
            actualLabelByKey.set(portraitMaterialKey(portrait.id), `@${actual}`);
          }
          if (actualLabelByKey.size < orderedPortraits.length) {
            await this.clearUploadedMaterials(page);
            return { status: "needs-human", checkpoint: { reason: "page-changed", message: "心影没有为全部虚拟人像返回可核验编号，已安全停止" } };
          }
          continue;
        }
        if (item?.kind !== "reference") continue;
        const reference = referencesById.get(item.id);
        if (!reference) return { status: "needs-human", checkpoint: { reason: "page-changed", message: `任务快照缺少参考素材：${item.id}` } };
        const expectedKind = mediaKindFromMime(reference.mimeType);
        const compatibleRun: Array<{ key: string; reference: Job["references"][number] }> = [];
        for (let cursor = materialIndex; cursor < materialOrder.length; cursor += 1) {
          const runItem = parseMaterialKey(materialOrder[cursor]);
          if (runItem?.kind !== "reference") break;
          const runReference = referencesById.get(runItem.id);
          if (!runReference || mediaKindFromMime(runReference.mimeType) !== expectedKind) break;
          compatibleRun.push({ key: materialOrder[cursor], reference: runReference });
        }
        const before = await historyComposerMaterials(page);
        const input = await this.referenceUploadInput(page, reference.mimeType);
        if (!input || (await input.count()) === 0) {
          return { status: "needs-human", checkpoint: { reason: "page-changed", message: `找不到心影${mediaKindFromMime(reference.mimeType) === "audio" ? "音频" : mediaKindFromMime(reference.mimeType) === "video" ? "视频" : "图片"}上传入口：${reference.name}` } };
        }
        const supportsMultiple = (await input.getAttribute("multiple")) !== null;
        const uploadRun = supportsMultiple ? compatibleRun : compatibleRun.slice(0, 1);
        this.reportGenerationProgress?.(job.id, "preparing", `正在上传${expectedKind === "image" ? "图片" : expectedKind === "video" ? "视频" : "音频"}参考素材：${uploadRun.length} 项`, materialCount, materialOrder.length);
        await setLocalInputFiles(page, input, uploadRun.map((entry) => entry.reference.filePath));
        materialCount += uploadRun.length;
        if (!(await this.waitForMaterialCount(page, materialCount, job))) {
          await this.clearUploadedMaterials(page).catch(() => undefined);
          return { status: "needs-human", checkpoint: { reason: "approval", message: `参考素材“${uploadRun.map((entry) => entry.reference.name).join("、")}”上传未完成或被心影拒绝` } };
        }
        const uploaded = await waitForUploadedMaterialRun(() => historyComposerMaterials(page), before, expectedKind, uploadRun.map(entry => entry.reference));
        uploadRun.forEach((entry, index) => prepared.set(entry.key, { slot: expectedKind, material: uploaded[index] }));
        materialIndex += uploadRun.length - 1;
      }
      // The website commits parallel uploads in completion order. Restore the
      // planned order through its normal controlled config, retaining every
      // original cloud record and audit field (including mixed role cards).
      const desired = emptyHistoryMaterials();
      for (const key of materialOrder) {
        const selection = prepared.get(key);
        if (!selection) throw new AppError("GENERATION_MATERIAL_ORDER_MISMATCH", "缺少可核验的官网素材身份，已停止提交");
        desired[selection.slot].push(selection.material);
        const kind = selection.slot === "firstFrame" || selection.slot === "tailFrame" ? "image" : selection.slot;
        actualLabelByKey.set(key, `@${kind === "image" ? "图" : kind === "video" ? "视频" : "音频"}${desired[selection.slot].length}`);
      }
      const current = await historyComposerMaterials(page);
      assertWebMaterialOrder(current, desired, true);
      expectedComposerMaterials = await historyComposerMaterials(page, desired);
      assertWebMaterialOrder(expectedComposerMaterials, desired);
      const actualLabels = materialOrder.map((key) => actualLabelByKey.get(key) ?? "");
      if (actualLabels.some((label) => !label) || new Set(actualLabels).size !== materialOrder.length) {
        await this.clearUploadedMaterials(page);
        return { status: "needs-human", checkpoint: { reason: "page-changed", message: "心影实际素材编号与 APP 素材清单无法一一对应，已安全停止" } };
      }
      const expectedLabels = assignMediaLabels(materialOrder.map((key) => {
        const item = parseMaterialKey(key)!;
        if (item.kind === "reference") return mediaKindFromMime(referencesById.get(item.id)!.mimeType);
        const portrait = portraitsById.get(item.id)!;
        const actual = actualLabelByKey.get(key) ?? "";
        return portrait.mediaKind === "unknown" ? this.mediaKindFromPlatformLabel(actual.replace(/^@/, "")) as "image" | "video" : portrait.mediaKind;
      }));
      const promptLabels = promptMaterialLabels(job.promptSnapshot);
      const invalidPromptLabels = [...new Set(promptLabels.filter((label) => !expectedLabels.includes(label)))];
      if (invalidPromptLabels.length) {
        await this.clearUploadedMaterials(page);
        return { status: "needs-human", checkpoint: { reason: "approval", message: `提示词引用了当前 APP 素材清单中不存在的编号：${invalidPromptLabels.join("、")}；已停止提交` } };
      }
      promptForPlatform = remapPromptLabels(job.promptSnapshot, new Map(expectedLabels.map((label, index) => [label, actualLabels[index]])));
    }
    if (!firstLastMode && !historySource && !(reuseFromPlatformTaskId && job.parameters.reuseUnknownMaterials === true) && (await this.uploadedMaterialCount(page)) !== materialOrder.length) {
      return { status: "needs-human", checkpoint: { reason: "page-changed", message: "心影素材槽位数量与本地参考顺序不一致，已暂停提交" } };
    }
    // Batch reuse must keep the same native data through the paid boundary as
    // well; a late native mutation is not permission to silently submit it.
    if (reusedDraft && !expectedComposerMaterials) expectedComposerMaterials = await historyComposerMaterials(page);

    this.reportGenerationProgress?.(job.id, "preparing", "素材已确认，正在填写提示词并校验实际素材编号");
    await prompt.fill(promptForPlatform);
    const userMessages = await firstCollection(page, this.selectors.generation.userMessages);
    const beforeUserCount = userMessages ? await userMessages.count() : 0;
    const currentUrl = safeGenerationUrl(page.url());
    const taskRef: ChatTaskRef = {
      projectId: currentUrl?.searchParams.get("projectId") ?? "unknown",
      sessionId: currentUrl?.searchParams.get("sessionId") ?? "uninitialized",
      userIndex: beforeUserCount,
    };
    await checkAccess();
    const submit = await this.findVisibleWithRecovery(page, this.selectors.generation.submitButtons, "提交当前提示词、素材和参数并开始本次心影生成", "click", ["button"]);
    if (!submit) {
      return { status: "needs-human", checkpoint: { reason: "page-changed", message: "心影发送按钮不可用，请检查提示词、素材或当前额度" } };
    }
    const afterFillCheckpoint = await this.checkpoint(page);
    if (afterFillCheckpoint) return { status: "needs-human", checkpoint: afterFillCheckpoint };
    if (expectedComposerMaterials) {
      const current = await historyComposerMaterials(page);
      assertWebMaterialOrder(current, expectedComposerMaterials);
    }

    // Recheck after model/material work and immediately before the paid click.
    // Do not let reuse editing or a late redirect silently change the target.
    assertWebGenerationScope(job, page.url());
    await assertBoundWebComposer(job, submit);
    await checkAccess();
    const pendingTaskId = encodePendingTaskRef(taskRef);
    const awaitOfficialImageReview = generationOptions({ ...job.parameters, modelName: stringParameter(job, "modelName") }).autoPortraitAudit
      && (job.references.some((item) => mediaKindFromMime(item.mimeType) === "image") || job.parameters.reuseUnknownMaterials === true);
    return guardedWebGenerationRequest<AdapterOutcome>(job, page, async () => {
      this.persistPendingTaskRef?.(job.id, pendingTaskId);
      this.reportGenerationProgress?.(job.id, awaitOfficialImageReview ? "authorizing" : "submitting", awaitOfficialImageReview ? "素材已就绪，正在提交并等待官网自动图片审核和正式任务回执" : "正在提交，等待心影返回正式任务回执");
      await clickDom(submit);
    }, awaitOfficialImageReview ? 90_000 : 5_000, async (creation) => {
      const creationResponse = creation?.response;
      let creationPayload: unknown = null;
      if (creationResponse) {
        creationPayload = await creationResponse.json().catch(() => null) as unknown;
        const mutation = platformMutationResult(creationPayload, creationResponse.ok());
        if (!mutation.ok) {
          throw new AppError("WEB_GENERATION_REJECTED", mutation.message || "心影拒绝了本次生成提交，未自动重试，请核对官网提示");
        }
      }
      if (!creationResponse) {
        const checkpoint = await this.checkpoint(page);
        if (checkpoint) return { status: "needs-human", platformTaskId: pendingTaskId, checkpoint };
        throw unconfirmedWebSubmission();
      }
      const platformExecutionId = extractBaseTaskId(creationPayload);
      if (!platformExecutionId) throw unconfirmedWebSubmission();
      // Persist the confirmed numeric ID before any further await/navigation.
      // An interrupted presentation/readback must not reopen the paid form.
      this.persistPendingTaskRef?.(job.id, pendingTaskId, platformExecutionId);
      await page.waitForURL((url) => Boolean(url.searchParams.get("sessionId")), {
        timeout: requestedWebGenerationScope(job).sessionId ? 1_200 : 5_000,
      }).catch(() => undefined);
      // Never click an arbitrary active conversation to manufacture a location,
      // or adopt a redirected session after the official response was accepted.
      const submittedUrl = confirmedWebSubmissionUrl(job, page.url());
      if (creation?.scope.sessionId && submittedUrl.searchParams.get("sessionId") !== creation.scope.sessionId) {
        throw new AppError("GENERATION_TARGET_MISMATCH", "已保存正式任务编号，但页面会话与实际发出的生成请求不一致；不会改绑或再次生成");
      }
      const platformTaskId = encodeChatTaskRef({
        ...taskRef,
        sessionId: submittedUrl.searchParams.get("sessionId")!,
      });
      return {
        status: "running",
        platformTaskId,
        platformExecutionId,
        progress: 0,
        progressLabel: "已提交到心影，等待生成",
        generationUrl: submittedUrl.toString(),
        message: reusedDraft
          ? "已通过心影“重新编辑”复用上一条的提示词、素材与参数并再次提交生成"
          : awaitOfficialImageReview ? "已确认官网自动图片审核开关和生成回执，并按 APP 顺序映射素材编号后提交生成"
            : "已核验虚拟人像并按 APP 顺序映射心影实际编号后提交生成",
      };
    }, expectedComposerMaterials);
  }

  private async discardOpenPortraitUploadDialog(page: Page): Promise<void> {
    const staleDialog = await firstVisible(page, this.selectors.portrait.dialog);
    if (!staleDialog) return;
    const cancel = staleDialog.getByText("取消", { exact: true }).filter({ visible: true }).last();
    if ((await cancel.count()) > 0) {
      await clickDom(cancel).catch(() => undefined);
      await staleDialog.waitFor({ state: "hidden", timeout: 3_000 }).catch(() => undefined);
    }
    if (await staleDialog.isVisible().catch(() => false)) {
      // A failed validation can leave Heart's modal mounted with every previously
      // uploaded row. Reloading this page discards that transient draft and prevents
      // the next queued portrait from editing the first (wrong) row.
      await page.reload({ waitUntil: "domcontentloaded", timeout: 30_000 });
      const remaining = await firstVisible(page, this.selectors.portrait.dialog);
      if (remaining) throw new AppError("PORTRAIT_FORM_RESET_FAILED", "心影未能清理上一次虚拟人像上传表单");
    }
  }

  async submitPortraitReview(job: Job, portrait: PortraitAsset): Promise<AdapterOutcome> {
    if (!portrait.consentConfirmed) throw new AppError("CONSENT_REQUIRED", "未确认虚拟人像素材授权");
    if (job.platformTaskId?.startsWith("portrait-staged:") || job.platformTaskId?.startsWith("portrait:")) {
      return this.inspectPortraitReview(job, portrait);
    }
    const page = await this.page();
    const targetGenerationUrl = stringParameter(job, "platformUrl");
    if (targetGenerationUrl) {
      const target = safeGenerationUrl(targetGenerationUrl);
      if (!target) return { status: "needs-human", checkpoint: { reason: "page-changed", message: "虚拟人像任务绑定的心影项目链接无效" } };
      const targetProjectId = target.searchParams.get("projectId");
      if (targetProjectId && new URL(page.url()).searchParams.get("projectId") !== targetProjectId) {
        await page.goto(`${this.selectors.baseUrl.replace(/\/$/, "")}${this.selectors.portrait.pagePath}?projectId=${encodeURIComponent(targetProjectId)}`, {
          waitUntil: "domcontentloaded",
          timeout: 30_000,
        });
      }
    }
    const checkpoint = await this.checkpoint(page);
    if (checkpoint) return checkpoint.reason === "login" ? { status: "needs-login", message: checkpoint.message } : { status: "needs-human", checkpoint };

    const current = new URL(page.url());
    const projectId = current.searchParams.get("projectId");
    if (!projectId) {
      return { status: "needs-human", checkpoint: { reason: "page-changed", message: "请先在原网页模式打开心影首页或任一项目，再恢复虚拟人像任务" } };
    }
    if (current.pathname !== this.selectors.portrait.pagePath) {
      await page.goto(`${this.selectors.baseUrl.replace(/\/$/, "")}${this.selectors.portrait.pagePath}?projectId=${encodeURIComponent(projectId)}`, {
        waitUntil: "domcontentloaded",
        timeout: 30_000,
      });
    }

    await this.discardOpenPortraitUploadDialog(page);
    const create = await this.waitForTextEntry(page, this.selectors.portrait.createTexts, 20_000);
    if (!create) return { status: "needs-human", checkpoint: { reason: "page-changed", message: "找不到“新建虚拟形象”入口" } };
    await clickDom(create);
    const localUpload = await this.waitForTextEntry(page, this.selectors.portrait.localUploadTexts, 8_000);
    if (!localUpload) return { status: "needs-human", checkpoint: { reason: "page-changed", message: "找不到虚拟人像“本地上传”入口" } };
    await clickDom(localUpload);
    const dialog = await this.waitForVisible(page, this.selectors.portrait.dialog, 8_000);
    if (!dialog) return { status: "needs-human", checkpoint: { reason: "page-changed", message: "新建虚拟人像表单未打开" } };

    const formRows = dialog.locator(".image_card_wrapper").filter({ visible: true });
    if ((await formRows.count()) > 0 || !portraitUploadFileNames([portrait.filePath])) {
      return { status: "failed", code: "PORTRAIT_UPLOAD_IDENTITY_UNCONFIRMED", message: "新建人像表单含有其他素材或文件名无法唯一核对，未上传或提交" };
    }
    const input = await firstExistingWithin(dialog, ["input[type='file']"])
      ?? await firstExisting(page, this.selectors.portrait.uploadInput);
    if (!input) return { status: "needs-human", checkpoint: { reason: "page-changed", message: "找不到虚拟人像图片/视频上传控件" } };
    await setLocalInputFiles(page, input, portrait.filePath);
    const uploadTimeoutMs = portrait.mimeType.startsWith("video/") ? 180_000 : 90_000;
    const uploadState = await waitForPortraitUpload(dialog, [portrait.filePath], uploadTimeoutMs);
    if (uploadState.status === "failed") return uploadState;
    const targetRow = formRows.nth(uploadState.order[0]);
    const nameInput = targetRow.locator("input[placeholder*='人像名称'], input[type='text']:not([role='combobox'])").filter({ visible: true }).first();
    if ((await nameInput.count()) === 0) {
      return { status: "needs-human", checkpoint: { reason: "page-changed", message: "心影已接收人像素材，但新素材行缺少名称输入框" } };
    }
    await nameInput.fill(portrait.displayName);
    for (const selection of configurablePortraitOptions(portrait)) {
      if (!(await this.choosePortraitOption(page, targetRow, selection.index, selection.value))) {
        const fieldName = ["性别", "年龄", "人种"][selection.index] ?? "资料";
        return { status: "needs-human", checkpoint: { reason: "page-changed", message: `心影虚拟人像${fieldName}选项不可用：${selection.value}` } };
      }
    }
    const domestic = portrait.applicationScope === "domestic" || portrait.applicationScope === "both";
    const overseas = portrait.applicationScope === "overseas" || portrait.applicationScope === "both";
    if (!(await this.setPortraitScope(dialog, "火山Seedance国内版", domestic)) || !(await this.setPortraitScope(dialog, "火山Seedance海外版", overseas))) {
      return { status: "needs-human", checkpoint: { reason: "page-changed", message: "无法确认虚拟人像国内/海外应用范围" } };
    }
    if (!(await this.setPortraitScope(dialog, "我已阅读并同意", true))) {
      return { status: "needs-human", checkpoint: { reason: "page-changed", message: "无法确认心影虚拟人像合规承诺复选框" } };
    }
    const submit = await this.findVisibleWithRecovery(page, this.selectors.portrait.submitButtons, "提交当前虚拟人像授权表单", "click", ["button"]);
    if (!submit || !(await submit.isEnabled())) {
      return { status: "needs-human", checkpoint: { reason: "approval", message: "心影虚拟人像表单尚未满足提交条件，请在原网页模式检查素材与合规承诺" } };
    }
    if (!(await portraitUploadMetadataMatches(dialog, [portrait]))) {
      return { status: "failed", code: "PORTRAIT_UPLOAD_IDENTITY_UNCONFIRMED", message: "授权前人像素材或名称发生变化，已停止，未提交" };
    }
    const submitResponsePromise = page.waitForResponse((response) => {
      try {
        return response.request().method() === "POST" && new URL(response.url()).pathname === "/api/v2/portraits/upload";
      } catch {
        return false;
      }
    }, { timeout: 45_000 }).catch(() => null);
    await clickDom(submit);
    const submitResponse = await submitResponsePromise;
    if (submitResponse) {
      const payload = await submitResponse.json().catch(() => null) as unknown;
      const mutation = platformMutationResult(payload, submitResponse.ok());
      if (!mutation.ok) {
        return { status: "failed", code: "PORTRAIT_UPLOAD_REJECTED", message: mutation.message || `心影拒绝了虚拟人像“${portrait.displayName}”的提交` };
      }
      const portraitId = submittedPortraitId(payload);
      await dialog.waitFor({ state: "hidden", timeout: 5_000 }).catch(() => undefined);
      this.portraitApiSnapshot = null;
      return {
        status: "running",
        platformTaskId: portraitId ? `portrait:${portraitId}` : `portrait-staged:${job.id}`,
        message: `虚拟人像“${portrait.displayName}”已自动勾选合规承诺并由心影接口确认提交`,
      };
    }
    await dialog.waitFor({ state: "hidden", timeout: 10_000 }).catch(() => undefined);
    if (await dialog.isVisible().catch(() => false)) {
      const failureText = await dialog.getByText(/上传失败|文件不支持|素材解析失败|审核失败/).filter({ visible: true }).first().innerText().catch(() => "");
      return failureText
        ? { status: "failed", code: "PORTRAIT_UPLOAD_REJECTED", message: failureText.trim() }
        : { status: "needs-human", checkpoint: { reason: "approval", message: "心影未关闭虚拟人像提交表单，请人工检查页面提示" } };
    }
    this.portraitApiSnapshot = null;
    return { status: "running", platformTaskId: `portrait-staged:${job.id}`, message: `虚拟人像“${portrait.displayName}”已自动勾选合规承诺并提交心影审核` };
  }

  async submitPortraitReviews(entries: Array<{ job: Job; portrait: PortraitAsset }>): Promise<Map<string, AdapterOutcome>> {
    const outcomes = new Map<string, AdapterOutcome>();
    if (!entries.length) return outcomes;
    if (entries.length === 1) {
      const [{ job, portrait }] = entries;
      outcomes.set(job.id, await this.submitPortraitReview(job, portrait));
      return outcomes;
    }
    const finishAll = (outcome: AdapterOutcome): Map<string, AdapterOutcome> => {
      for (const { job } of entries) outcomes.set(job.id, outcome);
      return outcomes;
    };
    const missingConsent = entries.find(({ portrait }) => !portrait.consentConfirmed);
    if (missingConsent) throw new AppError("CONSENT_REQUIRED", `未确认虚拟人像素材“${missingConsent.portrait.displayName}”的授权承诺`);

    const page = await this.page();
    const firstUrl = stringParameter(entries[0].job, "platformUrl");
    const target = firstUrl ? safeGenerationUrl(firstUrl) : null;
    if (firstUrl && !target) {
      return finishAll({ status: "needs-human", checkpoint: { reason: "page-changed", message: "虚拟人像任务绑定的心影项目链接无效" } });
    }
    const currentUrl = new URL(page.url());
    const targetProjectId = target?.searchParams.get("projectId") ?? currentUrl.searchParams.get("projectId");
    if (!targetProjectId) {
      return finishAll({ status: "needs-human", checkpoint: { reason: "page-changed", message: "请先在原网页模式打开心影首页或任一项目，再恢复虚拟人像任务" } });
    }
    if (currentUrl.pathname !== this.selectors.portrait.pagePath || currentUrl.searchParams.get("projectId") !== targetProjectId) {
      await page.goto(`${this.selectors.baseUrl.replace(/\/$/, "")}${this.selectors.portrait.pagePath}?projectId=${encodeURIComponent(targetProjectId)}`, {
        waitUntil: "domcontentloaded",
        timeout: 30_000,
      });
    }
    const checkpoint = await this.checkpoint(page);
    if (checkpoint) {
      return finishAll(checkpoint.reason === "login"
        ? { status: "needs-login", message: checkpoint.message }
        : { status: "needs-human", checkpoint });
    }

    await this.discardOpenPortraitUploadDialog(page);
    const create = await this.waitForTextEntry(page, this.selectors.portrait.createTexts, 20_000);
    if (!create) return finishAll({ status: "needs-human", checkpoint: { reason: "page-changed", message: "找不到“新建虚拟形象”入口" } });
    await clickDom(create);
    const localUpload = await this.waitForTextEntry(page, this.selectors.portrait.localUploadTexts, 8_000);
    if (!localUpload) return finishAll({ status: "needs-human", checkpoint: { reason: "page-changed", message: "找不到虚拟人像“本地上传”入口" } });
    await clickDom(localUpload);
    const dialog = await this.waitForVisible(page, this.selectors.portrait.dialog, 8_000);
    if (!dialog) return finishAll({ status: "needs-human", checkpoint: { reason: "page-changed", message: "新建虚拟人像表单未打开" } });

    const formRows = dialog.locator(".image_card_wrapper").filter({ visible: true });
    if ((await formRows.count()) > 0 || !portraitUploadFileNames(entries.map(({ portrait }) => portrait.filePath))) {
      return finishAll({ status: "failed", code: "PORTRAIT_UPLOAD_IDENTITY_UNCONFIRMED", message: "新建人像表单含有其他素材或本批文件名无法唯一核对，未上传或提交" });
    }
    const input = await firstExistingWithin(dialog, ["input[type='file']"])
      ?? await firstExisting(page, this.selectors.portrait.uploadInput);
    if (!input) return finishAll({ status: "needs-human", checkpoint: { reason: "page-changed", message: "找不到虚拟人像图片/视频上传控件" } });

    await setLocalInputFiles(page, input, entries.map(({ portrait }) => portrait.filePath));
    const hasVideo = entries.some(({ portrait }) => portrait.mimeType.startsWith("video/"));
    const uploadTimeoutMs = hasVideo ? 240_000 : 120_000;
    const uploadState = await waitForPortraitUpload(dialog, entries.map(({ portrait }) => portrait.filePath), uploadTimeoutMs);
    if (uploadState.status === "failed") return finishAll(uploadState);

    for (let index = 0; index < entries.length; index += 1) {
      const { portrait } = entries[index];
      const row = formRows.nth(uploadState.order[index]);
      const nameInput = row.locator("input[placeholder*='人像名称'], input[type='text']:not([role='combobox'])").filter({ visible: true }).first();
      if ((await nameInput.count()) === 0) {
        return finishAll({ status: "needs-human", checkpoint: { reason: "page-changed", message: `心影已接收“${portrait.displayName}”，但新素材行缺少名称输入框` } });
      }
      await nameInput.fill(portrait.displayName);
      for (const selection of configurablePortraitOptions(portrait)) {
        if (!(await this.choosePortraitOption(page, row, selection.index, selection.value))) {
          const fieldName = ["性别", "年龄", "人种"][selection.index] ?? "资料";
          return finishAll({ status: "needs-human", checkpoint: { reason: "page-changed", message: `心影虚拟人像${fieldName}选项不可用：${selection.value}` } });
        }
      }
    }

    const scope = entries[0].portrait.applicationScope;
    const domestic = scope === "domestic" || scope === "both";
    const overseas = scope === "overseas" || scope === "both";
    if (!(await this.setPortraitScope(dialog, "火山Seedance国内版", domestic)) || !(await this.setPortraitScope(dialog, "火山Seedance海外版", overseas))) {
      return finishAll({ status: "needs-human", checkpoint: { reason: "page-changed", message: "无法确认虚拟人像国内/海外应用范围" } });
    }
    if (!(await this.setPortraitScope(dialog, "我已阅读并同意", true))) {
      return finishAll({ status: "needs-human", checkpoint: { reason: "page-changed", message: "无法确认心影虚拟人像合规承诺复选框" } });
    }
    const submit = await this.findVisibleWithRecovery(page, this.selectors.portrait.submitButtons, "提交当前虚拟人像授权表单", "click", ["button"]);
    if (!submit || !(await submit.isEnabled())) {
      return finishAll({ status: "needs-human", checkpoint: { reason: "approval", message: "心影虚拟人像批量表单尚未满足提交条件，请检查素材与合规承诺" } });
    }
    if (!(await portraitUploadMetadataMatches(dialog, entries.map(({ portrait }) => portrait)))) {
      return finishAll({ status: "failed", code: "PORTRAIT_UPLOAD_IDENTITY_UNCONFIRMED", message: "授权前批量人像素材或名称发生变化，已停止，未提交" });
    }
    const submitResponsePromise = page.waitForResponse((response) => {
      try {
        return response.request().method() === "POST" && new URL(response.url()).pathname === "/api/v2/portraits/upload";
      } catch {
        return false;
      }
    }, { timeout: 60_000 }).catch(() => null);
    await clickDom(submit);
    const submitResponse = await submitResponsePromise;
    if (submitResponse) {
      const payload = await submitResponse.json().catch(() => null) as unknown;
      const mutation = platformMutationResult(payload, submitResponse.ok());
      if (!mutation.ok) {
        return finishAll({ status: "failed", code: "PORTRAIT_UPLOAD_REJECTED", message: mutation.message || "心影拒绝了批量虚拟人像提交" });
      }
      const portraitIds = namedPortraitUploadReceiptIds(payload, entries.map(({ portrait }) => portrait.displayName));
      for (let index = 0; index < entries.length; index += 1) {
        const { job, portrait } = entries[index];
        const portraitId = portraitIds.get(portrait.displayName);
        outcomes.set(job.id, {
          status: "running",
          platformTaskId: portraitId ? `portrait:${portraitId}` : `portrait-staged:${job.id}`,
          message: `虚拟人像“${portrait.displayName}”已随 ${entries.length} 项批次自动提交心影审核`,
        });
      }
      await dialog.waitFor({ state: "hidden", timeout: 5_000 }).catch(() => undefined);
      this.portraitApiSnapshot = null;
      return outcomes;
    }
    await dialog.waitFor({ state: "hidden", timeout: 10_000 }).catch(() => undefined);
    if (await dialog.isVisible().catch(() => false)) {
      return finishAll({ status: "needs-human", checkpoint: { reason: "approval", message: "心影未关闭虚拟人像批量提交表单，请检查页面提示" } });
    }
    this.portraitApiSnapshot = null;
    for (const { job, portrait } of entries) outcomes.set(job.id, {
      status: "running",
      platformTaskId: `portrait-staged:${job.id}`,
      message: `虚拟人像“${portrait.displayName}”已随 ${entries.length} 项批次提交心影审核`,
    });
    return outcomes;
  }

  async inspectPortraitReview(job: Job, portrait: PortraitAsset, options: { timeoutMs?: number } = {}): Promise<AdapterOutcome> {
    const timeoutMs = Math.max(1_000, options.timeoutMs ?? 15_000);
    const inspectionDeadline = Date.now() + timeoutMs;
    const page = await this.page();
    let current = new URL(page.url());
    const targetGenerationUrl = stringParameter(job, "platformUrl");
    const targetProjectId = safeGenerationUrl(targetGenerationUrl)?.searchParams.get("projectId")
      ?? current.searchParams.get("projectId");
    if (!targetProjectId) {
      return {
        status: "needs-human",
        platformTaskId: job.platformTaskId ?? undefined,
        checkpoint: { reason: "page-changed", message: "当前心影页面缺少 projectId，无法打开角色库核对审核状态" },
      };
    }

    const cached = this.portraitApiSnapshot;
    let snapshot = cached && cached.projectId === targetProjectId && Date.now() - cached.capturedAt < 10_000
      ? cached
      : null;
    if (!snapshot) {
      const responsePromise = page.waitForResponse((response) => {
        try {
          return response.request().method() === "POST" && new URL(response.url()).pathname === "/api/portraits/list";
        } catch {
          return false;
        }
      }, { timeout: Math.max(1_000, inspectionDeadline - Date.now()) });
      const pendingResponsePromise = page.waitForResponse((response) => {
        try {
          return response.request().method() === "POST" && new URL(response.url()).pathname === "/api/portraits/batch-status";
        } catch {
          return false;
        }
      }, { timeout: Math.max(1_000, inspectionDeadline - Date.now()) }).catch(() => null);
      const portraitUrl = `${this.selectors.baseUrl.replace(/\/$/, "")}${this.selectors.portrait.pagePath}?projectId=${encodeURIComponent(targetProjectId)}`;
      if (current.pathname === this.selectors.portrait.pagePath && current.searchParams.get("projectId") === targetProjectId) {
        await page.reload({ waitUntil: "domcontentloaded", timeout: Math.max(1_000, inspectionDeadline - Date.now()) });
      } else {
        await page.goto(portraitUrl, { waitUntil: "domcontentloaded", timeout: Math.max(1_000, inspectionDeadline - Date.now()) });
      }
      current = new URL(page.url());
      const response = await responsePromise;
      const pendingResponse = await pendingResponsePromise;
      const payload = await response.json().catch(() => null) as unknown;
      const pendingPayload = pendingResponse ? await pendingResponse.json().catch(() => null) as unknown : null;
      const root = recordValue(payload);
      if (root.code === 401) return { status: "needs-login", message: "心影登录已失效，请重新完成飞书扫码登录" };
      const records = platformPortraitApiRecords(payload);
      snapshot = {
        projectId: targetProjectId,
        capturedAt: Date.now(),
        records,
        pendingTotal: platformPortraitPendingTotal(pendingPayload),
      };
      this.portraitApiSnapshot = snapshot;
    }
    const checkpoint = await this.checkpoint(page);
    if (checkpoint) return checkpoint.reason === "login" ? { status: "needs-login", message: checkpoint.message } : { status: "needs-human", platformTaskId: job.platformTaskId ?? undefined, checkpoint };
    const stat = fs.statSync(portrait.filePath);
    const fingerprint = {
      md5: portrait.mimeType.startsWith("image/") ? await fileMd5(portrait.filePath) : "",
      size: stat.size,
      mediaKind: (portrait.mimeType.startsWith("video/") ? "video" : "image") as PlatformPortrait["mediaKind"],
    };
    const submittedId = job.platformTaskId?.startsWith("portrait:")
      ? job.platformTaskId.slice("portrait:".length)
      : "";
    const exactNameMatches = snapshot.records.filter((record) => record.displayName === portrait.displayName);
    const submittedMatches = submittedId ? snapshot.records.filter(record => record.portraitId === submittedId) : [];
    const matched = submittedId
      ? (submittedMatches.length === 1 ? submittedMatches[0] : null)
      : job.platformTaskId?.startsWith("portrait-staged:")
        ? matchStagedPortraitApiRecord(snapshot.records, portrait.displayName, fingerprint)
        : matchPlatformPortraitApiRecord(snapshot.records, fingerprint)
          ?? (exactNameMatches.length === 1 ? exactNameMatches[0] : null);
    if (matched) {
      const workspaceId = stringParameter(job, "platformWorkspaceId");
      const identity = platformPortraitIdentity(matched.displayName, matched.previewUrl, workspaceId);
      return {
        status: "completed",
        platformTaskId: job.platformTaskId ?? undefined,
        platformPortrait: {
          ...identity,
          officialPortraitId: matched.portraitId,
          displayName: matched.displayName,
          previewUrl: matched.previewUrl,
          workspaceId,
          ownerType: matched.ownerType,
          mediaKind: matched.mediaKind,
          sortOrder: 0,
          deleteSortOrder: null,
          canDelete: false,
          available: true,
          lastSeenAt: new Date().toISOString(),
        },
        message: `虚拟人像“${portrait.displayName}”已通过提交编号或名称及源文件信息确认出现在心影角色库`,
      };
    }
    const submittedAt = Date.parse(job.submittedAt ?? job.createdAt);
    const reviewAge = Number.isFinite(submittedAt) ? Date.now() - submittedAt : 0;
    // 心影的 batch-status 可能先变为 0，角色库索引再延迟数分钟出现。
    // 不在 2 分钟时把正常的后台同步误报成人工介入。
    const queueFinishedWithoutResult = snapshot.pendingTotal === 0 && reviewAge >= 30 * 60_000;
    const statusUnavailableTooLong = snapshot.pendingTotal === null && reviewAge >= 60 * 60_000;
    if (queueFinishedWithoutResult || statusUnavailableTooLong) {
      return {
        status: "needs-human",
        platformTaskId: job.platformTaskId ?? undefined,
        checkpoint: {
          reason: "approval",
          message: `心影长时间未在角色库返回“${portrait.displayName}”对应素材；可能未通过，请在原网页检查审核提示`,
        },
      };
    }
    return {
      status: "running",
      platformTaskId: job.platformTaskId ?? undefined,
      message: `虚拟人像“${portrait.displayName}”已提交，正在等待心影角色库更新`,
    };
  }

  async inspectPortraitReviews(
    entries: Array<{ job: Job; portrait: PortraitAsset }>,
    options: { timeoutMs?: number } = {},
  ): Promise<Map<string, AdapterOutcome>> {
    const outcomes = new Map<string, AdapterOutcome>();
    if (!entries.length) return outcomes;
    // inspectPortraitReview caches the Heart list + batch-status response by
    // project. Calling it for the whole group therefore performs one remote
    // refresh and reconciles every local portrait against the same snapshot.
    const totalTimeout = Math.max(2_000, options.timeoutMs ?? 15_000);
    const deadline = Date.now() + totalTimeout;
    for (const entry of entries) {
      const remaining = Math.max(1_000, deadline - Date.now());
      outcomes.set(entry.job.id, await this.inspectPortraitReview(entry.job, entry.portrait, { timeoutMs: remaining }));
    }
    return outcomes;
  }

  /** Silent, bounded result refresh. This path must never navigate, click task
   * manager, restore a composer, upload, or fall through to paid submission. */
  async inspectGenerationReceipts(jobs: Job[], submissionOnly = false): Promise<Map<string, AdapterOutcome>> {
    const groups = new Map<string, { scope: { projectId: string; sessionId: string }; jobs: Job[] }>();
    for (const job of jobs) {
      const scope = acceptedWebGenerationScope(job);
      if (!scope || !/^[1-9]\d*$/.test(job.platformExecutionId ?? "")) continue;
      const key = JSON.stringify(scope);
      const group = groups.get(key) ?? { scope, jobs: [] };
      group.jobs.push(job); groups.set(key, group);
    }
    const outcomes = new Map<string, AdapterOutcome>();
    if (!groups.size) return outcomes;
    const page = await this.page();
    this.requireAuthenticatedPage(page);
    for (const { scope, jobs: group } of groups.values()) {
      assertWebResultScopeUnchanged(group, scope);
      let cursor: string | undefined;
      for (let index = 0; index < 3; index += 1) {
        const query = new URLSearchParams({ project_id: scope.projectId, avp_session_id: scope.sessionId });
        if (cursor) query.set("event_id", cursor);
        const payload = await this.authenticatedGet(page, `/api/generation_history?${query}`);
        for (const [key, value] of webHistoryResultOutcomes(group, payload, scope, submissionOnly)) outcomes.set(key, value);
        if (group.every(job => outcomes.has(job.id))) break;
        const history = parseConversationHistory(payload, scope.projectId, scope.sessionId);
        if (!history.hasMore || !history.beforeEventId || cursor && Number(history.beforeEventId) >= Number(cursor)) break;
        cursor = history.beforeEventId;
      }
    }
    return outcomes;
  }

  async inspectGenerationJobs(jobs: Job[]): Promise<Map<string, AdapterOutcome>> {
    const tracked = jobs.filter((job) => job.kind === "generation" && job.platformExecutionId);
    const outcomes = new Map<string, AdapterOutcome>();
    if (!tracked.length) return outcomes;
    const page = await this.page();
    const targetIds = new Set(tracked.map((job) => job.platformExecutionId!));
    const taskButton = page.getByText("\u4efb\u52a1\u7ba1\u7406", { exact: true }).filter({ visible: true }).first();
    if ((await taskButton.count()) === 0) return outcomes;
    const content = page.locator(".taskManagerContent").filter({ visible: true }).first();
    if ((await content.count()) > 0) {
      await clickDom(taskButton).catch(() => undefined);
      await page.waitForTimeout(180);
    }

    const responseForStatus = (status: string, pageIndex?: number) => page.waitForResponse((response) => {
      if (!response.url().includes("/api/v3/task/list") || response.url().includes("/total")) return false;
      try {
        const payload = response.request().postDataJSON() as Record<string, unknown>;
        return payload.task_status === status && (pageIndex === undefined || payload.page_index === pageIndex);
      } catch {
        return false;
      }
    }, { timeout: 8_000 }).catch(() => null);

    const collect = async (status: "PROCESS" | "FAIL" | "SUCCESS", open: () => Promise<void>) => {
      const firstResponsePromise = responseForStatus(status, 1);
      await open();
      let response = await firstResponsePromise;
      for (let pageIndex = 1; response && pageIndex <= 3; pageIndex += 1) {
        const payload = await response.json().catch(() => null);
        const records = taskListRecords(payload);
        for (const record of records) {
          const executionId = record.task_id === undefined ? "" : String(record.task_id);
          if (!targetIds.has(executionId)) continue;
          const progress = Number.isFinite(Number(record.progress)) ? Math.max(0, Math.min(100, Number(record.progress))) : status === "SUCCESS" ? 100 : undefined;
          const taskName = String(record.task_name ?? "").trim();
          const progressLabel = taskName || (status === "PROCESS" ? "心影正在生成" : status === "SUCCESS" ? "心影生成完成" : "心影生成失败");
          if (status === "SUCCESS") {
            outcomes.set(executionId, { status: "completed", platformExecutionId: executionId, progress: 100, progressLabel, message: "心影任务管理已确认生成完成" });
          } else if (status === "FAIL") {
            outcomes.set(executionId, { status: "failed", platformExecutionId: executionId, code: "PLATFORM_TASK_FAILED", progress, progressLabel, message: "心影任务管理显示生成失败" });
          } else {
            outcomes.set(executionId, { status: "running", platformExecutionId: executionId, progress, progressLabel, message: progress === undefined ? "心影任务仍在生成" : `心影任务正在生成：${progress}%` });
          }
        }
        const data = payload && typeof payload === "object" && (payload as Record<string, unknown>).data;
        const pageInfo = data && typeof data === "object" ? (data as Record<string, unknown>).page_info as Record<string, unknown> | undefined : undefined;
        const totalPage = Number(pageInfo?.total_page ?? 1);
        if (pageIndex >= totalPage || pageIndex >= 3 || [...targetIds].every((id) => outcomes.has(id))) break;
        const nextResponsePromise = responseForStatus(status, pageIndex + 1);
        await page.locator(".taskManagerContent").filter({ visible: true }).first().evaluate((element) => element.scrollTo({ top: element.scrollHeight })).catch(() => undefined);
        response = await nextResponsePromise;
      }
    };

    await collect("PROCESS", () => clickDom(taskButton));
    await page.waitForTimeout(120);
    for (const [status, label] of [["FAIL", "\u5931\u8d25\u4efb\u52a1"], ["SUCCESS", "\u5df2\u6210\u529f"]] as const) {
      const tab = page.getByText(label, { exact: true }).filter({ visible: true }).last();
      if ((await tab.count()) > 0) await collect(status, () => clickDom(tab));
    }
    if ((await page.locator(".taskManagerContent").filter({ visible: true }).count()) > 0) {
      await clickDom(taskButton).catch(() => undefined);
    }
    return outcomes;
  }

  async inspectRunningJob(job: Job): Promise<AdapterOutcome> {
    const ensured = await this.ensureGenerationPage(job);
    if (!(ensured instanceof Object) || !("locator" in ensured)) return ensured as AdapterOutcome;
    const page = ensured as Page;
    const taskRef = decodeChatTaskRef(job.platformTaskId);
    if (!taskRef) {
      return { status: "needs-human", checkpoint: { reason: "page-changed", message: "任务缺少可验证的心影对话定位标识，请在原网页模式确认结果" } };
    }
    const current = safeGenerationUrl(page.url());
    if (taskRef.sessionId !== "uninitialized" && current?.searchParams.get("sessionId") !== taskRef.sessionId) {
      return { status: "needs-human", checkpoint: { reason: "page-changed", message: "当前心影会话与任务记录不一致，已暂停状态判断" } };
    }
    const matched = await this.responseForTask(page, taskRef, job.promptSnapshot);
    if (!matched) return { status: "running", platformTaskId: job.platformTaskId ?? undefined, message: "心影任务已提交，等待返回结果" };
    const { response } = matched;
    const matchedTaskId = encodeChatTaskRef({ ...taskRef, userIndex: matched.userIndex });
    const text = (await response.innerText().catch(() => "")).trim();
    if (classifyGenerationCard(text, "", false) === "failed") {
      return { status: "failed", platformTaskId: matchedTaskId, code: "PLATFORM_TASK_FAILED", message: text || "心影显示任务失败" };
    }
    const result = response.locator(".content-item._video").first();
    if ((await result.count()) > 0) {
      const media = response.locator("video[src], source[src]").first();
      const discoveredUrl = (await media.count()) > 0 ? await media.getAttribute("src") : null;
      const posterUrl = await result.evaluate((card) => {
        const video = card.querySelector<HTMLVideoElement>("video");
        const background = getComputedStyle(card).backgroundImage || (card as HTMLElement).style.backgroundImage;
        return video?.poster || background.match(/url\(["']?(.*?)["']?\)/)?.[1] || "";
      });
      const outputUrl = originalPlatformVideoUrlFromPoster(posterUrl) ?? canonicalPlatformOutputUrl(discoveredUrl);
      let hasDownloadControl = false;
      for (const selector of this.selectors.generation.downloadButtons) {
        if ((await response.locator(selector).count()) > 0) {
          hasDownloadControl = true;
          break;
        }
      }
      const cardState = classifyGenerationCard(
        text,
        (await result.getAttribute("class")) ?? "",
        Boolean(outputUrl) || hasDownloadControl,
      );
      if (cardState === "failed") {
        return { status: "failed", platformTaskId: matchedTaskId, code: "PLATFORM_TASK_FAILED", message: text || "心影显示任务失败" };
      }
      if (cardState === "running") {
        return { status: "running", platformTaskId: matchedTaskId, message: text || "心影任务仍在运行" };
      }
      return {
        status: "completed",
        platformTaskId: matchedTaskId,
        ...(outputUrl && /^https?:\/\//.test(outputUrl) ? { outputUrl } : {}),
        message: "已在对应的心影对话回复中检测到视频结果",
      };
    }
    return { status: "running", platformTaskId: matchedTaskId, message: "心影任务仍在运行" };
  }

  private async loadAllConversationMessages(page: Page): Promise<number> {
    // Heart renders the composer before it hydrates the selected conversation.
    // Waiting here prevents a fast sync from treating a still-loading session
    // as an empty one and invalidating its previously synchronized results.
    await page.locator(".ContentChatListItem").first().waitFor({ state: "attached", timeout: 5_000 }).catch(() => undefined);
    let stableRounds = 0;
    for (let round = 0; round < 8 && stableRounds < 2; round += 1) {
      const before = await page.locator(".ContentChatListItem").count();
      await page.evaluate(() => {
        const candidates = Array.from(document.querySelectorAll<HTMLElement>(".ContentChatList, .content-chat-list, [class*='chatList'], [class*='chat-list']"));
        const scroller = candidates.find((element) => element.scrollHeight > element.clientHeight) ?? document.scrollingElement;
        scroller?.scrollTo({ top: 0 });
      });
      await page.waitForTimeout(180);
      const after = await page.locator(".ContentChatListItem").count();
      if (after === before) stableRounds += 1; else stableRounds = 0;
    }
    return page.locator(".ContentChatListItem").count();
  }

  private async collectCurrentConversationResults(
    page: Page,
    target: URL,
    project: Project,
    fallbackSessionId: string,
    results: Map<string, PlatformResult>,
  ): Promise<number> {
    const messageCount = await this.loadAllConversationMessages(page);
    const current = safeGenerationUrl(page.url());
    const sessionId = current?.searchParams.get("sessionId") ?? fallbackSessionId;
    const entries = await page.evaluate(() => {
      const users = Array.from(document.querySelectorAll<HTMLElement>(".ContentChatListItem.userChat"));
      return Array.from(document.querySelectorAll<HTMLElement>(".ContentChatListItem.agentChat")).flatMap((agent, agentIndex) =>
        Array.from(agent.querySelectorAll<HTMLElement>(".content-item._video")).map((card, videoIndex) => {
          const video = card.querySelector<HTMLVideoElement>("video");
          const sourceElement = card.querySelector<HTMLSourceElement>("source");
          const background = getComputedStyle(card).backgroundImage || card.style.backgroundImage;
          const poster = background.match(/url\(["']?(.*?)["']?\)/)?.[1] ?? "";
          const inferredPreviewVideo = poster.replace(/_cover\.(?:jpg|jpeg|png)(?:\?.*)?$/i, "_720p.mp4");
          return {
            agentIndex,
            videoIndex,
            source: video?.currentSrc || video?.src || sourceElement?.src || "",
            identitySource: video?.currentSrc || video?.src || sourceElement?.src || (inferredPreviewVideo !== poster ? inferredPreviewVideo : ""),
            poster: video?.poster || poster,
            prompt: (users[agentIndex]?.innerText ?? "").split("\n重新编辑")[0].trim(),
          };
        }).filter((item) => /^https:\/\//.test(item.source) || /^https:\/\//.test(item.poster)));
    });
    for (const { agentIndex, videoIndex, source, identitySource, poster, prompt } of entries) {
        const outputUrl = originalPlatformVideoUrlFromPoster(poster) ?? canonicalPlatformOutputUrl(source);
        if (!outputUrl) continue;
        const identity = crypto.createHash("sha256").update(`${project.platformProjectId}\n${sessionId}\n${agentIndex}\n${videoIndex}\n${identitySource.split("?")[0]}\n${(poster ?? "").split("?")[0]}`).digest("hex");
        const timestamp = new Date().toISOString();
        results.set(identity, {
          id: identity,
          projectId: project.id,
          platformProjectId: project.platformProjectId,
          platformTaskId: encodeChatTaskRef({ projectId: target.searchParams.get("projectId") ?? project.platformProjectId, sessionId, userIndex: agentIndex }),
          jobId: null,
          source: "personal",
          mediaKind: "video",
          name: path.basename(new URL(outputUrl).pathname) || `心影视频-${agentIndex + 1}.mp4`,
          prompt,
          outputUrl,
          previewUrl: poster && /^https:\/\//.test(poster) ? poster : null,
          outputPath: null,
          marked: false,
          available: true,
          createdAt: timestamp,
          lastSeenAt: timestamp,
        });
    }
    return messageCount;
  }

  async syncProjectMaterials(project: Project): Promise<PlatformResult[]> {
    const generationTarget = safeGenerationUrl(project.platformUrl);
    const remoteProjectId = generationTarget?.searchParams.get("projectId") || project.platformProjectId || "";
    if (!remoteProjectId) throw new AppError("GENERATION_PAGE_REQUIRED", "请先绑定心影项目，再同步项目全员素材");
    const page = await this.page();
    this.requireAuthenticatedPage(page);
    const syncedAt = new Date().toISOString();
    const materialResults = new Map<string, PlatformResult>();
    const completedKinds = new Set<PlatformResultMediaKind>();
    const activeRoutes = new Set<Promise<void>>();
    let genericFailure = false;
    const routePattern = "**/api/v2/materials/list";

    const processRoute = async (route: Route): Promise<void> => {
      const request = route.request();
      let payload: Record<string, unknown> = {};
      try {
        payload = recordValue(request.postDataJSON());
      } catch {
        // Let Heart handle an unknown request unchanged.
      }
      const kind = payload.material_type === "image" || payload.material_type === "video"
        ? payload.material_type as PlatformResultMediaKind
        : null;
      if (!kind || payload.project_id !== remoteProjectId) {
        await route.continue();
        return;
      }
      try {
        const firstResponse = await route.fetch();
        const firstBody = recordValue(await firstResponse.json());
        const firstData = recordValue(firstBody.data);
        if (Number(firstBody.code) !== 0 || !Array.isArray(firstData.items)) throw new Error("Heart material list rejected");
        const firstPageInfo = recordValue(firstData.page_info);
        const totalCount = Math.max(0, Number(firstPageInfo.total_count) || 0);
        const requestedPageSize = totalCount > 50 ? Math.min(200, totalCount) : Number(payload.page_size) || 50;
        let pagePayload = { ...payload, page_size: requestedPageSize };
        let pages: Array<Array<Record<string, unknown>>>;
        let totalPages: number;
        if (totalCount > 50) {
          const response = await route.fetch({
            postData: JSON.stringify({ ...pagePayload, page_index: 1 }),
          });
          const body = recordValue(await response.json());
          const data = recordValue(body.data);
          if (Number(body.code) !== 0 || !Array.isArray(data.items)) throw new Error("Heart material batch rejected");
          pages = [data.items.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))];
          totalPages = Math.max(1, Math.min(500, Number(recordValue(data.page_info).total_page) || 1));
        } else {
          pages = [firstData.items.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object"))];
          totalPages = Math.max(1, Math.min(500, Number(firstPageInfo.total_page) || 1));
        }
        for (let pageIndex = 2; pageIndex <= totalPages; pageIndex += 1) {
          const response = await route.fetch({
            postData: JSON.stringify({ ...pagePayload, page_index: pageIndex }),
          });
          const body = recordValue(await response.json());
          const data = recordValue(body.data);
          if (Number(body.code) !== 0 || !Array.isArray(data.items)) throw new Error("Heart material page rejected");
          pages.push(data.items.filter((item): item is Record<string, unknown> => Boolean(item && typeof item === "object")));
        }
        let order = 0;
        for (const item of pages.flat()) {
          const result = platformMaterialResult(project, remoteProjectId, kind, item, syncedAt, order);
          order += 1;
          if (result) materialResults.set(result.id, result);
        }
        completedKinds.add(kind);
        await route.fulfill({ response: firstResponse });
      } catch {
        genericFailure = true;
        await route.continue().catch(() => undefined);
      }
    };
    const routeHandler = (route: Route): Promise<void> => {
      const task = processRoute(route).finally(() => activeRoutes.delete(task));
      activeRoutes.add(task);
      return task;
    };
    const waitForKind = async (kind: PlatformResultMediaKind): Promise<void> => {
      const deadline = Date.now() + 60_000;
      while (Date.now() < deadline && !completedKinds.has(kind) && !genericFailure) await page.waitForTimeout(100);
      if (!completedKinds.has(kind)) throw new AppError("PROJECT_MATERIAL_SYNC_FAILED", `心影没有返回项目${kind === "video" ? "视频" : "图片"}素材`);
    };

    await page.route(routePattern, routeHandler);
    try {
      const homeUrl = `${this.selectors.baseUrl.replace(/\/$/, "")}${this.selectors.projects.homePath}?projectId=${encodeURIComponent(remoteProjectId)}`;
      await page.goto(homeUrl, { waitUntil: "domcontentloaded", timeout: 30_000 });
      this.requireAuthenticatedPage(page);
      const assetIcon = page.locator(".icon-asset").filter({ visible: true }).first();
      await assetIcon.waitFor({ state: "visible", timeout: 20_000 });
      await clickDom(assetIcon.locator("xpath=.."));
      const originalTab = page.getByText("原始素材", { exact: true }).filter({ visible: true }).first();
      if ((await originalTab.count()) > 0) await clickDom(originalTab);
      const videoTab = page.getByText("视频素材", { exact: true }).filter({ visible: true }).first();
      await videoTab.waitFor({ state: "visible", timeout: 15_000 });
      await clickDom(videoTab);
      await waitForKind("video");
      const imageTab = page.getByText("图片素材", { exact: true }).filter({ visible: true }).first();
      await clickDom(imageTab);
      await waitForKind("image");
    } finally {
      while (activeRoutes.size) await Promise.allSettled([...activeRoutes]);
      await page.unroute(routePattern, routeHandler).catch(() => undefined);
    }
    return [...materialResults.values()].sort((left, right) => right.createdAt.localeCompare(left.createdAt));
  }

  async syncProjectResults(project: Project): Promise<PlatformResult[]> {
    const target = safeGenerationUrl(project.platformUrl);
    if (!target) throw new AppError("GENERATION_PAGE_REQUIRED", "请先绑定心影生成项目，再同步结果库");
    const page = await this.page();
    const targetProjectId = target.searchParams.get("projectId") ?? "";
    const targetSessionId = target.searchParams.get("sessionId") ?? "";
    if (!matchesGenerationTarget(page.url(), target)) {
      await page.goto(target.toString(), { waitUntil: "domcontentloaded", timeout: 30_000 });
    }
    this.requireAuthenticatedPage(page);
    const composer = await this.waitForVisible(page, this.selectors.generation.composer, 20_000);
    if (!composer) throw new AppError("GENERATION_PAGE_NOT_READY", "心影当前项目结果页未完成加载");
    const loaded = safeGenerationUrl(page.url());
    if (loaded?.searchParams.get("projectId") !== targetProjectId
      || (targetSessionId && loaded?.searchParams.get("sessionId") !== targetSessionId)) {
      throw new AppError("GENERATION_SESSION_NOT_FOUND", "已进入心影项目，但绑定的对话没有正确加载，请重新选择该对话");
    }
    await page.keyboard.press("Escape").catch(() => undefined);
    const results = new Map<string, PlatformResult>();
    const processed = new Set<string>();
    const initialSessionId = loaded?.searchParams.get("sessionId");
    if (initialSessionId) {
      const messageCount = await this.collectCurrentConversationResults(page, target, project, initialSessionId, results);
      if (targetSessionId && messageCount === 0) {
        throw new AppError("GENERATION_CONVERSATION_NOT_READY", "心影已进入绑定对话，但会话内容仍未加载，请稍后重试同步");
      }
      processed.add(initialSessionId);
    }
    // A selected Heart conversation is an exact binding. Do not walk the
    // sidebar and mix older conversations back into the current result view.
    const withFavorites = async () => attachPlatformFavorites([...results.values()], await readPlatformFavoriteVideos(page, targetProjectId));
    if (targetSessionId) return withFavorites();
    const sessionRows = page.locator(".session-panel .session");
    const sessionScroller = page.locator(".session-panel .session-scrollbar .el-scrollbar__wrap").first();
    let stableRounds = 0;
    let previousCount = -1;
    for (let round = 0; round < 30 && stableRounds < 3; round += 1) {
      const count = await sessionRows.count();
      if ((await sessionScroller.count()) > 0) await sessionScroller.evaluate((element) => element.scrollTo({ top: element.scrollHeight }));
      else if (count > 0) await sessionRows.last().scrollIntoViewIfNeeded().catch(() => undefined);
      await page.waitForTimeout(180);
      const nextCount = await sessionRows.count();
      if (nextCount === previousCount) stableRounds += 1; else stableRounds = 0;
      previousCount = nextCount;
    }
    const sessionCount = Math.min(await sessionRows.count(), 300);
    for (let index = 0; index < sessionCount; index += 1) {
      const row = sessionRows.nth(index);
      await row.scrollIntoViewIfNeeded().catch(() => undefined);
      await clickDom(row);
      await page.waitForTimeout(650);
      const sessionId = safeGenerationUrl(page.url())?.searchParams.get("sessionId") ?? `sidebar-${index}`;
      if (processed.has(sessionId)) continue;
      await this.collectCurrentConversationResults(page, target, project, sessionId, results);
      processed.add(sessionId);
    }
    return withFavorites();
  }

  async downloadVisibleResult(job: Job): Promise<string> {
    const ensured = await this.ensureGenerationPage(job);
    if (!(ensured instanceof Object) || !("locator" in ensured)) throw new AppError("PLATFORM_NOT_READY", "心影页面尚未准备好下载结果");
    const page = ensured as Page;
    const taskRef = decodeChatTaskRef(job.platformTaskId);
    if (!taskRef) throw new AppError("TASK_REF_MISSING", "任务缺少对应的心影对话定位标识");
    const matched = await this.responseForTask(page, taskRef, job.promptSnapshot);
    if (!matched) throw new AppError("RESULT_NOT_FOUND", "找不到该任务对应的心影回复");
    const { response } = matched;
    let button: Locator | null = null;
    for (const selector of this.selectors.generation.downloadButtons) {
      const candidate = response.locator(selector).first();
      if ((await candidate.count()) > 0 && (await candidate.isVisible().catch(() => false))) {
        const actionable = candidate.locator("xpath=ancestor-or-self::*[self::button or self::a or @role='button' or contains(concat(' ', normalize-space(@class), ' '), ' btn-option ')][1]");
        button = (await actionable.count()) > 0 ? actionable : candidate;
        break;
      }
    }
    if (!button) throw new AppError("DOWNLOAD_BUTTON_NOT_FOUND", "找不到该心影结果卡片的下载按钮");
    if (this.captureDownload) {
      const capturePromise = this.captureDownload(job.id, 120_000);
      void capturePromise.catch(() => undefined);
      try {
        // 心影把结果操作栏放在内部滚动容器中；元素可能可见但位于
        // Playwright 计算的顶层视口之外。直接触发已定位节点自己的
        // click 仍会走心影原有的 Vue 处理器，并由 Electron 接管下载。
        await button.evaluate((element) => (element as HTMLElement).click());
      } catch (error) {
        this.cancelDownloadCapture?.(job.id, "未能触发心影下载按钮");
        await capturePromise.catch(() => undefined);
        throw new AppError("DOWNLOAD_CLICK_FAILED", error instanceof Error ? error.message : "未能触发心影下载按钮", error);
      }
      try {
        return await capturePromise;
      } catch (error) {
        throw new AppError("DOWNLOAD_FAILED", error instanceof Error ? error.message : "心影下载失败", error);
      }
    }
    const downloadPromise = page.waitForEvent("download", { timeout: 20_000 });
    await button.evaluate((element) => (element as HTMLElement).click());
    const download = await downloadPromise;
    const fileName = download.suggestedFilename().replace(/[<>:"/\\|?*]+/g, "-");
    const target = path.join(this.paths.outputsDir, `${job.id}-${fileName}`);
    await download.saveAs(target);
    return target;
  }

  async diagnosticSnapshot(): Promise<Record<string, unknown>> {
    const page = await this.page();
    return page.evaluate(() => {
      const visible = (element: Element) => {
        const style = getComputedStyle(element);
        const rect = element.getBoundingClientRect();
        return style.visibility !== "hidden" && style.display !== "none" && rect.width > 0 && rect.height > 0;
      };
      return {
        url: location.href,
        title: document.title,
        buttons: Array.from(document.querySelectorAll("button,[role='button']")).filter(visible).slice(0, 100).map((item) => item.textContent?.trim()).filter(Boolean),
        inputs: Array.from(document.querySelectorAll("input, textarea, [contenteditable='true']")).filter(visible).slice(0, 100).map((item) => ({
          tag: item.tagName.toLowerCase(),
          type: item.getAttribute("type"),
          placeholder: item.getAttribute("placeholder") ?? item.getAttribute("data-placeholder"),
          accept: item.getAttribute("accept"),
        })),
      };
    });
  }

  private async firstTextEntry(page: Page, texts: string[]): Promise<Locator | null> {
    for (const text of texts) {
      const locator = page.getByText(text, { exact: true }).filter({ visible: true }).last();
      if ((await locator.count()) > 0) return locator;
    }
    return null;
  }

  private selectorRecoveryIntent(selectors: string[]): { intent: string; action: PageRecoveryAction; roles?: string[] } | null {
    const same = (candidate: string[]): boolean => selectors === candidate
      || (selectors.length === candidate.length && selectors.every((selector, index) => selector === candidate[index]));
    if (same(this.selectors.projects.selectorTrigger)) return { intent: "打开当前空间与项目选择器", action: "click", roles: ["button", "combobox"] };
    if (same(this.selectors.projects.selectorPanel)) return { intent: "定位已经打开的空间与项目选择面板", action: "observe", roles: ["dialog", "menu", "listbox"] };
    if (same(this.selectors.projects.newProjectDialog)) return { intent: "定位新建项目表单弹层", action: "observe", roles: ["dialog"] };
    if (same(this.selectors.generation.composer)) return { intent: "定位心影内容生成工作台的提示词与素材编辑区域", action: "observe", roles: ["textbox"] };
    if (same(this.selectors.generation.prompt)) return { intent: "定位用于填写视频生成提示词的编辑框", action: "observe", roles: ["textbox"] };
    if (same(this.selectors.generation.modelToggle)) return { intent: "打开视频生成模型选择器", action: "click", roles: ["button", "combobox"] };
    if (same(this.selectors.generation.modelDialog)) return { intent: "定位已经打开的视频生成模型选择面板", action: "observe", roles: ["dialog", "listbox"] };
    if (same(this.selectors.generation.parameterToggle)) return { intent: "打开视频比例、分辨率和时长参数设置", action: "click", roles: ["button", "combobox"] };
    if (same(this.selectors.generation.parameterPopover)) return { intent: "定位已经打开的视频生成参数面板", action: "observe", roles: ["dialog", "menu", "listbox"] };
    if (same(this.selectors.generation.advancedToggle)) return { intent: "打开 Seedance 高级配置", action: "click", roles: ["button"] };
    if (same(this.selectors.generation.advancedPopover)) return { intent: "定位已经打开的 Seedance 高级配置面板", action: "observe", roles: ["dialog", "menu"] };
    if (same(this.selectors.generation.portraitEntry)) return { intent: "打开心影认证虚拟人像选择器", action: "click", roles: ["button", "link"] };
    if (same(this.selectors.generation.portraitDialog)) return { intent: "定位已经打开的心影认证虚拟人像选择器", action: "observe", roles: ["dialog"] };
    if (same(this.selectors.generation.submitButtons)) return { intent: "提交当前提示词、素材和参数并开始本次心影生成", action: "click", roles: ["button"] };
    if (same(this.selectors.portrait.dialog)) return { intent: "定位已经打开的新建虚拟人像表单", action: "observe", roles: ["dialog"] };
    if (same(this.selectors.portrait.submitButtons)) return { intent: "提交当前虚拟人像授权表单", action: "click", roles: ["button"] };
    return null;
  }

  private async recoverPageControl(
    page: Page,
    intent: string,
    action: PageRecoveryAction,
    allowedRoles?: readonly string[],
  ): Promise<Locator | null> {
    const shell = await pageShellFingerprintFor(page);
    const cached = this.recoveryPaths.preferred(shell, intent, action);
    if (cached) {
      const locator = locatorFromDescriptor(page, cached);
      if (await validateRecoveredControl(locator, action)) return locator;
      this.recoveryPaths.forget(shell, intent, action);
    }

    const advisor = this.pageRecoveryAdvisor?.();
    if (!advisor) return null;
    const budget = this.pageRecoveryBudgets.get(page);
    const current = budget?.shell === shell ? budget : { shell, calls: 0 };
    if (current.calls >= 3) return null;
    current.calls += 1;
    this.pageRecoveryBudgets.set(page, current);

    const snapshot = await capturePageControlSnapshot(page).catch(() => null);
    if (!snapshot?.candidates.length) return null;
    const candidates = allowedRoles?.length
      ? snapshot.candidates.filter((candidate) => allowedRoles.includes(candidate.role))
      : snapshot.candidates;
    if (!candidates.length) return null;
    const request = {
      route: snapshot.route,
      title: snapshot.title,
      intent,
      action,
      candidates,
    } as const;
    const decision = await advisor.choose(request).catch(() => null);
    if (!decision) return null;
    const candidate = acceptedPageRecoveryCandidate(request, decision);
    if (!candidate) return null;
    const locator = locatorFromSnapshot(page, snapshot, candidate.id);
    if (!(await validateRecoveredControl(locator, action))) return null;
    const descriptor = snapshot.candidates.find((item) => item.id === candidate.id)?.locator;
    if (descriptor && decision.confidence >= 0.92) this.recoveryPaths.remember(shell, intent, action, descriptor);
    return locator;
  }

  private async findVisibleWithRecovery(
    page: Page,
    selectors: string[],
    intent: string,
    action: PageRecoveryAction,
    allowedRoles?: readonly string[],
  ): Promise<Locator | null> {
    return await firstVisible(page, selectors) ?? this.recoverPageControl(page, intent, action, allowedRoles);
  }

  private async waitForTextEntry(page: Page, texts: string[], timeout: number): Promise<Locator | null> {
    const startedAt = Date.now();
    const firstWait = Math.min(timeout, 1_200);
    const deterministic = await waitForExactText(page, texts, firstWait);
    if (deterministic) return deterministic;
    const recovered = await this.recoverPageControl(
      page,
      `点击与以下入口含义相同的控件：${texts.join(" / ")}`,
      "click",
      ["button", "link", "menuitem", "tab"],
    );
    if (recovered) return recovered;
    const remaining = timeout - (Date.now() - startedAt);
    return remaining > 0 ? waitForExactText(page, texts, remaining) : null;
  }

  private async waitForVisible(page: Page, selectors: string[], timeout: number, checkAccess?: () => Promise<void>): Promise<Locator | null> {
    const recovery = this.selectorRecoveryIntent(selectors);
    if (!recovery) return waitForFirstVisible(page, selectors, timeout, checkAccess);
    const startedAt = Date.now();
    // A selected conversation may still be loading its permissions. Observe
    // native controls/toasts before spending an advisor call on a denied page.
    const firstWait = checkAccess ? timeout : Math.min(timeout, 1_200);
    const deterministic = await waitForFirstVisible(page, selectors, firstWait, checkAccess);
    if (deterministic) return deterministic;
    await checkAccess?.();
    const recovered = await this.recoverPageControl(page, recovery.intent, recovery.action, recovery.roles);
    await checkAccess?.();
    if (recovered) return recovered;
    const remaining = timeout - (Date.now() - startedAt);
    return remaining > 0 ? waitForFirstVisible(page, selectors, remaining, checkAccess) : null;
  }

  private async choosePortraitOption(page: Page, row: Locator, index: number, value: string): Promise<boolean> {
    const input = row.locator("input[role='combobox']").nth(index);
    if ((await input.count()) === 0) return false;
    for (let attempt = 0; attempt < 2; attempt += 1) {
      const currentValue = (await input.inputValue()).trim();
      if (portraitOptionIsSelected(currentValue, value)) return true;
      await input.click({ force: true, timeout: 1_500 }).catch(() => undefined);
      const control = await input.getAttribute("aria-controls");
      let options = control ? page.locator(`[id="${control}"] [role="option"]`) : page.locator("[role='option']:visible");
      const optionsDeadline = Date.now() + 1_200;
      while (Date.now() < optionsDeadline && (await options.count()) === 0) {
        // Element Plus may mount the dropdown in a body-level portal after aria-controls is assigned.
        // In that transient state, use only currently visible options from the open dropdown.
        options = page.locator("[role='option']:visible");
        if ((await options.count()) > 0) break;
        await page.waitForTimeout(100);
      }
      const candidates = await options.evaluateAll((elements) => elements.map((element) => ({
        value: (element.textContent ?? "").trim(),
        disabled: element.getAttribute("aria-disabled") === "true" || element.classList.contains("is-disabled"),
      })));
      const selectedValue = resolvePortraitOptionValue(candidates, value);
      const selectedIndex = selectedValue ? candidates.findIndex((candidate) => candidate.value === selectedValue && !candidate.disabled) : -1;
      if (selectedIndex >= 0 && selectedValue) {
        // Element Plus 会在滚动时重建 option 节点，不持有旧节点；
        // 每次点击前按文字重新定位，避免 locator.evaluate 等待失效节点 30 秒。
        const option = page.getByRole("option", { name: selectedValue, exact: true }).filter({ visible: true }).last();
        await option.scrollIntoViewIfNeeded({ timeout: 1_000 }).catch(() => undefined);
        await option.click({ force: true, timeout: 1_500 }).catch(() => undefined);
      }
      const deadline = Date.now() + 1_500;
      while (Date.now() < deadline) {
        const chosenValue = (await input.inputValue()).trim();
        if (portraitOptionIsSelected(chosenValue, value)) return true;
        await page.waitForTimeout(50);
      }
      await page.keyboard.press("Escape").catch(() => undefined);
    }
    return false;
  }

  private async setPortraitScope(dialog: Locator, text: string, requested: boolean): Promise<boolean> {
    const label = dialog.locator("label.p-checkbox").filter({ hasText: text }).first();
    if ((await label.count()) === 0) return false;
    const indicator = label.locator(".checkbox-input");
    const checked = ((await indicator.getAttribute("class")) ?? "").includes("is-checked");
    if (checked !== requested) await clickDom(indicator);
    return (((await indicator.getAttribute("class")) ?? "").includes("is-checked")) === requested;
  }

  private async userForTask(page: Page, ref: ChatTaskRef, promptSnapshot: string): Promise<{ user: Locator; userIndex: number } | null> {
    const users = await firstCollection(page, this.selectors.generation.userMessages);
    if (!users) return null;
    const count = await users.count();
    const normalizedSnapshot = normalizePromptLabels(promptSnapshot);
    const matchesSnapshot = (text: string) => text.includes(promptSnapshot)
      || (Boolean(normalizedSnapshot) && normalizePromptLabels(text).includes(normalizedSnapshot));
    if (count > ref.userIndex) {
      const indexed = users.nth(ref.userIndex);
      const indexedText = (await indexed.innerText().catch(() => "")).trim();
      if (!promptSnapshot || matchesSnapshot(indexedText)) return { user: indexed, userIndex: ref.userIndex };
    }
    if (!promptSnapshot) return null;
    for (let index = count - 1; index >= 0; index -= 1) {
      const candidate = users.nth(index);
      const text = (await candidate.innerText().catch(() => "")).trim();
      if (matchesSnapshot(text)) return { user: candidate, userIndex: index };
    }
    return null;
  }

  private async responseForTask(page: Page, ref: ChatTaskRef, promptSnapshot: string): Promise<MatchedChatResponse | null> {
    const matched = await this.userForTask(page, ref, promptSnapshot);
    if (!matched) return null;
    const { user, userIndex } = matched;
    const response = user.locator("xpath=following-sibling::*[1][contains(concat(' ', normalize-space(@class), ' '), ' agentChat ')]");
    return (await response.count()) > 0 ? { response, userIndex } : null;
  }

  private async visibleTaskId(page: Page): Promise<string | undefined> {
    for (const attribute of this.selectors.generation.taskIdAttributes) {
      const locator = page.locator(`[${attribute}]`).filter({ visible: true }).last();
      if ((await locator.count()) > 0) {
        const value = await locator.getAttribute(attribute);
        if (value) return value;
      }
    }
    return undefined;
  }
}

export const adapterInternals = {
  encodeChatTaskRef,
  decodeChatTaskRef,
  encodePendingTaskRef,
  decodePendingTaskRef,
  safeGenerationUrl,
  matchesGenerationTarget,
  explicitParameterValue,
  durationMatchesSummary,
  parseSelectedPortraitCount,
  canonicalPlatformMaterialLabel,
  remapPromptLabels,
  normalizePromptLabels,
  normalizeReusablePrompt,
  classifyPortraitCardText,
  classifyGenerationCard,
  extractBaseTaskId,
  taskListRecords,
  platformPortraitIdentity,
  platformPortraitCardMatches,
  platformWorkspaceIdentity,
  platformProjectIdentity,
  platformConversationsFromApi,
  platformCatalogFromApi,
  platformMaterialResult,
  configurablePortraitOptions,
  resolvePortraitOptionValue,
  portraitOptionIsSelected,
  platformMutationResult,
  matchSyncedPlatformPortraitApiRecord,
  submittedPortraitIds,
  submittedPortraitId,
  platformPortraitApiRecords,
  matchPlatformPortraitApiRecord,
  matchStagedPortraitApiRecord,
  platformPortraitPendingTotal,
};
