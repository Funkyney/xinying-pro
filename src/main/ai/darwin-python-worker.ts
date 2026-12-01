import fs from "node:fs";
import path from "node:path";
import { parentPort, workerData } from "node:worker_threads";
import { DARWIN_PYTHON_RECIPE, darwinPythonSource, readPinnedDarwinPythonArchive, stageDarwinPythonCandidate, type DarwinPythonTarget } from "./darwin-python-archive";

export interface DarwinPythonWorkerInput {
  stateRoot: string; archive: string; target: DarwinPythonTarget; cancellation: SharedArrayBuffer;
}

/** Trusted preparation only. Never execute Python, pip, Skill code or hooks;
 * never download, repair a modified cache, remove quarantine or change signing.
 * Cancellation is cooperative at entry/file boundaries, not Worker.terminate(). */
async function prepare(input: DarwinPythonWorkerInput): Promise<void> {
  if (!parentPort || !(input.cancellation instanceof SharedArrayBuffer) || input.cancellation.byteLength !== 4) throw Error("Mac Python 后台请求无效");
  darwinPythonSource(input.target);
  if (!path.isAbsolute(input.stateRoot) || !path.isAbsolute(input.archive)) throw Error("Mac Python 准备路径必须为绝对路径");
  const cancellation = new Int32Array(input.cancellation);
  const assertActive = () => { if (Atomics.load(cancellation, 0)) throw Error("Mac Python 准备已停止；没有启动脚本，暂存文件可能保留"); };
  assertActive();
  // Read and pin the ORIGINAL first. Missing/corrupt packaged assets must not
  // produce even a new cache, let alone fall back to an external interpreter.
  const archive = await readPinnedDarwinPythonArchive(input.archive, input.target, assertActive).catch((error: NodeJS.ErrnoException) => {
    if (error.code === "ENOENT") throw Error("安装资源缺少固定的 Mac Python 原始归档，请修复安装或检查开发资源；未使用系统 PATH 或自动下载。");
    throw error;
  });
  let parent = input.stateRoot;
  for (const segment of ["", "python-runtime-cache", DARWIN_PYTHON_RECIPE.releaseTag]) {
    assertActive();
    if (segment) {
      parent = path.join(parent, segment);
      if (!fs.existsSync(parent)) fs.mkdirSync(parent, { mode: 0o700 });
    }
    const stat = fs.lstatSync(parent);
    if (!stat.isDirectory() || stat.isSymbolicLink() || fs.realpathSync(parent) !== parent
      || process.platform !== "win32" && (stat.mode & 0o077) !== 0) throw Error("Mac Python 缓存父目录不是实际私有文件夹");
  }
  stageDarwinPythonCandidate(parent, archive, assertActive);
  assertActive();
}

if (parentPort) {
  void prepare(workerData as DarwinPythonWorkerInput).then(
    () => parentPort!.postMessage({ ok: true }),
    error => { parentPort!.postMessage({ ok: false, error: error instanceof Error ? error.message : "Mac Python 准备失败" }); process.exitCode = 1; }
  );
}
