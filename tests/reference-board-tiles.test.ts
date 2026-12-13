// @vitest-environment jsdom
import { act, createElement as h, type ComponentProps } from "react";
import { createRoot, type Root } from "react-dom/client";
import fs from "node:fs";
import path from "node:path";
import postcss from "postcss";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { ReferenceBoard } from "../src/renderer/components/ReferenceBoard";
import { assignMediaLabels } from "../src/shared/media";
import type { PlatformPortrait, ReferenceAsset, ReferenceRole, XinyingApi } from "../src/shared/contracts";

type Props = ComponentProps<typeof ReferenceBoard>;
const asset = (id: string, mimeType: string): ReferenceAsset => ({ id, projectId: "project-a", sourceSharedMediaId: null, name: `${id}.${mimeType.split("/")[1]}`,
  filePath: `C:\\fixture\\${id}`, mimeType, fileSize: 42, position: 0, role: "other", sha256: "a".repeat(64), createdAt: "" });
const portrait = (id: string, mediaKind: PlatformPortrait["mediaKind"]): PlatformPortrait => ({ id, displayName: `${id}角色`, previewUrl: `https://fixture.invalid/${id}.png`,
  platformAssetId: `official-${id}`, workspaceId: "workspace-a", ownerType: "personal", mediaKind, sortOrder: 0, deleteSortOrder: null, canDelete: true, available: true, lastSeenAt: "" });
let host: HTMLDivElement, root: Root, props: Props;
const callbacks = { onAdd: vi.fn(), onBatchReplace: vi.fn(), onReorder: vi.fn(), onRole: vi.fn(), onReplace: vi.fn(), onAuthorize: vi.fn(), onRemove: vi.fn(), onRemovePortrait: vi.fn() };
const render = (patch: Partial<Props> = {}) => act(() => root.render(h(ReferenceBoard, { ...props, ...patch })));
const cards = () => [...host.querySelectorAll<HTMLElement>(".reference-card")];
const labels = () => [...host.querySelectorAll(".reference-index")].map(item => item.textContent);
const defaultText = (element: Element) => {
  const copy = element.cloneNode(true) as Element;
  for (const details of copy.querySelectorAll("details:not([open])")) {
    const summary = details.querySelector(":scope > summary"); details.replaceChildren(...(summary ? [summary] : []));
  }
  return copy.textContent;
};
const namedButton = (element: Element, text: RegExp) => [...element.querySelectorAll<HTMLButtonElement>("button")].find(button => text.test(`${button.title} ${button.getAttribute("aria-label")} ${button.textContent}`))!;

beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  vi.stubGlobal("fetch", vi.fn(() => { throw Error("Reference tile display tests cannot upload, authorize or generate"); }));
  window.xinying = { references: { mediaUrl: (file: string) => `xinying-media://fixture/${encodeURIComponent(file)}` } } as unknown as XinyingApi;
  vi.spyOn(HTMLMediaElement.prototype, "pause").mockImplementation(() => undefined);
  vi.spyOn(HTMLMediaElement.prototype, "load").mockImplementation(() => undefined);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  for (const callback of Object.values(callbacks)) callback.mockReset();
  const assets = [asset("image-a", "image/png"), asset("video-a", "video/mp4"), asset("audio-a", "audio/wav"), asset("image-b", "image/png"), asset("video-b", "video/mp4"), asset("audio-b", "audio/wav")];
  assets[1].videoAuthorization = { status: "authorizing", message: "后台正在自动审核视频", jobId: "authorization-job" };
  props = { ...callbacks, assets, portraits: [portrait("portrait-image", "image"), portrait("portrait-video", "video")],
    materialOrder: ["reference:image-a", "reference:video-a", "reference:audio-a", "portrait:portrait-image", "reference:image-b", "reference:video-b", "portrait:portrait-video", "reference:audio-b"],
    authorizationStates: { "image-a": { status: "authorizing", message: "后台审核状态必须保持" } }, nativeImageAudit: true, presentation: "tiles" };
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.restoreAllMocks(); vi.unstubAllGlobals(); });

