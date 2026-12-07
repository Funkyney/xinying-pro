// @vitest-environment jsdom
import fs from "node:fs";
import path from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import { ResultHistoryEditButton } from "../src/renderer/components/ResultHistoryEditButton";
import type { Project, ResultHistoryEditPreview, XinyingApi } from "../src/shared/contracts";

let root: Root, host: HTMLDivElement;
const preview = (warnings?: string[]) => ({ selectionId: "opaque-selection", entry: { prompt: "原始提示词", editWarnings: warnings } }) as ResultHistoryEditPreview;
const draft = { id: "independent-draft", prompt: "原始提示词" } as Project;
let prepare: ReturnType<typeof vi.fn>, copy: ReturnType<typeof vi.fn>, onEdited: ReturnType<typeof vi.fn>;
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  prepare = vi.fn(async () => preview()); copy = vi.fn(async () => draft); onEdited = vi.fn(async () => {});
  window.xinying = { results: { prepareHistoryEdit: prepare, copyHistoryEdit: copy } } as unknown as XinyingApi;
});
afterEach(async () => { await act(async () => root.unmount()); host.remove(); vi.unstubAllGlobals(); });
const render = async () => act(async () => root.render(createElement(ResultHistoryEditButton, { resultId: "project-asset", onEdited })));
const button = (name: string) => Array.from(host.querySelectorAll("button")).find(node => node.textContent === name)!;

it("offers re-edit for a project-wide result and only reads/copies a plan before navigating to the workbench", async () => {
  await render(); expect(host.textContent).toContain("生成前自行选择 MCP 对话");
  await act(async () => button("重新编辑").click());
  expect(prepare).toHaveBeenCalledExactlyOnceWith("project-asset"); expect(copy).toHaveBeenCalledExactlyOnceWith("opaque-selection", undefined);
  expect(onEdited).toHaveBeenCalledExactlyOnceWith(draft);
});
it("prevents rapid double clicks while the selected source is being read", async () => {
  let release!: (value: ResultHistoryEditPreview) => void;
  prepare.mockImplementation(() => new Promise(resolve => { release = resolve; }));
  await render(); const action = button("重新编辑");
  act(() => { action.click(); action.click(); });
  expect(prepare).toHaveBeenCalledTimes(1); expect(action.disabled).toBe(true); expect(copy).not.toHaveBeenCalled();
  await act(async () => release(preview())); expect(copy).toHaveBeenCalledTimes(1);
});
it("requires explicit review for missing legacy switches but does not ask to approve a generation", async () => {
  prepare.mockResolvedValue(preview(["旧记录未保存联网搜索；本次草稿设为开启（可修改）"]));
  await render(); await act(async () => button("重新编辑").click());
  expect(host.textContent).toContain("不会提交生成"); expect(host.textContent).toContain("本次草稿设为开启"); expect(copy).not.toHaveBeenCalled();
  await act(async () => button("确认并重新编辑").click());
  expect(copy).toHaveBeenCalledExactlyOnceWith("opaque-selection", true); expect(onEdited).toHaveBeenCalledExactlyOnceWith(draft);
});
it("canceling legacy review creates no draft and rereads the source on the next explicit action", async () => {
  prepare.mockResolvedValue(preview(["待核对开关"])); await render();
  await act(async () => button("重新编辑").click()); await act(async () => button("取消").click());
  expect(copy).not.toHaveBeenCalled(); await act(async () => button("重新编辑").click()); expect(prepare).toHaveBeenCalledTimes(2);
});
it("does not copy a late source after the result viewer was closed", async () => {
  let release!: (value: ResultHistoryEditPreview) => void;
  prepare.mockImplementation(() => new Promise(resolve => { release = resolve; }));
  await render(); act(() => button("重新编辑").click());
  await act(async () => root.render(null)); await act(async () => release(preview()));
  expect(copy).not.toHaveBeenCalled(); expect(onEdited).not.toHaveBeenCalled();
});
it("keeps the same opaque selection on an unknown copy reply instead of creating a new request", async () => {
  copy.mockRejectedValueOnce(Error("IPC reply lost")); await render();
  await act(async () => button("重新编辑").click()); expect(host.querySelector('[role="alert"]')?.textContent).toContain("IPC reply lost");
  await act(async () => button("重新编辑").click());
  expect(prepare).toHaveBeenCalledTimes(1); expect(copy).toHaveBeenCalledTimes(2);
  expect(copy.mock.calls[0]).toEqual(copy.mock.calls[1]);
});
it("does not create another draft when navigation needs a retry after copying succeeded", async () => {
  onEdited.mockRejectedValueOnce(Error("refresh interrupted")); await render();
  await act(async () => button("重新编辑").click()); await act(async () => button("重新编辑").click());
  expect(prepare).toHaveBeenCalledTimes(1); expect(copy).toHaveBeenCalledTimes(1); expect(onEdited).toHaveBeenCalledTimes(2);
});
it("exposes a recoverable read failure without classifying every project asset as uneditable", async () => {
  prepare.mockRejectedValueOnce(Error("官方未返回原参数")); await render();
  await act(async () => button("重新编辑").click());
  expect(host.textContent).toContain("官方未返回原参数"); expect(copy).not.toHaveBeenCalled();
  await act(async () => button("重新读取原信息").click()); expect(onEdited).toHaveBeenCalledExactlyOnceWith(draft);
});
it("wires official-material results of both sources to the new editor and removes the blanket project-library prohibition", () => {
  const source = fs.readFileSync(path.resolve("src/renderer/App.tsx"), "utf8");
  expect(source).toContain("viewer.officialMaterial ? <ResultHistoryEditButton");
  expect(source).not.toContain("项目素材库中的全员素材没有对应生成会话");
  expect(source).toContain("onHistoryEdited={async project =>");
});
