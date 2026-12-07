// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot } from "react-dom/client";
import { expect, it, vi } from "vitest";
import { ReferenceBoard } from "../src/renderer/components/ReferenceBoard";
import type { PlatformPortrait, ReferenceAsset, XinyingApi } from "../src/shared/contracts";

it("keeps video manual authorization while images use the official automatic audit", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.xinying = { references: { mediaUrl: (file: string) => file } } as XinyingApi;
  const host = document.createElement("div"), root = createRoot(host), authorize = vi.fn();
  document.body.append(host);
  const assets = ["image/png", "video/mp4", "audio/wav"].map((mimeType, index) => ({ id: String(index), name: String(index), filePath: `/fixture/${index}`, mimeType, role: "other", position: index }) as ReferenceAsset);
  try {
    act(() => root.render(createElement(ReferenceBoard, { assets, portraits: [], materialOrder: assets.map(asset => `reference:${asset.id}`), nativeImageAudit: true,
      onAdd: vi.fn(), onBatchReplace: vi.fn(), onReorder: vi.fn(), onRole: vi.fn(), onReplace: vi.fn(), onAuthorize: authorize, onRemove: vi.fn(), onRemovePortrait: vi.fn(), authorizationStates: {} })));
    const buttons = host.querySelectorAll<HTMLButtonElement>(".authorize-reference-button");
    expect(buttons[0].disabled).toBe(true);
    expect(buttons[0].textContent).toContain("官方自动审核");
    expect(buttons[1].disabled).toBe(false);
    expect(buttons[1].textContent).toBe("授权为虚拟人像");
    act(() => buttons[1].click());
    expect(authorize).toHaveBeenCalledExactlyOnceWith(assets[1]);
    expect(buttons[2].disabled).toBe(true);
  } finally { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it.each([true, false])("native image references never ask for video portrait registration (saved audit=%s)", nativeImageAudit => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.xinying = { references: { mediaUrl: (file: string) => file } } as XinyingApi;
  const host = document.createElement("div"), root = createRoot(host), authorize = vi.fn();
  document.body.append(host);
  const assets = [{ id: "person", name: "人物.png", filePath: "/fixture/person.png", mimeType: "image/png", role: "character", position: 0 } as ReferenceAsset];
  try {
    act(() => root.render(createElement(ReferenceBoard, { assets, portraits: [], materialOrder: ["reference:person"], nativeImageAudit, imageGeneration: true,
      onAdd: vi.fn(), onBatchReplace: vi.fn(), onReorder: vi.fn(), onRole: vi.fn(), onReplace: vi.fn(), onAuthorize: authorize, onRemove: vi.fn(), onRemovePortrait: vi.fn(), authorizationStates: {} })));
    const button = host.querySelector<HTMLButtonElement>(".authorize-reference-button")!;
    expect(button.disabled).toBe(true); expect(button.textContent).toBe("图片参考 · 官方审核");
    expect(button.title).toContain("无需先注册视频角色库"); expect(button.title).toContain("官方内容审核仍会生效");
    act(() => button.click()); expect(authorize).not.toHaveBeenCalled();
  } finally { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});

it("describes exact MCP binding for mixed local and authorized references, not obsolete webpage sorting", () => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  window.xinying = { references: { mediaUrl: (file: string) => file } } as XinyingApi;
  const host = document.createElement("div"), root = createRoot(host);
  document.body.append(host);
  const assets = [{ id: "local", name: "场景.png", filePath: "/fixture/scene.png", mimeType: "image/png", role: "scene", position: 0 } as ReferenceAsset];
  const portraits = ["first", "last"].map(id => ({ id, displayName: id, mediaKind: "image", previewUrl: `/fixture/${id}.png` } as PlatformPortrait));
  const onReorder = vi.fn();
  try {
    act(() => root.render(createElement(ReferenceBoard, { assets, portraits, materialOrder: ["portrait:last", "reference:local", "portrait:first"], nativeImageAudit: true,
      onAdd: vi.fn(), onBatchReplace: vi.fn(), onReorder, onRole: vi.fn(), onReplace: vi.fn(), onAuthorize: vi.fn(), onRemove: vi.fn(), onRemovePortrait: vi.fn(), authorizationStates: {} })));
    expect([...host.querySelectorAll(".reference-meta strong")].map(item => item.textContent)).toEqual(["last", "场景.png", "first"]);
    expect([...host.querySelectorAll(".reference-index")].map(item => item.textContent)).toEqual(["@图1", "@图2", "@图3"]);
    expect(host.textContent).toContain("官方 MCP");
    expect(host.textContent).not.toMatch(/官方排序|无法手动控制|读取心影实际顺序|自动换算提示词/);
    expect(onReorder).not.toHaveBeenCalled();
  } finally { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); }
});