describe("reference tiles display labels only; submission labels are unchanged", () => {
  it("numbers each media type independently in the exact mixed material order, including existing portraits", () => {
    render();
    expect(labels()).toEqual(["@图1", "@视频1", "@音频1", "@图2", "@图3", "@视频2", "@视频3", "@音频2"]);
    expect(assignMediaLabels(["image", "video", "audio", "image", "image", "video", "video", "audio"])).toEqual(["@图1", "@视频1", "@音频1", "@图2", "@图3", "@视频2", "@视频3", "@音频2"]);
    expect(callbacks.onReorder).not.toHaveBeenCalled();
  });

  it("relabels the reordered view without mutating assets, portrait identity or stored material keys", () => {
    const before = structuredClone({ assets: props.assets, portraits: props.portraits, materialOrder: props.materialOrder }); render();
    const materialOrder = ["portrait:portrait-video", "reference:image-b", "reference:audio-b", "reference:video-a", "portrait:portrait-image", "reference:image-a", "reference:audio-a", "reference:video-b"];
    render({ materialOrder });
    expect(labels()).toEqual(["@视频1", "@图1", "@音频1", "@视频2", "@图2", "@图3", "@音频2", "@视频3"]);
    expect(props.assets).toEqual(before.assets); expect(props.portraits).toEqual(before.portraits); expect(props.materialOrder).toEqual(before.materialOrder);
    expect(callbacks.onReorder).not.toHaveBeenCalled(); expect(callbacks.onAuthorize).not.toHaveBeenCalled();
  });
});

describe("clean reference tiles retain their original actions and authorization data", () => {
  it("keeps filenames outside the square previews and hides default authorization, role and helper text", () => {
    render(); expect(cards()).toHaveLength(props.materialOrder.length);
    for (const card of cards()) {
      const preview = card.querySelector(".reference-preview")!;
      expect(preview.querySelector(".reference-index")).not.toBeNull();
      expect(preview.querySelector(".drag-handle")).not.toBeNull();
      expect(preview.textContent).toMatch(/^@(图|视频|音频)[1-3]$/);
      const metadata = card.querySelector(".reference-tile-name")!;
      expect(preview.contains(metadata)).toBe(false); expect(metadata.textContent).toBeTruthy();
      expect(defaultText(card)).not.toMatch(/授权|审核|不可授权|无需重复上传|心影虚拟人像|音频参考/);
      for (const select of card.querySelectorAll("select")) expect(select.closest("details:not([open])")).not.toBeNull();
    }
    expect(host.querySelector(".platform-order-notice")).toBeNull();
    expect(callbacks.onAuthorize).not.toHaveBeenCalled(); expect(fetch).not.toHaveBeenCalled();
  });

  it("allows keyboard focus on grips, settings, replace and remove, keeping their callback IDs unchanged", () => {
    render(); const card = cards()[0];
    const grip = card.querySelector<HTMLButtonElement>(".drag-handle")!;
    const settings = card.querySelector<HTMLElement>("details > summary")!;
    const replace = namedButton(card, /替换/), remove = namedButton(card, /删除|移除/);
    for (const control of [grip, settings, replace, remove]) {
      expect(control).toBeTruthy(); expect(control.tabIndex).toBeGreaterThanOrEqual(0);
      act(() => control.focus()); expect(document.activeElement).toBe(control);
    }
    act(() => { (settings.parentElement as HTMLDetailsElement).open = true; });
    const role = card.querySelector<HTMLSelectElement>("select")!; expect(role).not.toBeNull();
    act(() => { role.value = "style" satisfies ReferenceRole; role.dispatchEvent(new Event("change", { bubbles: true })); });
    expect(callbacks.onRole).toHaveBeenCalledExactlyOnceWith("image-a", "style");
    act(() => replace.click()); expect(callbacks.onReplace).toHaveBeenCalledExactlyOnceWith("image-a");
    act(() => remove.click()); expect(callbacks.onRemove).toHaveBeenCalledExactlyOnceWith("image-a");
    const portraitCard = cards()[3]; act(() => namedButton(portraitCard, /删除|移除/).click());
    expect(callbacks.onRemovePortrait).toHaveBeenCalledExactlyOnceWith("portrait-image");
    expect(callbacks.onAuthorize).not.toHaveBeenCalled(); expect(callbacks.onReorder).not.toHaveBeenCalled();
  });

  it("does not initiate, cancel or rewrite automatic video authorization when displaying status changes", () => {
    const original = structuredClone(props.assets[1].videoAuthorization);
    render(); expect(props.assets[1].videoAuthorization).toEqual(original);
    for (const status of ["authorized", "failed", "needs-human"] as const) {
      const assets = props.assets.map(item => item.id === "video-a" ? { ...item, videoAuthorization: { ...original!, status, message: `后台${status}` } } : item);
      render({ assets });
      expect(defaultText(cards()[1])).not.toMatch(/授权|审核|后台/);
      expect([...cards()[1].querySelectorAll("button")].some(item => item.textContent?.includes("人物素材授权"))).toBe(false);
      expect(assets[1].videoAuthorization).toEqual({ ...original, status, message: `后台${status}` });
    }
    for (const callback of Object.values(callbacks)) expect(callback).not.toHaveBeenCalled();
    expect(fetch).not.toHaveBeenCalled();
  });

  it("keeps optional manual authorization inside settings only when that asset is not already using automatic audit", () => {
    render({ nativeImageAudit: false, authorizationStates: {} });
    const card = cards()[0], settings = card.querySelector<HTMLDetailsElement>("details")!;
    const authorize = namedButton(card, /人物素材授权/);
    expect(authorize).toBeTruthy(); expect(settings.open).toBe(false); expect(settings.contains(authorize)).toBe(true);
    expect(defaultText(card)).not.toContain("人物素材授权");
    act(() => { settings.open = true; authorize.click(); });
    expect(callbacks.onAuthorize).toHaveBeenCalledExactlyOnceWith(props.assets[0]);
    callbacks.onAuthorize.mockClear();
    render({ nativeImageAudit: false, imageGeneration: true, authorizationStates: {} });
    expect([...cards()[0].querySelectorAll("button")].some(item => item.textContent?.includes("人物素材授权"))).toBe(false);
    expect(callbacks.onAuthorize).not.toHaveBeenCalled();
  });

  it("retains explicit legacy authorization controls and numeric labels outside the new tiles presentation", () => {
    render({ presentation: undefined });
    expect(labels()).toEqual(["@图1", "@视频1", "@音频1", "@图2", "@图3", "@视频2", "@视频3", "@音频2"]);
    const imageAudit = cards()[0].querySelector<HTMLButtonElement>(".authorize-reference-button")!;
    expect(imageAudit.disabled).toBe(true); expect(imageAudit.textContent).toContain("官方自动审核");
    const videoAuthorize = cards()[5].querySelector<HTMLButtonElement>(".authorize-reference-button")!;
    expect(videoAuthorize.disabled).toBe(false); act(() => videoAuthorize.click());
    expect(callbacks.onAuthorize).toHaveBeenCalledExactlyOnceWith(props.assets[4]);
  });
});

