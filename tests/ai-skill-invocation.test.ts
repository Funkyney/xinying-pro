import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { EventEmitter } from "node:events";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { AiDirectorService } from "../src/main/ai/service";
import type { AiRuntime } from "../src/main/ai/runtime";
import type { AiToolServer } from "../src/main/ai/tool-server";
import { AI_MODEL } from "../src/shared/ai-contracts";

/** Synthetic packages and an in-memory RPC only. Preserve fixtures; no live API,
 * user Skill, script execution, installed profile, or platform call. */
describe("explicit per-turn Skill invocation and matching resource scope", () => {
  let root: string, database: XinyingDatabase, store: AiStore, service: AiDirectorService;
  let id: string, rpc: EventEmitter & { request: ReturnType<typeof vi.fn>; close(): void; waitForExit(): Promise<void> };
  let tools: AiToolServer, turn: number;
  const metadata = (name: string) => `---\nname: ${name}\ndescription: Synthetic ${name} instructions\nlicense: MIT\n---\nFixture content, never execute code.\n`;
  const install = (name: string, child?: string) => {
    const source = path.join(root, "sources", name);
    fs.mkdirSync(path.join(source, "references"), { recursive: true });
    fs.writeFileSync(path.join(source, "SKILL.md"), metadata(name));
    fs.writeFileSync(path.join(source, "references", "shared.md"), `REFERENCE ${name}`);
    if (child) {
      fs.mkdirSync(path.join(source, "skills", "camera"), { recursive: true });
      fs.writeFileSync(path.join(source, "skills", "camera", "SKILL.md"), metadata(child));
    }
    return service.skillManager.importDirectory(source);
  };
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-skill-invocation-"));
    database = new XinyingDatabase(path.join(root, "fixture.sqlite3"));
    store = new AiStore(database, { available: () => true, encrypt: value => value, decrypt: value => value });
    store.configure("https://fixture.invalid/v1", "synthetic-fixture-key");
    turn = 0;
    rpc = Object.assign(new EventEmitter(), {
      request: vi.fn(async (method: string, _params?: any) => {
        if (method === "model/list") return { data: [{ id: AI_MODEL }] };
        if (method === "thread/start") return { thread: { id: "fixture-thread" } };
        if (method === "thread/unsubscribe") {
          rpc.emit("notification", { method: "thread/closed", params: { threadId: _params.threadId } });
          return { status: "unsubscribed" };
        }
        if (method === "turn/start") return { turn: { id: `fixture-turn-${++turn}` } };
        return {};
      }),
      notify: vi.fn(), respond: vi.fn(), rejectRequest: vi.fn(),
      close() { this.emit("closed"); this.emit("processClosed"); },
      waitForExit: async () => {},
    });
    const runtime = { root: () => path.join(root, "private"), available: () => true, cwd: () => root, launch: () => rpc } as unknown as AiRuntime;
    service = new AiDirectorService(store, runtime, ((_url: string, _key: string, server: AiToolServer) => {
      tools = server; return { start: async () => ({ baseUrl: "http://127.0.0.1:1/v1", token: "fixture" }), close: vi.fn() };
    }) as any);
    id = store.create().conversation.id;
    install("seedance-20", "seedance-camera"); install("other-director", "other-camera");
    store.update(id, { skillName: "seedance-20", draft: "保留原稿" });
  });
  afterEach(async () => { await service.shutdown(); database.close(); vi.restoreAllMocks(); });
  const send = (text: string, skillName?: string | null) => service.send({ conversationId: id, text, ...(skillName !== undefined ? { skillName } : {}) });
  const started = () => rpc.request.mock.calls.filter(([method]) => method === "turn/start").at(-1)![1];
  const inputs = () => started().input.filter((entry: any) => entry.type === "skill");
  const complete = () => rpc.emit("notification", { method: "turn/completed", params: { threadId: "fixture-thread", turn: { id: `fixture-turn-${turn}`, status: "completed" } } });
  const read = async (file: string) => {
    const response = await tools.handle(new Request("http://127.0.0.1/mcp", {
      method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "read_file", arguments: { path: file } } }),
    }));
    return (await response.json() as any).result;
  };
  const assertNoDispatch = () => {
    expect(rpc.request).not.toHaveBeenCalled(); expect(store.get(id).messages).toEqual([]);
    expect(store.getConversation(id)).toMatchObject({ skillName: "seedance-20", draft: "保留原稿", workspace: null });
  };
  it("uses a leading explicit Skill instead of the saved default, without changing the saved selection or user text", async () => {
    const text = "$other-director\n请分析构图，不生成";
    await send(text);
    expect(inputs()).toEqual([{ type: "skill", name: "other-director", path: service.skillManager.get("other-director").path }]);
    expect(started()).toMatchObject({ model: AI_MODEL });
    expect(started().input[0].text.startsWith(text)).toBe(true);
    expect(started().input[0].text).not.toContain("$seedance-20");
    expect(store.get(id).messages[0].text).toBe(text); expect(store.getConversation(id).skillName).toBe("seedance-20");
    complete();
  });
  it("allows an explicit invocation when the dropdown is set to no Skill, without persisting a new default", async () => {
    store.update(id, { skillName: null }); await send("$other-director 请构思");
    expect(inputs().map((entry: any) => entry.name)).toEqual(["other-director"]);
    expect(store.getConversation(id).skillName).toBeNull(); complete();
  });
  it("does not let a stale missing dropdown selection prevent a valid explicit invocation", async () => {
    store.update(id, { skillName: "no-longer-installed" }); await send("$other-director 请构思");
    expect(inputs().map((entry: any) => entry.name)).toEqual(["other-director"]); complete();
  });
  it("resolves a nested Skill by its real metadata name and keeps its owning package references readable", async () => {
    await send("$seedance-camera 请设计运镜");
    const owner = service.skillManager.get("seedance-20");
    expect(inputs()).toEqual([{ type: "skill", name: "seedance-camera", path: path.join(path.dirname(owner.path), "skills/camera/SKILL.md") }]);
    const result = await read("references/shared.md");
    expect(result.isError).not.toBe(true); expect(JSON.parse(result.content[0].text).text).toBe("REFERENCE seedance-20");
    expect((await read(path.join(path.dirname(service.skillManager.get("other-director").path), "references/shared.md"))).isError).toBe(true);
    expect(store.getConversation(id).workspace).toBeNull(); complete();
  });
  it("keeps explicit invocation order, deduplicates names, and does not append the saved default", async () => {
    await send("$other-camera $other-director $other-camera\n整理镜头");
    expect(inputs().map((entry: any) => entry.name)).toEqual(["other-camera", "other-director"]);
    const reference = await read("references/shared.md");
    expect(JSON.parse(reference.content[0].text).text).toBe("REFERENCE other-director"); complete();
  });
  it("resolves a child's own relative resource before falling back to the complete package root", async () => {
    const source = path.join(root, "sources", "other-director");
    fs.mkdirSync(path.join(source, "skills/camera/references")); fs.writeFileSync(path.join(source, "skills/camera/references/shared.md"), "CHILD LOCAL REFERENCE");
    service.skillManager.importDirectory(source); await send("$other-camera 读取参考");
    const local = await read("references/shared.md"); expect(local.isError).not.toBe(true);
    expect(JSON.parse(local.content[0].text).text).toBe("CHILD LOCAL REFERENCE");
    const parent = await read("../../references/shared.md"); expect(parent.isError).not.toBe(true);
    expect(JSON.parse(parent.content[0].text).text).toBe("REFERENCE other-director"); complete();
  });
  it("requires an absolute path when explicitly selected parent and child both own the same relative resource", async () => {
    const source = path.join(root, "sources", "other-director");
    fs.mkdirSync(path.join(source, "skills/camera/references")); fs.writeFileSync(path.join(source, "skills/camera/references/shared.md"), "CHILD LOCAL REFERENCE");
    service.skillManager.importDirectory(source); await send("$other-camera $other-director 读取参考");
    const result = await read("references/shared.md"); expect(result.isError).toBe(true); expect(result.content[0].text).toContain("绝对路径"); complete();
  });
  it("grants only the explicitly named package roots and refuses ambiguous relative resources", async () => {
    install("unselected-fixture"); await send("$seedance-camera $other-camera 请协作");
    expect(inputs().map((entry: any) => entry.name)).toEqual(["seedance-camera", "other-camera"]);
    const ambiguous = await read("references/shared.md");
    expect(ambiguous.isError).toBe(true); expect(ambiguous.content[0].text).toContain("绝对路径");
    for (const name of ["seedance-20", "other-director"]) {
      const result = await read(path.join(path.dirname(service.skillManager.get(name).path), "references/shared.md"));
      expect(result.isError).not.toBe(true); expect(JSON.parse(result.content[0].text).text).toBe(`REFERENCE ${name}`);
    }
    expect((await read(service.skillManager.get("unselected-fixture").path)).isError).toBe(true); complete();
  });
  it.each(["$missing-fixture 请构思", "$missing-fixture $other-director 请构思"])("rejects an unknown explicit invocation before engine startup: %s", async text => {
    await expect(send(text)).rejects.toThrow("未安装"); assertNoDispatch();
  });
  it.each(["other-director", "other-camera"])("does not bypass a disabled package via $%s", async name => {
    service.skillManager.setEnabled("other-director", false);
    await expect(send(`$${name} 请构思`)).rejects.toThrow("停用"); assertNoDispatch();
  });
  it("rejects ambiguous nested names across installed packages instead of silently picking one", async () => {
    install("duplicate-fixture", "other-camera");
    await expect(send("$other-camera 请构思")).rejects.toThrow("重名"); assertNoDispatch();
  });
  it("rejects a damaged explicit root without falling back to the default", async () => {
    fs.writeFileSync(service.skillManager.get("other-director").path, "Intentionally broken fixture");
    await expect(send("$other-director 请构思")).rejects.toThrow(); assertNoDispatch();
  });
  it("keeps an exact installed root authoritative when another package has a same-named child", async () => {
    install("duplicate-fixture", "other-director"); await send("$other-director 请构思");
    expect(inputs()).toEqual([{ type: "skill", name: "other-director", path: service.skillManager.get("other-director").path }]); complete();
  });
  it("rejects a ninth distinct prefix instead of truncating the user's Skill list", async () => {
    await expect(send(Array.from({ length: 9 }, (_, index) => `$fixture-${index}`).join(" "))).rejects.toThrow("8个"); assertNoDispatch();
  });
  it("bounds duplicate prefix parsing without dispatching or changing the draft", async () => {
    await expect(send(Array(33).fill("$other-director").join(" "))).rejects.toThrow("过多"); assertNoDispatch();
  });
  it("does not let a nested invocation bypass its complete package's missing explicit references", async () => {
    const source = path.join(root, "sources", "other-director");
    fs.appendFileSync(path.join(source, "SKILL.md"), "\n[ref:missing-fixture]\n"); service.skillManager.importDirectory(source);
    await expect(send("$other-camera 请构思")).rejects.toThrow("缺失"); assertNoDispatch();
  });
  it.each(["$../other-director 请构思", "$other-director/../../x 请构思", "$ 请构思", `$${"a".repeat(81)} 请构思`])("does not treat a malformed leading directive as ordinary text: %s", async text => {
    await expect(send(text)).rejects.toThrow("技能"); assertNoDispatch();
  });
  it.each(["说明中的 $other-director 不是开头指令", "`$other-director` 是语法例子", "> $other-director\n这是引用", "```text\n$other-director\n```", "https://fixture.invalid/$other-director"])("does not activate a Skill from inline, quoted, code or URL data: %s", async text => {
    await send(text, null); expect(inputs()).toEqual([]); complete();
  });
  it("keeps the existing dropdown/default path when no explicit directive is present", async () => {
    await send("继续构思"); expect(inputs().map((entry: any) => entry.name)).toEqual(["seedance-20"]); complete();
  });
  it("reuses an unchanged automatic body without changing the full package resource scope or human message", async () => {
    await send("保持青蓝杯与固定构图"); complete();
    const threadId = store.getConversation(id).engineThreadId, text = "只调整蒸汽，不改杯子和机位";
    rpc.request.mockClear(); await send(text);
    expect(inputs()).toEqual([]);
    expect(started().input[0].text.startsWith(text)).toBe(true);
    expect(started().input[0].text).toContain("本轮继续使用本对话已完整加载的 Skill：seedance-20");
    expect(started().input[0].text).toContain("[skill:seedance-20]");
    expect(started().input[0].text).not.toContain("$seedance-20");
    expect(store.get(id).messages.at(-2)?.text).toBe(text);
    expect(store.getConversation(id)).toMatchObject({ engineThreadId: threadId, workspace: null, skillName: "seedance-20" });
    expect(rpc.request.mock.calls.map(([method]) => method)).toEqual(["turn/start"]);
    expect(JSON.parse((await read("references/shared.md")).content[0].text).text).toBe("REFERENCE seedance-20");
    expect((await read(path.join(path.dirname(service.skillManager.get("other-director").path), "references/shared.md"))).isError).toBe(true);
    complete();
  });
  it("honors an explicit reload of the same selected Skill, then resumes automatic reuse", async () => {
    await send("第一轮"); complete(); await send("$seedance-20 明确重新调用完整技能");
    expect(inputs().map((entry: any) => entry.name)).toEqual(["seedance-20"]); complete();
    await send("继续这一轮创作"); expect(inputs()).toEqual([]); complete();
  });
  it("hashes actual entry bytes instead of trusting an unchanged size or restored mtime", async () => {
    await send("第一轮"); complete();
    const entry = service.skillManager.get("seedance-20").path, before = fs.statSync(entry);
    const original = fs.readFileSync(entry, "utf8"), changed = original.replace("Fixture content", "Updated content");
    expect(Buffer.byteLength(changed)).toBe(before.size);
    fs.writeFileSync(entry, changed); fs.utimesSync(entry, before.atime, before.mtime);
    await send("继续使用当前技能"); expect(inputs().map((item: any) => item.name)).toEqual(["seedance-20"]); complete();
    await send("同一新版继续"); expect(inputs()).toEqual([]); complete();
  });
  it.each(["item/started", "item/completed"])("reloads after %s compaction, including an idle engine event", async method => {
    await send("第一轮"); complete();
    rpc.emit("notification", { method, params: { threadId: "fixture-thread", turnId: "native-idle-compaction", item: { type: "contextCompaction" } } });
    await send("压缩后继续"); expect(inputs().map((entry: any) => entry.name)).toEqual(["seedance-20"]); complete();
    await send("完整正文已重载后继续"); expect(inputs()).toEqual([]); complete();
  });
  it("does not let an early compaction notification be overwritten by the turn/start receipt", async () => {
    await send("第一轮"); complete();
    const original = rpc.request.getMockImplementation()!;
    rpc.request.mockImplementation(async (method, params) => {
      const result = await original(method, params);
      if (method === "turn/start") rpc.emit("notification", { method: "item/completed", params: { threadId: "fixture-thread", turnId: result.turn.id, item: { type: "contextCompaction" } } });
      return result;
    });
    await send("触发早于回执的压缩事件"); expect(inputs()).toEqual([]); complete();
    rpc.request.mockImplementation(original);
    await send("下一轮必须完整重载"); expect(inputs().map((entry: any) => entry.name)).toEqual(["seedance-20"]); complete();
  });
  it.each(["failed", "interrupted"])("does not retain the optimization after a %s turn", async status => {
    await send("未完成的一轮");
    rpc.emit("notification", { method: "turn/completed", params: { threadId: "fixture-thread", turn: { id: `fixture-turn-${turn}`, status } } });
    await send("后续独立指令，不重放之前操作"); expect(inputs().map((entry: any) => entry.name)).toEqual(["seedance-20"]); complete();
  });
  it("never shares a remembered body with another conversation", async () => {
    await send("第一段对话"); complete();
    const other = store.create().conversation.id;
    store.update(other, { engineThreadId: "second-independent-thread" });
    await service.send({ conversationId: other, text: "另一段独立对话" });
    expect(inputs().map((entry: any) => entry.name)).toEqual(["seedance-20"]);
    rpc.emit("notification", { method: "turn/completed", params: { threadId: "second-independent-thread", turn: { id: `fixture-turn-${turn}`, status: "completed" } } });
    await send("返回第一段对话"); expect(inputs()).toEqual([]); complete();
  });
  it("reloads after an authoritative thread closure instead of trusting persisted history", async () => {
    await send("第一轮"); complete();
    rpc.emit("notification", { method: "thread/closed", params: { threadId: "fixture-thread" } });
    await send("引擎重新加载对话"); expect(inputs().map((entry: any) => entry.name)).toEqual(["seedance-20"]); complete();
  });
  it("discards all remembered bodies when the private engine is closed", async () => {
    await send("第一轮"); complete(); service.close();
    await send("新进程继续原历史"); expect(inputs().map((entry: any) => entry.name)).toEqual(["seedance-20"]); complete();
  });
  it("accepts leading whitespace and Chinese separators without rewriting the original message", async () => {
    const text = "  \n$other-director，$other-camera：请构思";
    await send(text); expect(inputs().map((entry: any) => entry.name)).toEqual(["other-director", "other-camera"]);
    expect(store.get(id).messages[0].text).toBe(text.trim()); complete();
  });
  it("replaces the previous turn's Skill resource scope, not adding it to a persistent filesystem grant", async () => {
    await send("$other-director 请构思"); expect((await read("references/shared.md")).isError).not.toBe(true); complete();
    await send("$seedance-camera 继续运镜");
    expect((await read(path.join(path.dirname(service.skillManager.get("other-director").path), "references/shared.md"))).isError).toBe(true);
    expect((await read("references/shared.md")).isError).not.toBe(true);
    expect(store.getConversation(id).workspace).toBeNull(); complete();
  });
  it("disables every private root and child initially, then enables only the actual selected paths", async () => {
    install("unselected-fixture"); await send("$other-camera 请创作");
    const gates = rpc.request.mock.calls.filter(([method]) => method === "skills/config/write").map(([, params]) => params);
    const paths = service.skillManager.engineSkillPaths(); expect(paths).toHaveLength(5);
    expect(gates.slice(0, paths.length)).toEqual(paths.map(path => ({ path, enabled: false })));
    expect(gates.slice(paths.length)).toEqual([{ path: path.join(path.dirname(service.skillManager.get("other-director").path), "skills/camera/SKILL.md"), enabled: true }]);
    expect(rpc.request.mock.calls.findIndex(([method]) => method === "turn/start")).toBeGreaterThan(rpc.request.mock.calls.findLastIndex(([method]) => method === "skills/config/write")); complete();
  });
  it("inventories damaged package paths for native exclusion without treating those packages as usable", async () => {
    const damaged = install("damaged-fixture", "damaged-child"); fs.writeFileSync(damaged.path, "broken fixture metadata");
    await send("$other-camera 请创作");
    for (const pathValue of [damaged.path, path.join(path.dirname(damaged.path), "skills/camera/SKILL.md")]) {
      expect(rpc.request.mock.calls.filter(([method, params]) => method === "skills/config/write" && params.path === pathValue)).toEqual([["skills/config/write", { path: pathValue, enabled: false }]]);
    }
    expect(inputs().map((item: any) => item.name)).toEqual(["other-camera"]); complete();
  });
  it("avoids config writes and unloads for an unchanged set while retaining each turn's explicit order", async () => {
    await send("$other-camera $other-director 第一轮"); complete(); rpc.request.mockClear();
    await send("$other-director $other-camera 第二轮");
    expect(inputs().map((item: any) => item.name)).toEqual(["other-director", "other-camera"]);
    expect(rpc.request.mock.calls.map(([method]) => method)).toEqual(["turn/start"]); complete();
  });
  it("waits for real thread closure before resuming the same history with another Skill", async () => {
    await send("$other-director 第一轮"); complete(); const thread = store.getConversation(id).engineThreadId, messages = store.get(id).messages;
    const original = rpc.request.getMockImplementation()!; let entered!: () => void, acknowledge!: (value: any) => void;
    const held = new Promise<void>(resolve => { entered = resolve; });
    rpc.request.mockClear().mockImplementation((method, params) => {
      if (method === "thread/unsubscribe") { entered(); return new Promise(resolve => { acknowledge = resolve; }); }
      return original(method, params);
    });
    const pending = send("$seedance-camera 第二轮"); await held;
    expect(rpc.request.mock.calls.some(([method]) => method === "thread/resume" || method === "turn/start")).toBe(false);
    acknowledge({ status: "unsubscribed" }); await Promise.resolve(); await Promise.resolve();
    expect(rpc.request.mock.calls.some(([method]) => method === "thread/resume" || method === "turn/start")).toBe(false);
    rpc.emit("notification", { method: "thread/closed", params: { threadId: thread } }); await pending;
    expect(rpc.request.mock.calls.filter(([method]) => method === "thread/resume")).toMatchObject([["thread/resume", { threadId: thread, model: AI_MODEL, excludeTurns: true }]]);
    expect(rpc.request.mock.calls.some(([method]) => method === "thread/start")).toBe(false);
    expect(store.getConversation(id).engineThreadId).toBe(thread); expect(store.get(id).messages.slice(0, 2)).toEqual(messages); complete();
  });
  it("tracks scope per loaded thread, not just the last global config flags", async () => {
    await send("$other-director 第一轮"); complete();
    const otherId = store.create().conversation.id; store.update(otherId, { engineThreadId: "second-thread", skillName: null });
    await service.send({ conversationId: otherId, text: "$seedance-camera 第二段对话" });
    rpc.emit("notification", { method: "turn/completed", params: { threadId: "second-thread", turn: { id: `fixture-turn-${turn}`, status: "completed" } } });
    rpc.request.mockClear(); await send("$seedance-camera 返回第一段对话");
    expect(rpc.request.mock.calls.filter(([method]) => method === "skills/config/write")).toEqual([]);
    expect(rpc.request.mock.calls.filter(([method]) => method === "thread/unsubscribe")).toEqual([["thread/unsubscribe", { threadId: "fixture-thread" }, 5000]]);
    expect(rpc.request.mock.calls.filter(([method]) => method === "thread/resume")).toMatchObject([["thread/resume", { threadId: "fixture-thread" }]]); complete();
  });
  it("reloads a thread which the engine authoritatively unloaded between turns", async () => {
    await send("$other-director 第一轮"); complete();
    rpc.emit("notification", { method: "thread/closed", params: { threadId: "fixture-thread" } }); rpc.request.mockClear();
    await send("$other-director 第二轮");
    expect(rpc.request.mock.calls.map(([method]) => method)).toEqual(["thread/resume", "turn/start"]); complete();
  });
  it.each(["config", "unsubscribe"])("stops a failed %s change before persisting or dispatching the next message", async stage => {
    await send("$other-director 第一轮"); complete(); const messages = store.get(id).messages, original = rpc.request.getMockImplementation()!;
    rpc.request.mockClear().mockImplementation((method, params) => {
      if (method === (stage === "config" ? "skills/config/write" : "thread/unsubscribe")) return Promise.reject(Error(`fixture ${stage} rejected`));
      return original(method, params);
    });
    await expect(send("$seedance-camera 第二轮")).rejects.toThrow(`fixture ${stage} rejected`);
    expect(rpc.request.mock.calls.some(([method]) => method === "turn/start" || method === "thread/resume" || method === "thread/start")).toBe(false);
    expect(store.get(id).messages).toEqual(messages); expect(store.getConversation(id).draft).toBe("保留原稿");
  });
  it("cancels during unload without a late resume, message write, or model dispatch", async () => {
    await send("$other-director 第一轮"); complete(); const messages = store.get(id).messages, original = rpc.request.getMockImplementation()!;
    let entered!: () => void, acknowledge!: (value: any) => void;
    const held = new Promise<void>(resolve => { entered = resolve; });
    rpc.request.mockClear().mockImplementation((method, params) => {
      if (method === "thread/unsubscribe") { entered(); return new Promise(resolve => { acknowledge = resolve; }); }
      return original(method, params);
    });
    const pending = send("$seedance-camera 第二轮"), rejected = expect(pending).rejects.toThrow("停止"); await held;
    await service.interrupt(id); await rejected; acknowledge({ status: "unsubscribed" }); await Promise.resolve();
    rpc.emit("notification", { method: "thread/closed", params: { threadId: "fixture-thread" } });
    expect(rpc.request.mock.calls.some(([method]) => method === "thread/resume" || method === "turn/start")).toBe(false);
    expect(store.get(id).messages).toEqual(messages); expect(store.getConversation(id).draft).toBe("保留原稿");
  });
});
