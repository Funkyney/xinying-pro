import http from "node:http";
import { getEventListeners } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { isBrowserSafeLoopbackPort, listenOnBrowserSafeLoopback } from "../src/main/loopback-listener";

describe("browser-safe private loopback allocation", () => {
  const servers: http.Server[] = [];
  const listeners = new WeakMap<http.Server, { error: number; listening: number }>();
  const fixture = () => {
    const server = http.createServer((_req, res) => res.end("local-fixture")); servers.push(server);
    listeners.set(server, { error: server.listenerCount("error"), listening: server.listenerCount("listening") });
    return server;
  };
  const expectNoTemporaryListeners = (server: http.Server) => {
    expect({ error: server.listenerCount("error"), listening: server.listenerCount("listening") }).toEqual(listeners.get(server));
  };
  afterEach(async () => {
    vi.restoreAllMocks();
    for (const server of servers) {
      server.closeAllConnections(); await new Promise<void>(resolve => server.close(() => resolve()));
    }
    servers.length = 0;
  });
  it.each([0, -1, 1, 1023, 1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566,
    6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080, 65536, 1.5, NaN, null, "4175"])("rejects unsafe port %s", port => {
    expect(isBrowserSafeLoopbackPort(port)).toBe(false);
  });
  it.each([1024, 4175, 49152, 65535])("allows unprivileged browser-safe port %s", port => {
    expect(isBrowserSafeLoopbackPort(port)).toBe(true);
  });
  it("reproduces the actual fetch bad-port rejection without sending a request", async () => {
    await expect(fetch("http://127.0.0.1:10080/")).rejects.toMatchObject({ cause: { message: "bad port" } });
  });
  it("closes a rejected allocation and retains the final real socket for a fetch client", async () => {
    const server = fixture(), actualAddress = server.address.bind(server), listen = vi.spyOn(server, "listen");
    let first = true, closes = 0;
    server.on("close", () => closes++);
    vi.spyOn(server, "address").mockImplementation(() => {
      const address = actualAddress();
      if (first && address && typeof address !== "string") { first = false; return { ...address, port: 10080 }; }
      return address;
    });
    const port = await listenOnBrowserSafeLoopback(server);
    expect(isBrowserSafeLoopbackPort(port)).toBe(true); expect(listen.mock.calls.length).toBeGreaterThanOrEqual(2);
    for (const [options] of listen.mock.calls) expect(options).toMatchObject({ host: "127.0.0.1", port: 0 });
    expect(closes).toBe(listen.mock.calls.length - 1);
    expect(actualAddress()).toMatchObject({ address: "127.0.0.1", port });
    expect(await (await fetch(`http://127.0.0.1:${port}/`)).text()).toBe("local-fixture");
    expectNoTemporaryListeners(server);
  });
  it("bounds rejected allocations without returning an endpoint or leaving a listener", async () => {
    const server = fixture(), address = server.address.bind(server), listen = vi.spyOn(server, "listen");
    vi.spyOn(server, "address").mockImplementation(() => {
      const value = address(); return value && typeof value !== "string" ? { ...value, port: 10080 } : value;
    });
    await expect(listenOnBrowserSafeLoopback(server)).rejects.toThrow("未能分配");
    expect(listen).toHaveBeenCalledTimes(8); expect(address()).toBeNull(); expect(server.listening).toBe(false);
  });
  it("rejects a wrong bind address rather than broadening exposure", async () => {
    const server = fixture(), listen = vi.spyOn(server, "listen");
    vi.spyOn(server, "address").mockReturnValue({ address: "0.0.0.0", family: "IPv4", port: 4175 });
    await expect(listenOnBrowserSafeLoopback(server)).rejects.toThrow("预期回环");
    expect(listen).toHaveBeenCalledOnce(); expect(server.listening).toBe(false);
  });
  it.each(["sync", "event"])("does not replay a %s listen failure and removes temporary handlers", async mode => {
    const server = fixture(), failure = Object.assign(Error("fixture bind failure"), { code: "EADDRINUSE" });
    const listen = vi.spyOn(server, "listen").mockImplementation(() => {
      if (mode === "sync") throw failure;
      queueMicrotask(() => server.emit("error", failure)); return server;
    });
    await expect(listenOnBrowserSafeLoopback(server)).rejects.toBe(failure);
    expect(listen).toHaveBeenCalledOnce(); expect(server.listening).toBe(false);
    expectNoTemporaryListeners(server);
  });
  it("does not listen when cancellation already happened", async () => {
    const server = fixture(), listen = vi.spyOn(server, "listen"), abort = new AbortController(); abort.abort();
    await expect(listenOnBrowserSafeLoopback(server, abort.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(listen).not.toHaveBeenCalled(); expect(server.listening).toBe(false);
  });
  it("cancels during actual startup without returning a stale socket or retaining signal listeners", async () => {
    const server = fixture(), abort = new AbortController();
    server.once("listening", () => abort.abort());
    await expect(listenOnBrowserSafeLoopback(server, abort.signal)).rejects.toMatchObject({ name: "AbortError" });
    await new Promise<void>(resolve => setImmediate(resolve));
    expect(server.address()).toBeNull(); expect(server.listening).toBe(false);
    expect(getEventListeners(abort.signal, "abort")).toHaveLength(0);
    expectNoTemporaryListeners(server);
  });
  it("does not rebind if cancelled while retiring the first rejected allocation", async () => {
    const server = fixture(), abort = new AbortController(), listen = vi.spyOn(server, "listen");
    vi.spyOn(server, "address").mockReturnValue({ address: "127.0.0.1", family: "IPv4", port: 10080 });
    server.once("close", () => abort.abort());
    await expect(listenOnBrowserSafeLoopback(server, abort.signal)).rejects.toMatchObject({ name: "AbortError" });
    expect(listen).toHaveBeenCalledOnce(); expect(server.listening).toBe(false);
  });
});