describe("reference tile geometry and keyboard-safe hover actions", () => {
  const css = postcss.parse(fs.readFileSync(path.resolve("src/renderer/floating-manual-workbench.css"), "utf8"));
  const declaration = (selector: string, property: string) => {
    let value: string | undefined;
    css.walkRules(rule => { if (rule.selector === selector) rule.walkDecls(property, decl => { value = decl.value; }); });
    return value;
  };
  it("uses equal square sides, a separate ellipsized filename and a horizontal material strip", () => {
    const preview = '& .reference-card[data-presentation="tiles"] .reference-preview';
    expect(declaration(preview, "width")).toBe("104px"); expect(declaration(preview, "height")).toBe("104px");
    expect(declaration(preview, "aspect-ratio")).toBe("1");
    expect(declaration('& .reference-card[data-presentation="tiles"]', "flex-direction")).toBe("column");
    expect(declaration("& .reference-tile-name", "text-overflow")).toBe("ellipsis");
    expect(declaration("& :is(.reference-grid,.history-material-items)", "overflow-x")).toBe("auto");
  });

  it("keeps replace top-left, remove bottom-right and reveals hover tools when any tile control has keyboard focus", () => {
    expect(declaration("& .reference-tile-replace", "top")).toBe("5px");
    expect(declaration("& .reference-tile-replace", "left")).toBe("5px");
    expect(declaration("& .reference-tile-remove", "right")).toBe("5px");
    expect(declaration("& .reference-tile-remove", "bottom")).toBe("5px");
    expect(declaration("& .reference-tile-tools button", "pointer-events")).toBe("auto");
    const hidden = ':root[data-ui="liquid"][data-shell="suite"][data-design="floating"] .studio-page[data-layout="manual"] .reference-card[data-presentation="tiles"]:not(:hover):not(:focus-within) .reference-tile-tools button';
    expect(declaration(hidden, "opacity")).toBe("0"); expect(declaration(hidden, "pointer-events")).toBe("none");
    const focusRules: string[] = [];
    css.walkRules(rule => { if (rule.selector.includes(".reference-tile-tools button:focus-visible")) focusRules.push(rule.toString()); });
    expect(focusRules.join(" ")).toContain("outline: 2px solid var(--ui-accent)");
  });
});
