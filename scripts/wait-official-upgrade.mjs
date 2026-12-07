// Test-only lease stdin adapter for Windows PTYs. Never reads CLI credentials,
// writes a lease to disk, includes it in argv, or echoes it to the terminal.
import { spawn } from "node:child_process";
const [entry, endpoint, taskId, projectId] = process.argv.slice(2);
if (!entry || new URL(endpoint).protocol !== "https:" || !/^[1-9]\d*$/.test(taskId) || !projectId) throw Error("Invalid runtime wait arguments");
if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdin.setEncoding("utf8"); process.stdin.resume();
process.stdout.write("Runtime lease stdin ready (input hidden)\n");
let buffered = "";
const lease = await new Promise((resolve, reject) => {
  const receive = chunk => {
    buffered += chunk;
    if (buffered.length > 16384) { process.stdin.off("data", receive); reject(Error("Oversized lease")); return; }
    if (!/[\r\n]/.test(buffered)) return;
    process.stdin.off("data", receive); const value = buffered.trim(); buffered = ""; resolve(value);
  };
  process.stdin.on("data", receive); process.stdin.once("end", () => reject(Error("Lease stdin ended")));
});
if (process.stdin.isTTY) process.stdin.setRawMode(false);
process.stdin.pause();
const env = { ...process.env, IDEASWORK_RUNTIME_DISABLE_OAUTH_SESSION: "1" };
delete env.IDEASWORK_RUNTIME_LEASE; delete env.IDEASWORK_RUNTIME_ENDPOINT;
const child = spawn(process.execPath, [entry, "--runtime-only", "runtime", "wait-result", "--query-api-code", "task_status",
  "--params-json", JSON.stringify({ task_id: Number(taskId), project_id: projectId }), "--completion-json", JSON.stringify({ field: "data.status", op: "eq", value: "SUCCESS" }),
  "--max-polls", "3", "--interval", "10", "--runtime-endpoint", endpoint, "--runtime-lease-stdin", "--json"],
{ env, stdio: ["pipe", "inherit", "inherit"], windowsHide: true });
child.stdin.end(lease);
child.once("error", () => { process.exitCode = 1; });
child.once("exit", code => { process.exitCode = code ?? 1; });
