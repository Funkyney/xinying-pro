import http from "node:http";
import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { once } from "node:events";
import { describe, expect, it, vi } from "vitest";
import { OfficialMcpTransport, OFFICIAL_MCP_URL } from "../src/main/official-mcp/transport";
import { OfficialMcpService } from "../src/main/official-mcp/service";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";
import { createAppPaths } from "../src/core/paths";
import { context, model, properties } from "./official-mcp-fixture";

function deferred<T>() {
  let resolve!: (value: T) => void;
  const promise = new Promise<T>(yes => { resolve = yes; });
  return { promise, resolve };
}
const initialized = (id: number, session: string) => Response.json({ id, result: { protocolVersion: "2025-03-26" } }, { headers: { "mcp-session-id": session } });
const result = (id: number, label: string) => Response.json({ id, result: { structuredContent: { label } } });
const outcome = <T>(promise: Promise<T>) => promise.then(value => ({ value, error: undefined }), error => ({ value: undefined, error }));

describe("official MCP connection reset isolation", () => {
  it("discards late initialization and old queued calls instead of carrying their session into a new connection", async () => {
    const held = deferred<Response>(), started = deferred<void>(), requests: any[] = [];
    let firstInitialize = true;
    const request = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body)); requests.push({ ...body, init });
      if (body.method === "initialize") {
        if (firstInitialize) { firstInitialize = false; started.resolve(); return held.promise; }
        return initialized(body.id, "synthetic-new-session");
      }
      if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
      return result(body.id, "new-connection-result");
    }) as typeof fetch;
    const transport = new OfficialMcpTransport(async () => "synthetic-only-token", request);
    const old = outcome(transport.callTool("old-read")); await started.promise;
    const queued = outcome(transport.callTool("old-queued-read"));
    transport.reset();
    const fresh = transport.callTool("new-read");
    held.resolve(initialized(requests[0].id, "synthetic-old-session"));
    const previous = await old, previousQueued = await queued;
    expect(previous.error).toMatchObject({ code: "OFFICIAL_MCP_CONNECTION_CHANGED" });
    expect(previousQueued.error).toMatchObject({ code: "OFFICIAL_MCP_CONNECTION_CHANGED" });
    expect(await fresh).toEqual({ label: "new-connection-result" });
    expect(requests.map(item => item.method)).toEqual(["initialize", "initialize", "notifications/initialized", "tools/call"]);
    expect(requests.at(-1).params.name).toBe("new-read");
    expect(requests.at(-1).init.headers["Mcp-Session-Id"]).toBe("synthetic-new-session");
    expect(requests[0].init.signal.aborted).toBe(true);
  });

  it("does not dispatch with a token that finished resolving after reset", async () => {
    const token = deferred<string>(), tokenStarted = deferred<void>();
    const resolveToken = vi.fn().mockImplementationOnce(() => { tokenStarted.resolve(); return token.promise; }).mockResolvedValue("synthetic-new-token");
    const requests: any[] = [];
    const request = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body)); requests.push({ ...body, init });
      if (body.method === "initialize") return initialized(body.id, "synthetic-session");
      if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
      return result(body.id, "fresh");
    }) as typeof fetch;
    const transport = new OfficialMcpTransport(resolveToken, request);
    const old = outcome(transport.callTool("old-read")); await tokenStarted.promise;
    transport.reset(); const fresh = transport.callTool("fresh-read"); token.resolve("synthetic-old-token");
    expect((await old).error).toMatchObject({ code: "OFFICIAL_MCP_CONNECTION_CHANGED" });
    expect(await fresh).toEqual({ label: "fresh" });
    expect(requests).toHaveLength(3);
    expect(requests.every(item => item.init.headers.Authorization === "Bearer synthetic-new-token")).toBe(true);
  });

  it("never accepts or replays a late paid response across reset, and only initializes again for a new explicit call", async () => {
    const held = deferred<Response>(), started = deferred<void>();
    const requests: any[] = []; let initializations = 0;
    const request = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body)); requests.push({ ...body, init });
      if (body.method === "initialize") return initialized(body.id, `synthetic-session-${++initializations}`);
      if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
      if (body.params.name === "paid-create") { started.resolve(); return held.promise; }
      return result(body.id, "fresh");
    }) as typeof fetch;
    const transport = new OfficialMcpTransport(async () => "synthetic-token", request);
    const old = outcome(transport.callTool("paid-create")); await started.promise;
    transport.reset(); const paidRequest = requests.find(item => item.params?.name === "paid-create");
    held.resolve(result(paidRequest.id, "old-paid-result-must-not-escape"));
    const failure = await old;
    expect(failure.error).toMatchObject({ code: "OFFICIAL_MCP_CONNECTION_CHANGED" });
    expect(failure.value).toBeUndefined(); expect(String(failure.error)).not.toMatch(/synthetic-token|old-paid-result/);
    expect(initializations).toBe(1); expect(paidRequest.init.signal.aborted).toBe(true);
    expect(requests.filter(item => item.params?.name === "paid-create")).toHaveLength(1);
    expect(await transport.callTool("new-explicit-read")).toEqual({ label: "fresh" }); expect(initializations).toBe(2);
  });

  it.each(["application/json", "text/event-stream"])("cancels a real partial %s HTTP body on reset without waiting for the old body", async contentType => {
    const started = deferred<void>(), oldSocketClosed = deferred<void>(), calls: string[] = [];
    let held: http.ServerResponse | undefined, initializations = 0;
    const server = http.createServer(async (request, response) => {
      const chunks: Buffer[] = []; for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8")); calls.push(body.method === "tools/call" ? body.params.name : body.method);
      if (body.method === "initialize") {
        response.setHeader("mcp-session-id", `synthetic-http-${++initializations}`);
        response.setHeader("Content-Type", "application/json"); response.end(JSON.stringify({ id: body.id, result: { protocolVersion: "2025-03-26" } }));
      } else if (body.method === "notifications/initialized") response.writeHead(202).end();
      else if (body.params.name === "held-read") {
        held = response; response.setHeader("Content-Type", contentType); response.flushHeaders(); response.write(contentType === "application/json" ? '{"id":' : 'event: message\ndata: {"id":');
        response.once("close", () => oldSocketClosed.resolve()); started.resolve();
      } else {
        response.setHeader("Content-Type", "application/json"); response.end(JSON.stringify({ id: body.id, result: { structuredContent: { fresh: true } } }));
      }
    });
    server.listen(0, "127.0.0.1"); await once(server, "listening");
    const address = server.address(); if (!address || typeof address === "string") throw Error("Missing synthetic server");
    const local = `http://127.0.0.1:${address.port}/mcp`;
    const transport = new OfficialMcpTransport(async () => "synthetic-local-only", (url, init) => { expect(url).toBe(OFFICIAL_MCP_URL); return fetch(local, init); });
    try {
      const old = outcome(transport.callTool("held-read")); await started.promise;
      transport.reset(); const fresh = transport.callTool("fresh-read");
      // The test-only timeout releases the synthetic socket so a broken runner
      // fails cleanly; it must not be needed by the passing production code.
      let releaseUsed = false;
      const release = setTimeout(() => { releaseUsed = true; held?.end(); }, 1000);
      try {
        expect((await old).error).toMatchObject({ code: "OFFICIAL_MCP_CONNECTION_CHANGED" });
        expect(await fresh).toEqual({ fresh: true }); await oldSocketClosed.promise;
        expect(releaseUsed).toBe(false);
        expect(initializations).toBe(2); expect(calls.filter(name => name === "held-read")).toHaveLength(1);
      } finally { clearTimeout(release); }
    } finally {
      transport.reset(); held?.destroy(); server.closeAllConnections(); await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });

  it("finishes a real complete SSE receipt before the server closes and permits the next explicit read", async () => {
    const socketClosed = deferred<void>(), calls: string[] = [];
    let held: http.ServerResponse | undefined, releaseUsed = false;
    const server = http.createServer(async (request, response) => {
      const chunks: Buffer[] = []; for await (const chunk of request) chunks.push(Buffer.from(chunk));
      const body = JSON.parse(Buffer.concat(chunks).toString("utf8"));
      calls.push(body.method === "tools/call" ? body.params.name : body.method);
      response.setHeader("Content-Type", "application/json");
      if (body.method === "initialize") response.end(JSON.stringify({ id: body.id, result: { protocolVersion: "2025-11-25" } }));
      else if (body.method === "notifications/initialized") response.writeHead(202).end();
      else if (body.params.name === "complete-stream-read") {
        held = response; response.setHeader("Content-Type", "text/event-stream");
        response.once("close", () => socketClosed.resolve());
        response.write(`event: message\ndata: ${JSON.stringify({ id: body.id, result: { structuredContent: { accepted: true } } })}\n\n`);
      } else response.end(JSON.stringify({ id: body.id, result: { structuredContent: { next: true } } }));
    });
    server.listen(0, "127.0.0.1"); await once(server, "listening");
    const address = server.address(); if (!address || typeof address === "string") throw Error("Missing synthetic server");
    const transport = new OfficialMcpTransport(async () => "synthetic-local-only", (url, init) => {
      expect(url).toBe(OFFICIAL_MCP_URL); return fetch(`http://127.0.0.1:${address.port}/mcp`, init);
    });
    const fallback = setTimeout(() => { releaseUsed = true; held?.end(); }, 1000);
    try {
      const receipt = transport.callTool("complete-stream-read"), next = transport.callTool("next-explicit-read");
      expect(await receipt).toEqual({ accepted: true }); expect(await next).toEqual({ next: true });
      await socketClosed.promise;
      expect(releaseUsed).toBe(false);
      expect(calls).toEqual(["initialize", "notifications/initialized", "complete-stream-read", "next-explicit-read"]);
    } finally {
      clearTimeout(fallback); transport.reset(); held?.destroy(); server.closeAllConnections();
      await new Promise<void>((resolve, reject) => server.close(error => error ? reject(error) : resolve()));
    }
  });

  it("keeps a real service reconnect separate from a pending old project lookup", async () => {
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-reset-service-"));
    const paths = createAppPaths(temporary), database = new XinyingDatabase(paths.databasePath), service = new XinyingService(database, paths);
    const held = deferred<Response>(), started = deferred<void>(), requests: any[] = []; let initializations = 0, connected = true;
    const request = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body)); requests.push({ ...body, headers: init?.headers });
      if (body.method === "initialize") {
        initializations++; if (initializations === 1) { started.resolve(); return held.promise; }
        return initialized(body.id, "synthetic-reconnected-session");
      }
      if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
      if (body.params.name === "get_current_context") return Response.json({ id: body.id, result: { structuredContent: { active_context: context } } });
      throw Error("Old queued directory read must not be dispatched after reconnect");
    }) as typeof fetch;
    const transport = new OfficialMcpTransport(async () => "synthetic-only", request);
    const oauth = { store: { available: () => true, read: () => connected ? { clientId: "synthetic-client" } : null }, connecting: false,
      disconnect: () => { connected = false; }, connect: async () => { connected = true; }, accessToken: async () => "synthetic-only" };
    const official = new OfficialMcpService(service, oauth as any, { available: async () => true, install: async () => undefined, upload: async () => { throw Error("NO UPLOAD"); } }, transport);
    try {
      const previous = outcome(official.projects("old-query")); await started.promise;
      await official.disconnect(); const reconnected = official.connect();
      held.resolve(initialized(requests[0].id, "synthetic-retired-session"));
      expect((await previous).error).toMatchObject({ code: "OFFICIAL_MCP_CONNECTION_CHANGED" });
      expect(await reconnected).toMatchObject({ connected: true, remoteProjectId: context.project_id, sessionId: context.avp_session_id });
      expect(requests.filter(item => item.method === "tools/call").map(item => item.params.name)).toEqual(["get_current_context"]);
      expect(requests.at(-1).headers["Mcp-Session-Id"]).toBe("synthetic-reconnected-session");
      expect(service.listProjects()).toHaveLength(0); expect(service.listJobs()).toHaveLength(0);
    } finally { transport.reset(); database.close(); }
    // Retain this synthetic attempt. No live data/profile was opened.
  });

  it("retains paid intent in SQLite on reset and refuses re-dispatch after reopening the database", async () => {
    const temporary = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-reset-paid-")), paths = createAppPaths(temporary);
    let database = new XinyingDatabase(paths.databasePath), service = new XinyingService(database, paths);
    const held = deferred<Response>(), started = deferred<void>(); let creates = 0, paidRpcId = 0;
    const request = vi.fn(async (_url, init) => {
      const body = JSON.parse(String(init?.body));
      if (body.method === "initialize") return initialized(body.id, "synthetic-paid-session");
      if (body.method === "notifications/initialized") return new Response(null, { status: 202 });
      const { name, arguments: args } = body.params; let data: any;
      if (name === "get_current_context") data = { active_context: context };
      else if (name === "blue_query_api_docs") data = { data: { api_code: args.api_code, operation: args.api_code === "t2v_session_task_create" ? "create" : "query",
        request_schema: { properties: args.api_code === "model_list" ? { select_tag_list: {} } : properties } } };
      else if (name === "blue_exec_api" && args.api_code === "model_list") data = { data: { models: [model] } };
      else if (name === "blue_exec_api" && args.api_code === "t2v_session_task_create") { creates++; paidRpcId = body.id; started.resolve(); return held.promise; }
      else throw Error("Unexpected synthetic platform operation");
      return Response.json({ id: body.id, result: { structuredContent: data } });
    }) as typeof fetch;
    const transport = new OfficialMcpTransport(async () => "synthetic-token", request);
    const oauth = { store: { available: () => true, read: () => ({ clientId: "synthetic-client" }) }, connecting: false, connect: vi.fn(), disconnect: vi.fn(), accessToken: async () => "synthetic-token" };
    const runtime = { available: async () => true, install: vi.fn(), upload: vi.fn() };
    try {
      const project = service.createProject({ name: "Synthetic reset receipt", prompt: "保持静止。", modelName: model.model_name, mode: "text-to-video", smartBalance: true,
        networkEnabled: false, platformWorkspaceId: "team", platformProjectId: "catalog-project", platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=remote-session", duration: 5, resolution: "720p", videoFormat: "mp4" });
      const queued = service.submitGeneration(project.id), task = service.updateJob(queued.id, { status: "submitting" });
      const official = new OfficialMcpService(service, oauth as any, runtime, transport);
      const pending = outcome(official.submitIfSupported(task)); await started.promise;
      expect(service.getJob(task.id).parameters.officialAttempt).toMatchObject({ state: "sending", contextRef: context.context_ref });
      transport.reset(); held.resolve(Response.json({ id: paidRpcId, result: { structuredContent: { data: { id: 101, data: { base_task_id: 201, project_id: context.project_id } } } } }));
      expect((await pending).error).toMatchObject({ code: "OFFICIAL_MCP_CONNECTION_CHANGED" });
      expect(service.getJob(task.id).parameters.officialReceipt).toBeUndefined();
      const before = service.getJob(task.id); database.close(); database = new XinyingDatabase(paths.databasePath); service = new XinyingService(database, paths);
      expect(service.getJob(task.id)).toEqual(before);
      const reopened = new OfficialMcpService(service, oauth as any, runtime, transport);
      await expect(reopened.submitIfSupported(service.getJob(task.id))).rejects.toMatchObject({ code: "OFFICIAL_SUBMISSION_UNKNOWN" });
      expect(creates).toBe(1); expect(runtime.upload).not.toHaveBeenCalled();
    } finally { transport.reset(); database.close(); }
  });
});
