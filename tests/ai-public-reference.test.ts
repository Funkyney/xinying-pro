import { createHash } from "node:crypto";
import dns from "node:dns/promises";
import https from "node:https";
import { EventEmitter } from "node:events";
import { afterEach, describe, expect, it, vi } from "vitest";
import { AI_REFERENCE_MAX_BYTES, AiPublicReferenceReader, aiPublicReferenceInputSchema, aiPublicReferenceTransport, isPublicReferenceAddress, publicReferenceText, publicReferenceUrl, type AiPublicReferenceTransport } from "../src/main/ai/public-reference";

const url = "https://docs.example.org/guide?lang=zh&redirect=1";
const address = { address: "93.184.215.14", family: 4 as const };
const page = () => ({ status: 200, contentType: "text/html; charset=utf-8", bytes: Buffer.from("<h1>公开资料</h1><p>2026-06-20 &amp; references</p>") });
const deferred = <T>() => { let resolve!: (value: T) => void; const promise = new Promise<T>(done => { resolve = done; }); return { promise, resolve }; };
const transport = () => ({ resolve: vi.fn<AiPublicReferenceTransport["resolve"]>().mockResolvedValue([address]), get: vi.fn<AiPublicReferenceTransport["get"]>().mockResolvedValue(page()) });
afterEach(() => { vi.restoreAllMocks(); vi.useRealTimers(); });

describe("public reference URL and address boundary", () => {
  it("accepts normalized public HTTPS documentation with only the two supported query parameters", () => {
    expect(publicReferenceUrl("https://DOCS.example.org:443/guide?lang=zh-CN&redirect=1").href).toBe("https://docs.example.org/guide?lang=zh-CN&redirect=1");
    expect(publicReferenceUrl("https://docs.example.org/path%20name").pathname).toBe("/path%20name");
  });
  it.each(["http://docs.example.org/", "file:///C:/secret", "https://user:pass@docs.example.org/", "https://127.0.0.1/", "https://2130706433/", "https://0x7f000001/", "https://[::1]/", "https://docs.example.org:8443/", "https://localhost/", "https://service.local/", "https://service.internal/", "https://service.lan/", "https://service.home/", "https://service.onion/", "https://docs.example.org/#title", "https://docs.example.org/%0d%0a", "https://docs.example.org/?token=secret", "https://docs.example.org/?q=private", "https://docs.example.org/?lang=zh&approved=true", "https://docs.example.org/?redirect=2", "https://docs.example.org/?lang=private", " https://docs.example.org/", "https://docs.exa\nmple.org/"])("rejects unsafe or data-bearing URL %s", input => {
    expect(() => publicReferenceUrl(input)).toThrow();
  });
  it.each(["0.0.0.0", "10.1.2.3", "127.0.0.1", "100.64.1.2", "100.127.255.255", "169.254.169.254", "172.16.0.1", "172.31.255.255", "192.168.1.1", "192.0.0.8", "192.0.2.1", "192.88.99.1", "198.18.0.1", "198.19.0.1", "198.51.100.1", "203.0.113.1", "224.0.0.1", "255.255.255.255", "::", "::1", "::ffff:93.184.215.14", "fc00::1", "fe80::1", "2001:db8::1", "2001:0000::1", "2001:20::1", "2002:0808:0808::", "64:ff9b::808:808", "3ffe::1", "3fff::1", "ff02::1", "2606:4700::1%eth0", "not-an-ip"])("rejects private/reserved/tunnel address %s", input => {
    expect(isPublicReferenceAddress(input)).toBe(false);
  });
  it.each(["8.8.8.8", "1.1.1.1", "93.184.215.14", "100.128.0.1", "172.32.0.1", "2001:4860:4860::8888", "2606:4700:4700::1111", "2408:8000::1"])("accepts conservative public unicast %s", input => {
    expect(isPublicReferenceAddress(input)).toBe(true);
  });
  it("rejects model-supplied permissions, headers, bodies, methods and invalid bounds", () => {
    for (const extra of [{ confirm: true }, { approved: true }, { headers: {} }, { body: "x" }, { method: "POST" }, { maxCharacters: 0 }, { maxCharacters: 60001 }, { url: "x".repeat(2049) }]) {
      expect(aiPublicReferenceInputSchema.safeParse({ url, ...extra }).success).toBe(false);
    }
  });
});

