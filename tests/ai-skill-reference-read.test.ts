import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import { XinyingDatabase } from "../src/core/database";
import { AiStore } from "../src/main/ai/store";
import { AiWorkspaceService } from "../src/main/ai/workspace";
import { AiSkillManager } from "../src/main/ai/skills";
import { AiToolServer, type AiToolContext } from "../src/main/ai/tool-server";

/** Only new synthetic packages and an isolated DB. No engines, network,
 * installed user Skills, model requests, script execution or cleanup. */
describe("on-demand named Skill references through existing read_file", () => {
  let root: string, db: XinyingDatabase, manager: AiSkillManager, workspace: AiWorkspaceService, tools: AiToolServer;
  let active: AiToolContext | null, installed: string;
  const metadata = (name: string, text: string) => `---\nname: ${name}\ndescription: Synthetic reference test\n---\n${text}`;
  const write = (file: string, text: string | Buffer) => { fs.mkdirSync(path.dirname(file), { recursive: true }); fs.writeFileSync(file, text); };
  const install = (name: string) => {
    const source = path.join(root, "sources", name);
    write(path.join(source, "SKILL.md"), metadata(name, "ROOT [skill:camera-child] [ref:story]\r\n"));
    write(path.join(source, "skills", "different-folder", "SKILL.md"), metadata("camera-child", "CHILD [ref:story]\n"));
    write(path.join(source, "references", "story.md"), "\ufeff镜头一\r\n镜头二\nEND");
    write(path.join(source, "references", "vocab", "zh.txt"), "中文参考");
    write(path.join(source, "references", "record.json"), '{"reference":"synthetic"}');
    write(path.join(source, "references", "readonly.py"), "raise RuntimeError('MUST NOT RUN')\n");
    return path.dirname(manager.importDirectory(source).path);
  };
  beforeEach(() => {
    root = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-skill-ref-"));
    db = new XinyingDatabase(path.join(root, "fixture.sqlite3")); const store = new AiStore(db, { available: () => false });
    const conversationId = store.create().conversation.id;
    workspace = new AiWorkspaceService(store, db); manager = new AiSkillManager(path.join(root, "private")); installed = install("seedance-20");
    active = { conversationId, turnToken: "synthetic-turn", skillName: "seedance-20", skillNames: ["seedance-20"], skillPaths: [path.join(installed, "SKILL.md")] };
    tools = new AiToolServer(workspace, manager, () => active);
  });
  afterEach(async () => { tools.close(); await workspace.drainPending(); db.close(); vi.restoreAllMocks(); });
  const call = async (args: unknown, name = "read_file") => {
    const response = await tools.handle(new Request("http://127.0.0.1/mcp", { method: "POST", headers: { "content-type": "application/json", accept: "application/json, text/event-stream" },
      body: JSON.stringify({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }) }));
    return (await response.json() as any).result;
  };
  const read = async (file: string, extra = {}) => {
    const result = await call({ path: file, ...extra }); expect(result.isError).not.toBe(true); return JSON.parse(result.content[0].text);
  };
  it("directly reads exact symbolic references without workspace permission or directory enumeration", async () => {
    const unused = vi.spyOn(workspace, "readContent");
    const ref = await read("[ref:story]");
    expect(ref).toMatchObject({ text: "\ufeff镜头一\r\n镜头二\nEND", path: path.join(installed, "references", "story.md"), ownerName: "seedance-20", reference: "[ref:story]", readyForEdit: false, source: "selected-skill", nextOffset: null });
    expect(ref.sourceVersion).toMatch(/^[a-f0-9]{64}$/); expect(ref.version).toBeUndefined(); expect(unused).not.toHaveBeenCalled();
  });
  it("resolves nested references, JSON and explicit extensions without rewriting content", async () => {
    expect((await read("[ref:vocab/zh]")).text).toBe("中文参考");
    expect((await read("[ref:record]")).text).toBe('{"reference":"synthetic"}');
    expect((await read("[ref:story.md]")).text).toBe("\ufeff镜头一\r\n镜头二\nEND");
  });
  it("uses child metadata names rather than guessing child directory names", async () => {
    const child = await read("[skill:camera-child]"); expect(child.path).toBe(path.join(installed, "skills", "different-folder", "SKILL.md"));
    expect(child.text).toContain("CHILD"); expect((await read("[skill:seedance-20]")).text).toContain("ROOT");
    expect((await call({ path: "[skill:different-folder]" })).isError).toBe(true);
  });
  it("lets an explicitly selected child read its owning package references without enabling any other package", async () => {
    active!.skillPaths = [path.join(installed, "skills", "different-folder", "SKILL.md")];
    expect((await read("[ref:story]")).ownerName).toBe("seedance-20");
    expect((await call({ path: "[skill:unselected]" })).isError).toBe(true);
  });
  it("requires and preserves the exact sourceVersion for subsequent pages", async () => {
    const first = await read("[ref:story]", { maxCharacters: 3 }); expect(first.nextOffset).toBe(3);
    const second = await read("[ref:story]", { offset: first.nextOffset, maxCharacters: 30, sourceVersion: first.sourceVersion });
    expect(first.text + second.text).toBe("\ufeff镜头一\r\n镜头二\nEND"); expect(second.nextOffset).toBeNull();
    expect((await call({ path: "[ref:story]", offset: 3 })).isError).toBe(true);
    expect((await call({ path: "[ref:story]", sourceVersion: "a".repeat(64) })).isError).toBe(true);
  });
  it("refuses a changed same-name resource and binding a page version to a different reference", async () => {
    const first = await read("[ref:story]", { maxCharacters: 2 });
    expect((await call({ path: "[ref:record]", offset: 2, sourceVersion: first.sourceVersion })).isError).toBe(true);
    write(path.join(installed, "references", "story.md"), "CHANGED REFERENCE");
    const changed = await call({ path: "[ref:story]", offset: 2, sourceVersion: first.sourceVersion });
    expect(changed.isError).toBe(true); expect(changed.content[0].text).toContain("版本已变化"); expect(changed.content[0].text).not.toContain("CHANGED REFERENCE");
  });
  it.each(["[ref:../outside]", "[ref:/absolute]", "[ref:vocab//zh]", "[ref:story/..]", "[ref:C:/secret]", "[ref:story%2fprivate]", "[skill:../other]", "[skill:camera-child] trailing", "[ref:story"])("rejects malformed or escaping token %s", async token => {
    const unused = vi.spyOn(workspace, "readContent"); expect((await call({ path: token })).isError).toBe(true); expect(unused).not.toHaveBeenCalled();
  });
  it("does not search another installed package, workspace or previous turn when a named reference is absent", async () => {
    install("other-package"); active!.skillNames = []; active!.skillName = undefined;
    const unused = vi.spyOn(workspace, "readContent"); expect((await call({ path: "[ref:story]" })).isError).toBe(true); expect(unused).not.toHaveBeenCalled();
  });
  it("rejects ambiguous extensions, duplicate nested names and multiple selected owners rather than picking silently", async () => {
    write(path.join(installed, "references", "story.txt"), "AMBIGUOUS"); expect((await call({ path: "[ref:story]" })).isError).toBe(true);
    expect((await read("[ref:story.md]")).text).toContain("镜头一");
    write(path.join(installed, "skills", "duplicate", "SKILL.md"), metadata("camera-child", "DUPLICATE"));
    expect((await call({ path: "[skill:camera-child]" })).isError).toBe(true);
    install("other-package"); active!.skillNames = ["seedance-20", "other-package"];
    expect((await call({ path: "[ref:record]" })).isError).toBe(true);
  });
  it("refuses stopped, disabled and reply-only turns without revealing resource text", async () => {
    active!.replyRetry = true; expect((await call({ path: "[ref:story]" })).isError).toBe(true); active!.replyRetry = false;
    manager.setEnabled("seedance-20", false); expect((await call({ path: "[ref:story]" })).isError).toBe(true);
    active = null; expect((await call({ path: "[ref:story]" })).isError).toBe(true);
  });
  it("does not return a result to a newer turn after an otherwise successful local read", async () => {
    const original = manager.readReference.bind(manager);
    vi.spyOn(manager, "readReference").mockImplementation((...args) => { const value = original(...args); active!.turnToken = "new-turn"; return value; });
    const result = await call({ path: "[ref:story]" }); expect(result.isError).toBe(true); expect(result.content[0].text).not.toContain("镜头一");
  });
  it("does not grant editable/script coverage or accept a named version for ordinary file paths", async () => {
    const ref = await read("[ref:readonly.py]"); expect(ref.readyForEdit).toBe(false); expect(ref.version).toBeUndefined(); expect(ref.scriptRuntime).toBeUndefined();
    expect((await call({ path: ref.path, sourceVersion: ref.sourceVersion })).isError).toBe(true);
    const result = await call({ path: ref.path, expectedVersion: ref.sourceVersion, requestId: "8af9e5df-b311-4115-847b-3d9b8bdb997b", args: [], timeoutMs: 1000 }, "run_script");
    expect(result.isError).toBe(true); expect(result.content[0].text).toContain("完整read_file");
  });
  it("refuses oversize, non-text and invalid UTF-8 resources without replacing undecodable bytes", async () => {
    for (const bytes of [Buffer.alloc(1024 * 1024 + 1, 65), Buffer.from([65, 0, 66]), Buffer.from([0xff, 0xfe, 0x61])]) {
      write(path.join(installed, "references", "bad.txt"), bytes);
      expect((await call({ path: "[ref:bad]" })).isError).toBe(true);
    }
  });
});
