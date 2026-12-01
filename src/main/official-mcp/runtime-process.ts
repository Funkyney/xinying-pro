import { spawn } from "node:child_process";
import path from "node:path";
import { AppError } from "../../core/errors";

/** A wrapper close alone is insufficient on Windows. Require the owned host's
 * close proof for its children as well as host close; never replay a process. */
export function runOfficialRuntimeProcess(script: string, args: string[], stdin: string, timeout: number, cwd: string): Promise<string> {
  return new Promise((resolve, reject) => {
    const env = Object.fromEntries(Object.entries(process.env).filter(([key]) => !/TOKEN|SECRET|PASSWORD|API_KEY|IDEASWORK_RUNTIME/i.test(key)));
    let child: ReturnType<typeof spawn>;
    const failed = () => new AppError("OFFICIAL_RUNTIME_FAILED", "官方组件执行失败；请检查组件安装、网络与官方权限，未切换身份或自动重放");
    try {
      child = spawn(process.execPath, [path.join(__dirname, "runtime-host.js"), script, ...args], { cwd, env: { ...env, ELECTRON_RUN_AS_NODE: "1", IDEASWORK_RUNTIME_DISABLE_OAUTH_SESSION: "1" }, windowsHide: true, shell: false, stdio: ["pipe", "pipe", "pipe", "ipc"] });
    } catch { reject(new AppError("OFFICIAL_RUNTIME_FAILED", "无法启动官方上传组件")); return; }
    let stdout = "", outputBytes = 0, closed = false, terminationRequested = false, spawnFailed = false, failure: AppError | undefined;
    let closeProof: { started: number; closed: number; stopped: boolean } | undefined;
    const stop = (error: AppError) => {
      if (closed) return;
      failure ??= error;
      stdout = ""; // Do not retain lease-bearing or untrusted partial output.
      clearTimeout(timer);
      if (terminationRequested) return;
      terminationRequested = true;
      // Never kill the launcher: Windows can leave the native upload alive.
      // The host stops the processes it owns and remains alive until close.
      try { if (child.connected) child.send?.({ type: "stop" }, () => undefined); } catch { /* Missing proof remains unknown. */ }
    };
    const timer = setTimeout(() => stop(new AppError("OFFICIAL_RUNTIME_TIMEOUT", "官方上传组件超时；结果可能未知，未自动重放")), timeout);
    child.on("error", () => { if (!child.pid) spawnFailed = true; stop(new AppError("OFFICIAL_RUNTIME_FAILED", "无法启动或关闭官方上传组件")); });
    child.on("message", message => {
      const proof = message as Record<string, unknown> | null;
      if (!proof || typeof proof !== "object" || proof.type !== "runtime-closed") return;
      if (closeProof || Object.keys(proof).sort().join(",") !== "closed,started,stopped,type"
        || !Number.isSafeInteger(proof.started) || !Number.isSafeInteger(proof.closed)
        || (proof.started as number) < 0 || (proof.started as number) > 100_000 || proof.started !== proof.closed || typeof proof.stopped !== "boolean") {
        stop(failed()); return;
      }
      closeProof = { started: proof.started as number, closed: proof.closed as number, stopped: proof.stopped };
    });
    child.once("close", (code, signal) => {
      closed = true; clearTimeout(timer);
      if (!closeProof && !spawnFailed) reject(new AppError("OFFICIAL_RUNTIME_OWNERSHIP_UNKNOWN", "官方上传进程的关闭状态无法确认；未自动重放或视为安全收尾，请核对后台进程"));
      else if (failure) reject(failure);
      else if (closeProof?.stopped || code !== 0 || signal) reject(failed());
      else resolve(stdout);
      stdout = "";
    });
    child.stdout!.setEncoding("utf8");
    child.stdout!.on("data", chunk => {
      if (closed || failure) return;
      const text = String(chunk); outputBytes += Buffer.byteLength(text, "utf8");
      if (outputBytes > 2 * 1024 * 1024) stop(new AppError("OFFICIAL_RUNTIME_OUTPUT_INVALID", "官方上传组件输出超过安全限制"));
      else stdout += text;
    });
    child.stdout!.on("error", () => stop(failed()));
    child.stderr!.on("error", () => stop(failed()));
    child.stderr!.resume(); // Never log lease, credentials, or native error text.
    child.stdin!.on("error", () => stop(failed()));
    try { child.stdin!.end(stdin); } catch { stop(failed()); }
  });
}
