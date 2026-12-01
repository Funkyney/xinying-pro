import type http from "node:http";

// Fetch/Chromium reject these service ports even on 127.0.0.1. Port 0 is
// allocated by the OS, not necessarily from a browser-safe ephemeral range.
// Disallow all privileged ports as well as the remaining Fetch bad-port list.
const blockedPorts = new Set([1719, 1720, 1723, 2049, 3659, 4045, 4190, 5060, 5061, 6000, 6566,
  6665, 6666, 6667, 6668, 6669, 6679, 6697, 10080]);
const attempts = 8;

export function isBrowserSafeLoopbackPort(port: unknown): port is number {
  return typeof port === "number" && Number.isSafeInteger(port) && port >= 1024 && port <= 65535 && !blockedPorts.has(port);
}

async function closeListener(server: http.Server): Promise<void> {
  server.closeAllConnections();
  await new Promise<void>(resolve => { server.close(() => resolve()); });
}

/** Bind first, then validate the actual port while retaining the socket. Only
 * rejected local listeners are retried; no provider/auth/generation request is
 * sent or replayed. A cancelled/failed startup never returns a usable endpoint. */
export async function listenOnBrowserSafeLoopback(server: http.Server, signal?: AbortSignal): Promise<number> {
  try {
    for (let attempt = 0; attempt < attempts; attempt++) {
      signal?.throwIfAborted();
      await new Promise<void>((resolve, reject) => {
        const clean = () => {
          server.removeListener("error", failed); server.removeListener("listening", listening);
          signal?.removeEventListener("abort", cancelled);
        };
        const failed = (error: unknown) => { clean(); reject(error); };
        const listening = () => { clean(); resolve(); };
        const cancelled = () => failed(signal!.reason ?? Error("本地连接已停止"));
        server.once("error", failed); server.once("listening", listening);
        signal?.addEventListener("abort", cancelled, { once: true });
        try { signal?.throwIfAborted(); server.listen({ port: 0, host: "127.0.0.1", signal }); }
        catch (error) { failed(error); }
      });
      signal?.throwIfAborted();
      const address = server.address();
      if (!address || typeof address === "string" || address.address !== "127.0.0.1") throw Error("本地连接未绑定到预期回环地址");
      if (isBrowserSafeLoopbackPort(address.port)) return address.port;
      await closeListener(server);
    }
    throw Error("系统未能分配可用的本地连接端口，请稍后重试");
  } catch (error) {
    await closeListener(server);
    throw error;
  }
}