describe("controlled static reference reading", () => {
  it("does no DNS/HTTP without native confirmation or while approval is pending, and never persists blanket approval", async () => {
    const net = transport(), reader = new AiPublicReferenceReader(net), decision = deferred<boolean>();
    await expect(reader.read({ url })).rejects.toThrow("原生确认");
    const confirm = vi.fn().mockReturnValueOnce(decision.promise).mockResolvedValueOnce(false); reader.setConfirmation(confirm);
    const pending = reader.read({ url }); expect(net.resolve).not.toHaveBeenCalled(); expect(net.get).not.toHaveBeenCalled();
    expect(confirm.mock.calls[0][0]).toEqual({ url, hostname: "docs.example.org", maxBytes: AI_REFERENCE_MAX_BYTES });
    await expect(reader.read({ url })).rejects.toThrow("已有"); decision.resolve(true);
    const result = await pending;
    expect(result).toMatchObject({ url, contentType: "text/html", text: "公开资料 2026-06-20 & references", totalCharacters: 28, truncated: false, sha256: createHash("sha256").update(page().bytes).digest("hex") });
    expect(Number.isFinite(Date.parse(result.fetchedAt))).toBe(true); expect(result.warnings.join(" ")).toContain("读取时间不是发布日期");
    await expect(reader.read({ url })).rejects.toThrow("已取消"); expect(net.resolve).toHaveBeenCalledOnce(); expect(net.get).toHaveBeenCalledOnce();
    expect(net.get.mock.calls[0][1]).toEqual(address); await reader.drain();
  });
  it.each([[], [{ address: "127.0.0.1", family: 4 }], [address, { address: "169.254.169.254", family: 4 }], [{ address: address.address, family: 6 }], Array.from({ length: 17 }, () => address)].map(addresses => ({ addresses })))("rejects empty, private, mixed, mismatched or excessive DNS before HTTP (%#)", async ({ addresses }) => {
    const net = transport(); net.resolve.mockResolvedValue(addresses as any); const reader = new AiPublicReferenceReader(net); reader.setConfirmation(async () => true);
    await expect(reader.read({ url })).rejects.toThrow("域名包含"); expect(net.get).not.toHaveBeenCalled();
  });
  it.each(["confirm", "resolve", "get"])("does not adopt or continue a result after ownership changes during %s", async stage => {
    const net = transport(), reader = new AiPublicReferenceReader(net); let current = true;
    reader.setConfirmation(async () => { if (stage === "confirm") current = false; return true; });
    net.resolve.mockImplementation(async () => { if (stage === "resolve") current = false; return [address]; });
    net.get.mockImplementation(async () => { if (stage === "get") current = false; return page(); });
    await expect(reader.read({ url }, undefined, () => { if (!current) throw Error("owner changed"); })).rejects.toThrow("owner changed");
    expect(net.get).toHaveBeenCalledTimes(stage === "get" ? 1 : 0);
  });
  it("revalidates the trusted window after DNS and discards late data after navigation", async () => {
    const net = transport(), reader = new AiPublicReferenceReader(net); let trusted = true;
    reader.setConfirmation(async () => true, () => { if (!trusted) throw Error("window changed"); });
    net.resolve.mockImplementationOnce(async () => { trusted = false; return [address]; });
    await expect(reader.read({ url })).rejects.toThrow("window changed"); expect(net.get).not.toHaveBeenCalled();
    trusted = true; net.get.mockImplementationOnce(async () => { trusted = false; return page(); });
    await expect(reader.read({ url })).rejects.toThrow("window changed");
  });
  it("cancels replaced confirmations, and a stale disposer cannot remove a newer identical callback", async () => {
    const net = transport(), reader = new AiPublicReferenceReader(net), choice = deferred<boolean>();
    const confirm = vi.fn().mockReturnValueOnce(choice.promise).mockResolvedValue(true);
    const releaseOld = reader.setConfirmation(confirm), first = reader.read({ url }), rejected = expect(first).rejects.toThrow("停止");
    const releaseNew = reader.setConfirmation(confirm); releaseOld(); expect(reader.available()).toBe(true); choice.resolve(true); await rejected;
    expect(net.get).not.toHaveBeenCalled(); await reader.read({ url }); releaseNew(); expect(reader.available()).toBe(false);
  });
  it.each(["cancel", "external", "release"])("drains the actual pending approval before completing %s", async change => {
    const net = transport(), reader = new AiPublicReferenceReader(net), choice = deferred<boolean>(), abort = new AbortController();
    let promptSignal!: AbortSignal;
    const release = reader.setConfirmation((_input, signal) => { promptSignal = signal; return choice.promise; });
    const pending = reader.read({ url }, abort.signal), rejected = expect(pending).rejects.toThrow();
    if (change === "cancel") reader.cancelPending(); if (change === "external") abort.abort(); if (change === "release") release();
    expect(promptSignal.aborted).toBe(true); let drained = false; const drain = reader.drain().then(() => { drained = true; });
    await Promise.resolve(); expect(drained).toBe(false); choice.resolve(true); await rejected; await drain;
    expect(net.resolve).not.toHaveBeenCalled(); expect(net.get).not.toHaveBeenCalled();
  });
  it("times out the network only after approval, aborts the transport, and allows the next distinct read", async () => {
    vi.useFakeTimers(); const net = transport(), reader = new AiPublicReferenceReader(net, 15), choice = deferred<boolean>();
    reader.setConfirmation(() => choice.promise);
    net.resolve.mockImplementationOnce((_host, signal) => new Promise((_resolve, reject) => signal.addEventListener("abort", () => reject(Error("network stopped")), { once: true })));
    const pending = reader.read({ url }), rejected = expect(pending).rejects.toThrow("network stopped");
    await vi.advanceTimersByTimeAsync(100); expect(net.resolve).not.toHaveBeenCalled(); choice.resolve(true);
    await vi.advanceTimersByTimeAsync(16); await rejected; await reader.drain();
    reader.setConfirmation(async () => true); expect((await reader.read({ url })).url).toBe(url);
  });
  it("re-resolves and pins every permitted same-origin redirect", async () => {
    const net = transport(), reader = new AiPublicReferenceReader(net); reader.setConfirmation(async () => true);
    net.get.mockResolvedValueOnce({ ...page(), status: 302, location: "/new?lang=en" });
    const result = await reader.read({ url }); expect(result.url).toBe("https://docs.example.org/new?lang=en");
    expect(net.resolve).toHaveBeenCalledTimes(2); expect(net.get.mock.calls.map(call => call[0].href)).toEqual([url, result.url]);
  });
  it.each(["https://other.example.org/", "http://docs.example.org/", "https://127.0.0.1/", "/private?token=x"])("does not follow unsafe/cross-origin redirect %s", async location => {
    const net = transport(), reader = new AiPublicReferenceReader(net); reader.setConfirmation(async () => true);
    net.get.mockResolvedValue({ ...page(), status: 307, location }); await expect(reader.read({ url })).rejects.toThrow(); expect(net.get).toHaveBeenCalledOnce();
  });
  it("limits redirect loops, rejects missing locations, and rechecks mixed DNS on the next hop", async () => {
    const net = transport(), reader = new AiPublicReferenceReader(net); reader.setConfirmation(async () => true);
    net.get.mockResolvedValue({ ...page(), status: 301, location: "/again" }); await expect(reader.read({ url })).rejects.toThrow("次数超限"); expect(net.get).toHaveBeenCalledTimes(4);
    net.get.mockClear().mockResolvedValue({ ...page(), status: 308 }); await expect(reader.read({ url })).rejects.toThrow("缺少地址");
    net.get.mockClear().mockResolvedValue({ ...page(), status: 303, location: "/new" }); net.resolve.mockResolvedValueOnce([address]).mockResolvedValueOnce([{ address: "10.0.0.1", family: 4 }]);
    await expect(reader.read({ url })).rejects.toThrow("域名包含"); expect(net.get).toHaveBeenCalledOnce();
  });
  it.each([401, 403, 404, 429, 500, 204])("does not retry or bypass HTTP %s", async status => {
    const net = transport(), reader = new AiPublicReferenceReader(net); reader.setConfirmation(async () => true); net.get.mockResolvedValue({ ...page(), status });
    await expect(reader.read({ url })).rejects.toThrow(`HTTP ${status}`); expect(net.get).toHaveBeenCalledOnce();
  });
  it("reports truncation and does not claim that an empty JS shell was read", async () => {
    const net = transport(), reader = new AiPublicReferenceReader(net); reader.setConfirmation(async () => true);
    net.get.mockResolvedValueOnce({ ...page(), contentType: "text/markdown", bytes: Buffer.from("x".repeat(1001)) });
    expect(await reader.read({ url, maxCharacters: 1000 })).toMatchObject({ text: "x".repeat(1000), totalCharacters: 1001, truncated: true });
    net.get.mockResolvedValueOnce({ ...page(), bytes: Buffer.from('<script>run()</script><style>body{}</style>') });
    await expect(reader.read({ url })).rejects.toThrow("静态资料文本");
  });
});

