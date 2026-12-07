// @vitest-environment jsdom
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { beforeEach, afterEach, expect, it, vi } from "vitest";
import type { PlatformResult } from "../src/shared/contracts";
import { useResultMarks } from "../src/renderer/hooks/use-result-marks";

let root: Root, host: HTMLDivElement, state: ReturnType<typeof useResultMarks>;
const save = vi.fn(), changed = vi.fn();
const result = (id: string, marked = false) => ({ id, marked }) as PlatformResult;
function Fixture({ results }: { results: PlatformResult[] }) {
  state = useResultMarks(results, changed);
  return createElement("span", {}, state.error);
}
const render = (results = [result("a"), result("b")]) => act(() => root.render(createElement(Fixture, { results })));
beforeEach(() => {
  vi.stubGlobal("IS_REACT_ACT_ENVIRONMENT", true);
  host = document.createElement("div"); document.body.append(host); root = createRoot(host);
  save.mockReset(); changed.mockReset();
  (window as any).xinying = { results: { mark: save } };
});
afterEach(() => { act(() => root.unmount()); host.remove(); vi.unstubAllGlobals(); });

it("rolls back a failed single or batch mark and shows the save error", async () => {
  render(); save.mockRejectedValue(Error("磁盘不可写"));
  await act(async () => state.mark(["a"]));
  expect(state.overrides).toEqual({}); expect(state.error).toContain("磁盘不可写"); expect(changed).not.toHaveBeenCalled();
  await act(async () => state.mark(["a", "b"], true));
  expect(state.overrides).toEqual({}); expect(save).toHaveBeenLastCalledWith(["a", "b"], true);
});

it("keeps pending optimism across library refreshes and rejects duplicate per-item clicks", async () => {
  let finish!: (value: any) => void;
  save.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  render(); let pending!: Promise<void>;
  act(() => { pending = state.mark(["a"]); }); expect(state.overrides.a).toBe(true);
  render([result("a"), result("b", true)]); expect(state.overrides.a).toBe(true);
  await act(async () => state.mark(["a", "b"], false)); expect(save).toHaveBeenCalledOnce();
  const updates = [{ id: "a", marked: true, clipMarkersMs: [] }];
  await act(async () => { finish(updates); await pending; }); expect(changed).toHaveBeenCalledExactlyOnceWith(updates);
  render([result("a", true), result("b", true)]); expect(state.overrides).toEqual({});
});

it("uses the latest persisted value after failure, not an outdated optimistic rollback", async () => {
  let fail!: (value: Error) => void;
  save.mockImplementation(() => new Promise((_resolve, reject) => { fail = reject; }));
  render(); let pending!: Promise<void>;
  act(() => { pending = state.mark(["a"], true); });
  render([result("a", true)]);
  await act(async () => { fail(Error("请求失败")); await pending; });
  expect(state.overrides).toEqual({}); expect(state.error).toContain("请求失败");
});

it("does not update an unmounted page on late completion", async () => {
  let finish!: (value: any) => void;
  save.mockImplementation(() => new Promise(resolve => { finish = resolve; }));
  render(); let pending!: Promise<void>;
  act(() => { pending = state.mark(["a"], true); }); act(() => root.render(null));
  await act(async () => { finish([{ id: "a", marked: true }]); await pending; });
  expect(changed).not.toHaveBeenCalled();
});
