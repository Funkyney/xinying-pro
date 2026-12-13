import fs from "node:fs/promises";
import path from "node:path";
import { createHash } from "node:crypto";

const id = "xinying-pro";
const markerName = ".xinying-pro-managed.json";
const digest = (source: string) => createHash("sha256").update(source).digest("hex");

const mobile = `window.dshMobile?.define?.({
  apiVersion: 1,
  id: "xinying-pro",
  activate(api) {
    return api.ui.registerSurface({ id: "xinying-pro-jobs", placement: "page", label: "心影Pro", mount(container) {
      const title = document.createElement("h2"); title.textContent = "心影Pro · 最近任务";
      const help = document.createElement("p"); help.textContent = "需要提交生成任务时，在 DeepSeek Harness 会话中使用心影Pro扩展并明确确认。";
      const button = document.createElement("button"); button.type = "button"; button.textContent = "刷新任务";
      const note = document.createElement("p"); note.setAttribute("role", "status");
      const list = document.createElement("ul");
      const labels = { draft: "草稿", queued: "排队中", submitting: "提交中", running: "生成中", completed: "已完成", failed: "失败", cancelled: "已取消", "needs-human": "需要人工处理", "needs-login": "需要登录" };
      let mounted = true;
      const refresh = async () => {
        button.disabled = true; note.textContent = "正在读取任务…";
        try {
          const jobs = await api.host.invoke("recent-jobs", {});
          if (!mounted) return;
          const rows = jobs.map(job => {
            const li = document.createElement("li");
            const status = Object.hasOwn(labels, job.status) ? labels[job.status] : "状态未知";
            const progress = typeof job.progress === "number" ? " · " + job.progress + "%" : "";
            li.textContent = status + progress + " · " + job.id + (job.updatedAt ? " · " + new Date(job.updatedAt).toLocaleString() : "");
            return li;
          });
          list.replaceChildren(...rows);
          note.textContent = rows.length ? "" : "暂无任务。";
        } catch {
          if (mounted) note.textContent = "读取失败，请在电脑上确认心影Pro和移动扩展可用。";
        } finally {
          if (mounted) button.disabled = false;
        }
      };
      button.addEventListener("click", refresh);
      container.append(title, help, button, note, list);
      void refresh();
      return () => { mounted = false; button.removeEventListener("click", refresh); container.replaceChildren(); };
    } });
  },
});
`;

function contents(runtime: { appExecutable: string; cliEntry: string; appVersion: string }) {
  return {
    "extension.json": JSON.stringify({ schemaVersion: 1, id, name: "心影Pro", version: runtime.appVersion, description: "在已配对的手机中查看本机心影Pro任务" }) + "\n",
    "mobile.js": mobile,
    "host.mjs": `import { execFile } from "node:child_process";
import { promisify } from "node:util";
const run = promisify(execFile);
const executable = ${JSON.stringify(runtime.appExecutable)};
const entry = ${JSON.stringify(runtime.cliEntry)};
const env = { ELECTRON_RUN_AS_NODE: "1", XINYING_CLI_ASCII_JSON: "1" };
for (const key of ["PATH", "SystemRoot", "WINDIR", "TEMP", "TMP", "HOME", "USERPROFILE", "APPDATA", "LOCALAPPDATA", "XDG_CONFIG_HOME", "XDG_DATA_HOME", "LANG", "LC_ALL"]) {
  if (process.env[key]) env[key] = process.env[key];
}
export default function activate(api) {
  api.action("recent-jobs", {
    timeoutMs: 12000,
    input: { parse(value) {
      if (!value || typeof value !== "object" || Array.isArray(value) || Object.keys(value).length) throw new Error("此查询无需参数");
      return {};
    } },
    async run({ signal }) {
      try {
        const { stdout } = await run(executable, [entry, "job", "list", "--limit", "20"], {
          signal, timeout: 10000, maxBuffer: 256 * 1024, windowsHide: true,
          env,
        });
        const response = JSON.parse(stdout);
        if (response?.ok !== true || !Array.isArray(response.data)) throw new Error("invalid job response");
        return response.data.slice(0, 20).flatMap(job => {
          if (!job || typeof job.id !== "string" || !/^[a-zA-Z0-9_-]{1,64}$/.test(job.id)) return [];
          return [{ id: job.id, status: typeof job.status === "string" ? job.status.slice(0, 32) : "",
            progress: typeof job.progress === "number" && job.progress >= 0 && job.progress <= 100 ? job.progress : null,
            updatedAt: typeof job.updatedAt === "string" && Number.isFinite(Date.parse(job.updatedAt)) ? job.updatedAt : null }];
        });
      } catch { throw new Error("心影Pro任务读取失败"); }
    },
  });
}
`,
  };
}