describe("bounded non-executing text extraction", () => {
  it("removes non-content elements and decodes limited named/numeric entities without running anything", () => {
    const html = '<!--comment--><script>throw Error("never run")</script><style>hide</style><noscript>fallback</noscript><template>hidden</template><svg>drawing</svg><h1>A &lt; B &amp; C &#x4e2d;&#25991; &#0; &#xD800; &#9999999999;</h1>';
    expect(publicReferenceText(Buffer.from(html), "text/html; charset=UTF-8")).toBe("A < B & C 中文");
    expect(publicReferenceText(Buffer.from("# Markdown\n\n正文"), "text/markdown")).toBe("# Markdown 正文");
  });
  it.each(["application/json", "application/pdf", "image/png", "text/html; charset=gbk", "text/plain; charset=iso-8859-1", ""])("rejects unsupported MIME/charset %s", contentType => {
    expect(() => publicReferenceText(Buffer.from("text"), contentType)).toThrow();
  });
  it("rejects oversized, binary and malformed UTF-8 data even with a forged transport", () => {
    for (const bytes of [Buffer.alloc(AI_REFERENCE_MAX_BYTES + 1, 65), Buffer.from([0xc3, 0x28]), Buffer.from("binary\0text")]) expect(() => publicReferenceText(bytes, "text/plain")).toThrow();
  });
  it("handles bounded malformed HTML without repeatedly scanning to EOF for every opening angle bracket", () => {
    const text = "<script".repeat(140_000);
    expect(publicReferenceText(Buffer.from(text), "text/html")).toBe(text);
    expect(publicReferenceText(Buffer.from("<".repeat(AI_REFERENCE_MAX_BYTES)), "text/html")).toHaveLength(AI_REFERENCE_MAX_BYTES);
  });
});

