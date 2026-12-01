import path from "node:path";

export function validateAiBaseUrl(value: string): string {
  let url: URL;
  try { url = new URL(value.trim()); } catch { throw new Error("请输入有效的 AI 服务地址"); }
  if (url.protocol !== "https:" || url.username || url.password || url.search || url.hash) {
    throw new Error("AI 服务地址必须使用 HTTPS，且不能包含凭据、查询参数或片段");
  }
  if (!url.hostname || /^(localhost|127\.|0\.|10\.|192\.168\.|169\.254\.|\[?::1\]?)/i.test(url.hostname)) {
    throw new Error("不能将 API Key 发送到本地或保留网络地址");
  }
  return url.toString().replace(/\/+$/, "");
}

export function redactAiError(value: unknown, secrets: string[] = []): string {
  let text = value instanceof Error ? value.message : String(value);
  for (const secret of secrets) if (secret) text = text.split(secret).join("[已隐藏]");
  return text.replace(/Bearer\s+[^\s"',;]+/gi, "Bearer [已隐藏]")
    .replace(/\bsk-[A-Za-z0-9_\-]{8,}/g, "[已隐藏]")
    .replace(/([?&](?:key|token|api_key|access_token)=)[^&\s]+/gi, "$1[已隐藏]")
    .slice(0, 1800);
}

/** Resolve only the bundled dependency, never PATH or another Codex installation. */
export function bundledCodexBinary(platform = process.platform, arch = process.arch, location: { packaged?: boolean; resourcesPath?: string } = {}): string {
  const targets: Record<string, string> = {
    "win32-x64": "x86_64-pc-windows-msvc", "win32-arm64": "aarch64-pc-windows-msvc",
    "darwin-x64": "x86_64-apple-darwin", "darwin-arm64": "aarch64-apple-darwin",
    "linux-x64": "x86_64-unknown-linux-musl", "linux-arm64": "aarch64-unknown-linux-musl",
  };
  const target = targets[`${platform}-${arch}`];
  if (!target) throw new Error(`不支持的 AI 引擎平台：${platform}/${arch}`);
  const packaged = location.packaged ?? Boolean(process.versions.electron && !(process as NodeJS.Process & { defaultApp?: boolean }).defaultApp);
  if (platform === "darwin" && packaged) {
    const resources = location.resourcesPath ?? (process as NodeJS.Process & { resourcesPath?: string }).resourcesPath;
    if (!resources || !path.isAbsolute(resources)) throw new Error("Mac AI 引擎安装资源缺失，请重新安装心影Pro");
    // Both architectures are explicit app resources, independent of whichever
    // optional npm package was installed on the build host. No PATH fallback.
    return path.join(resources, "ai-engine", `darwin-${arch}`, "vendor", target, "bin", "codex");
  }
  const packageRoot = path.dirname(require.resolve(`@openai/codex-${platform}-${arch}/package.json`));
  return path.join(packageRoot, "vendor", target, "bin", platform === "win32" ? "codex.exe" : "codex")
    .replace(/app\.asar([\\/])/, "app.asar.unpacked$1");
}