type Runtime = Parameters<typeof contents>[0];

async function stat(file: string) {
  try { return await fs.lstat(file); }
  catch (error) { if ((error as NodeJS.ErrnoException).code === "ENOENT") return null; throw error; }
}

async function readOwned(directory: string) {
  if (!(await stat(directory))?.isDirectory()) throw new Error("存在同名的 DSH Mobile 扩展，已保留");
  const marker = path.join(directory, markerName);
  if (!(await stat(marker))?.isFile()) throw new Error("存在同名的 DSH Mobile 扩展，已保留");
  const raw = await fs.readFile(marker, "utf8");
  const state = JSON.parse(raw);
  const fileNames = ["extension.json", "host.mjs", "mobile.js"];
  if (state?.managedBy !== "xinying-pro" || !state.files || Object.keys(state.files).sort().join() !== fileNames.join()) throw new Error("存在同名的 DSH Mobile 扩展，已保留");
  if ((await fs.readdir(directory)).sort().join() !== [markerName, ...fileNames].join()) throw new Error("DSH Mobile 扩展含有自定义文件，已保留");
  for (const name of fileNames) {
    const file = path.join(directory, name);
    if (!(await stat(file))?.isFile() || digest(await fs.readFile(file, "utf8")) !== state.files[name]) throw new Error("DSH Mobile 扩展已被手动更改，已保留");
  }
  return raw;
}

export async function installDshMobileExtension(dshHome: string, runtime: Runtime) {
  // Reuse the original plugin's extension directory. No access channel,
  // pairing, certificate, firewall or device store is created or edited.
  const stateRoot = path.join(dshHome, "mobile-access");
  if (!(await stat(stateRoot))?.isDirectory()) throw new Error("请先在 DeepSeek Harness 中启用 DSH Mobile，再安装心影Pro手机页");
  const parent = path.join(stateRoot, "extensions");
  await fs.mkdir(parent, { recursive: true });
  if (!(await stat(parent))?.isDirectory()) throw new Error("DSH Mobile 扩展目录不是普通目录");
  const target = path.join(parent, id);
  const previous = await stat(target) ? await readOwned(target) : null;
  const files = contents(runtime);
  const marker = JSON.stringify({ managedBy: "xinying-pro", files: Object.fromEntries(Object.entries(files).map(([key, source]) => [key, digest(source)])) }) + "\n";
  if (previous === marker) return;
  const temporary = await fs.mkdtemp(path.join(stateRoot, ".xinying-pro-stage-"));
  const staging = path.join(temporary, "extension");
  const backup = path.join(temporary, "previous");
  let moved = false;
  let keepBackup = false;
  try {
    await fs.mkdir(staging);
    for (const [name, source] of Object.entries({ ...files, [markerName]: marker })) await fs.writeFile(path.join(staging, name), source, { flag: "wx", mode: 0o600 });
    if (previous !== null) {
      if (await readOwned(target) !== previous) throw new Error("手机扩展在安装期间有更改");
      await fs.rename(target, backup);
      moved = true;
    } else if (await stat(target)) throw new Error("检测到另一项安装，已保留");
    await fs.rename(staging, target);
  } catch (error) {
    if (moved) {
      try { if (await stat(target)) throw new Error("扩展目录已存在"); await fs.rename(backup, target); }
      catch { keepBackup = true; throw new Error("恢复失败，安装前的扩展保留于 " + backup, { cause: error }); }
    }
    throw error;
  } finally {
    if (!keepBackup) await fs.rm(temporary, { recursive: true, force: true }).catch(() => undefined);
  }
}