describe("credential-free pinned native HTTPS transport", () => {
  const mockRequest = (body: (response: any, request: any) => void, headers: Record<string, string> = { "content-type": "text/plain" }) => {
    const request = new EventEmitter() as any, response = new EventEmitter() as any;
    response.headers = headers; response.statusCode = 200; response.destroy = vi.fn(() => queueMicrotask(() => response.emit("close")));
    request.destroy = vi.fn(() => queueMicrotask(() => { request.emit("error", Error("fixture request stopped")); request.emit("close"); }));
    request.end = vi.fn(() => queueMicrotask(() => { callback(response); body(response, request); }));
    let callback: (value: any) => void;
    const spy = vi.spyOn(https, "request").mockImplementation(((_url: URL, _options: any, onResponse: any) => { callback = onResponse; return request; }) as any);
    return { request, response, spy };
  };
  it("uses fixed TLS GET options and address pinning without cookies, auth, proxy, body or automatic redirects; waits actual close", async () => {
    const mocked = mockRequest(response => { response.emit("data", Buffer.from("static page")); response.emit("end"); });
    let ended = false; const signal = new AbortController().signal;
    const pending = aiPublicReferenceTransport.get(new URL(url), address, signal).then(result => { ended = true; return result; });
    await new Promise(resolve => setImmediate(resolve)); expect(ended).toBe(false);
    const options = mocked.spy.mock.calls[0][1] as any;
    expect(options).toMatchObject({ method: "GET", agent: false, family: 4, autoSelectFamily: false, rejectUnauthorized: true, maxHeaderSize: 16384, signal });
    expect(Object.keys(options.headers).sort()).toEqual(["Accept", "Accept-Encoding", "User-Agent"].sort()); expect(options.headers["Accept-Encoding"]).toBe("identity");
    const lookup = vi.fn(); options.lookup("docs.example.org", {}, lookup); expect(lookup).toHaveBeenCalledWith(null, address.address, 4);
    expect(mocked.request.end).toHaveBeenCalledWith(); mocked.request.emit("close"); expect((await pending).bytes.toString()).toBe("static page");
  });
  it.each(["compression", "length", "stream", "interrupted", "aborted"])("rejects %s and releases the actual request", async mode => {
    const headers = mode === "compression" ? { "content-encoding": "gzip" } : mode === "length" ? { "content-length": String(AI_REFERENCE_MAX_BYTES + 1) } : {};
    const mocked = mockRequest((response, request) => {
      if (mode === "stream") response.emit("data", Buffer.alloc(AI_REFERENCE_MAX_BYTES + 1));
      if (mode === "interrupted") { response.emit("error", Error("fixture only")); request.emit("close"); }
      if (mode === "aborted") { response.emit("aborted"); request.emit("close"); }
    }, headers);
    await expect(aiPublicReferenceTransport.get(new URL(url), address, new AbortController().signal)).rejects.toThrow();
    if (["compression", "length", "stream"].includes(mode)) expect(mocked.request.destroy).toHaveBeenCalled();
  });
  it("does not hang if HTTPS construction or request.end throws synchronously", async () => {
    const spy = vi.spyOn(https, "request").mockImplementation(() => { throw Error("must not leak raw secret error"); });
    await expect(aiPublicReferenceTransport.get(new URL(url), address, new AbortController().signal)).rejects.toThrow("无法启动");
    spy.mockRestore(); const mocked = mockRequest(() => {}); mocked.request.end.mockImplementation(() => { throw Error("fixture end failure"); });
    await expect(aiPublicReferenceTransport.get(new URL(url), address, new AbortController().signal)).rejects.toThrow("无法启动"); expect(mocked.request.destroy).toHaveBeenCalledOnce();
  });
  it("rejects a closed request even if no response or error event ever arrived", async () => {
    const mocked = mockRequest(() => {}); mocked.request.end.mockImplementation(() => queueMicrotask(() => mocked.request.emit("close")));
    await expect(aiPublicReferenceTransport.get(new URL(url), address, new AbortController().signal)).rejects.toThrow("已关闭");
  });
  it("uses a private resolver, collects both families, cancels on abort and fails closed on DNS errors", async () => {
    const cancel = vi.fn(), v4 = vi.fn().mockResolvedValue([address.address]), v6 = vi.fn().mockRejectedValue({ code: "ENODATA" });
    vi.spyOn(dns, "Resolver").mockImplementation(class { resolve4 = v4; resolve6 = v6; cancel = cancel; } as any);
    expect(await aiPublicReferenceTransport.resolve("docs.example.org", new AbortController().signal)).toEqual([address]);
    const abort = new AbortController(), answer = deferred<string[]>(); v4.mockReturnValueOnce(answer.promise);
    const pending = aiPublicReferenceTransport.resolve("docs.example.org", abort.signal), rejected = expect(pending).rejects.toThrow();
    abort.abort(); expect(cancel).toHaveBeenCalledOnce(); answer.resolve([address.address]); await rejected;
    v6.mockRejectedValueOnce({ code: "ETIMEOUT", message: "private resolver detail" });
    await expect(aiPublicReferenceTransport.resolve("docs.example.org", new AbortController().signal)).rejects.toThrow("解析失败");
  });
});
