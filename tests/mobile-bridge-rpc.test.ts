import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it, vi } from "vitest";
import { XinyingMobileUpstreamServer } from "../src/main/mobile-access/upstream-server";
import { xinyingIpcRegistry } from "../src/main/mobile-access/ipc-registry";
import type { XinyingDatabase } from "../src/core/database";

async function authenticate(server: XinyingMobileUpstreamServer): Promise<string> {
  const response = await fetch(server.authenticatedUrl(server.getOrigin()), { redirect: "manual" });
  expect(response.status).toBe(303);
  return response.headers.get("set-cookie")!.split(";")[0];
}

describe("mobile RPC bridge & desktop view isolation", () => {
  const servers: XinyingMobileUpstreamServer[] = [];
  const tempDirs: string[] = [];

  afterEach(async () => {
    for (const s of servers.splice(0)) await s.close();
    for (const d of tempDirs.splice(0)) fs.rmSync(d, { recursive: true, force: true });
    vi.restoreAllMocks();
  });

  it("preserves undefined sentinel separately from explicit null and blocks desktop platform-view RPCs", async () => {
    const received: Array<{ channel: string; args: unknown[] }> = [];
    vi.spyOn(xinyingIpcRegistry, "invokeFromMobile").mockImplementation(async (channel, args) => {
      received.push({ channel, args });
      return { ok: true, count: args.length, types: args.map((a) => (a === undefined ? "undefined" : a === null ? "null" : typeof a)) };
    });

    const server = new XinyingMobileUpstreamServer({
      distDir: path.resolve("dist"),
      getMainWindow: () => null,
      getDatabase: () => null,
      getAiDirector: () => null,
    });
    servers.push(server);
    await server.start();
    const cookie = await authenticate(server);

    // 1. undefined sentinel vs explicit null
    const res1 = await fetch(`${server.getOrigin()}/api/xinying/rpc`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({
        channel: "ai:conversation",
        args: ["11111111-1111-4111-8111-111111111111", { __xinyingUndefined: true }, null],
      }),
    });
    const body1 = await res1.json() as { ok: boolean; result: { types: string[] } };
    expect(body1.ok).toBe(true);
    expect(body1.result.types).toEqual(["string", "undefined", "null"]);
    expect(received).toHaveLength(1);
    expect(received[0].args[1]).toBeUndefined();
    expect(received[0].args[2]).toBeNull();

    // 2. Desktop WebContentsView channels must be intercepted server-side without hitting invokeFromMobile
    for (const blocked of [
      "platform-view:set-visible",
      "platform-view:set-bounds",
      "session:show-platform",
      "session:open-url",
      "session:reload",
    ]) {
      const r = await fetch(`${server.getOrigin()}/api/xinying/rpc`, {
        method: "POST",
        headers: { "Content-Type": "application/json", Cookie: cookie },
        body: JSON.stringify({ channel: blocked, args: [] }),
      });
      const json = await r.json() as { ok: boolean; result: unknown };
      expect(json).toEqual({ ok: true, result: null });
    }
    const visRes = await fetch(`${server.getOrigin()}/api/xinying/rpc`, {
      method: "POST",
      headers: { "Content-Type": "application/json", Cookie: cookie },
      body: JSON.stringify({ channel: "platform-view:is-visible", args: [] }),
    });
    expect(await visRes.json()).toEqual({ ok: true, result: false });
    expect(received).toHaveLength(1);
  });

  it("streams local result file as browser attachment via /api/xinying/download/result", async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-mobile-dl-"));
    tempDirs.push(dir);
    const sampleFile = path.join(dir, "sample.mp4");
    const mp4 = Buffer.concat([Buffer.from([0, 0, 0, 24]), Buffer.from("ftypisom"), Buffer.alloc(32)]);
    fs.writeFileSync(sampleFile, mp4);

    const fakeDb = {
      db: {
        prepare: () => ({
          get: (id: string) =>
            id === "res-1"
              ? {
                name: "核心视觉：三个不同场景中的人物，依次通过_Seedance2.5_reference2video_1.mp4",
                prompt: "核心视觉：三个不同场景中的人物，依次通过自己的方式喝下佳得乐",
                created_at: "2026-12-09T10:30:00.000Z",
                media_kind: "video",
                output_path: sampleFile,
                output_url: null,
                preview_url: null,
              }
              : undefined,
        }),
      },
    } as unknown as XinyingDatabase;

    const server = new XinyingMobileUpstreamServer({
      distDir: path.resolve("dist"),
      getMainWindow: () => null,
      getDatabase: () => fakeDb,
      getAiDirector: () => null,
    });
    servers.push(server);
    await server.start();

    const cookie = await authenticate(server);
    const dl = await fetch(`${server.getOrigin()}/api/xinying/download/result?id=res-1`, { headers: { Cookie: cookie } });
    expect(dl.status).toBe(200);
    expect(dl.headers.get("content-type")).toBe("video/mp4");
    expect(dl.headers.get("content-disposition")).toContain("attachment;");
    const disp = dl.headers.get("content-disposition") ?? "";
    expect(disp).toContain(encodeURIComponent("核心视觉：三个不同场景中的人物，依次通过_202612091830_"));
    expect(disp).toMatch(/_\d{12}\.mp4$/);
    expect(Buffer.from(await dl.arrayBuffer())).toEqual(mp4);
  });

  it("rejects unauthenticated, cross-origin, settings and desktop-admin requests", async () => {
    const server = new XinyingMobileUpstreamServer({ distDir: path.resolve("dist"), getMainWindow: () => null, getDatabase: () => null, getAiDirector: () => null });
    servers.push(server); await server.start();
    expect((await fetch(`${server.getOrigin()}/api/xinying/rpc`, { method: "POST", body: "{}" })).status).toBe(401);
    const cookie = await authenticate(server);
    expect((await fetch(`${server.getOrigin()}/`, { headers: { Cookie: cookie, Origin: "https://evil.test" } })).status).toBe(403);
    expect((await fetch(`${server.getOrigin()}/api/xinying/rpc`, { method: "POST", headers: { Cookie: cookie }, body: JSON.stringify({ channel: "ai:full-access", args: ["id", true] }) })).status).toBe(403);
    server.register({ kind: "prefix", path: "/api/mobile-access", handler: (_req, res) => { res.end("private"); } });
    expect((await fetch(`${server.getOrigin()}/api/mobile-access/lan/control`, { headers: { Cookie: cookie, "x-dsh-mobile-desktop-admin": "dsh-app://app" } })).status).toBe(403);
    expect((await server.invokeLocalAdmin("/api/mobile-access/lan/control", "GET")).body).toBe("private");
  });
});

