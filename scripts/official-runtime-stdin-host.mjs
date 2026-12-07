// Local verification helper only. The host supplies a short-lived lease on
// stdin; it is never placed in argv, a file, stdout or the child's environment.
import { spawn } from "node:child_process";
import path from "node:path";
import fs from "node:fs";

const [entry, ...args] = process.argv.slice(2);
if (!entry || !path.isAbsolute(entry)
  || !(args[0] === "--runtime-only" && (args[1] === "material" && args[2] === "upload"
    || args[1] === "runtime" && args[2] === "wait-result"))
  || !args.includes("--runtime-lease-stdin")) throw Error("Expected an explicit Runtime Core upload/wait command");

// Avoid shell-dependent JSON quote rewriting on Windows. This expands only
// explicit JSON argument files, never credentials or arbitrary CLI options.
for (let i = 0; i < args.length - 1; i++) {
  if (!["--params-json", "--completion-json", "--tasks-json"].includes(args[i]) || !args[i + 1].startsWith("@")) continue;
  const file = args[i + 1].slice(1);
  if (!path.isAbsolute(file) || fs.statSync(file).size > 64 * 1024) throw Error("Expected a bounded absolute JSON argument file");
  args[i + 1] = JSON.stringify(JSON.parse(fs.readFileSync(file, "utf8")));
}

const endpointAt = args.indexOf("--runtime-endpoint");
const endpoint = new URL(args[endpointAt + 1]);
if (endpointAt < 0 || endpoint.origin !== "https://www.blueaivideo.com" || endpoint.username || endpoint.password || endpoint.hash) throw Error("Invalid official lease endpoint");

// Disable terminal echo BEFORE requesting the lease. PTY input must never echo
// a lease into the transcript. Piped stdin needs no terminal manipulation.
if (process.stdin.isTTY) process.stdin.setRawMode(true);
process.stdout.write("RUNTIME_STDIN_READY\n");
let lease = "", started = false;
const restore = () => { if (process.stdin.isTTY) process.stdin.setRawMode(false); process.stdin.pause(); };
process.stdin.setEncoding("utf8");
const timer = setTimeout(() => { restore(); process.stderr.write("Runtime lease input timed out\n"); process.exit(1); }, 60_000);
process.stdin.on("data", chunk => {
  if (started) return;
  lease += chunk;
  if (lease.length > 32_768 || lease.includes("\u0003")) { clearTimeout(timer); restore(); process.exit(1); }
  const end = lease.search(/[\r\n]/);
  if (end < 0) return;
  started = true; clearTimeout(timer); lease = lease.slice(0, end);
  if (!lease || /\s/.test(lease)) { restore(); process.exit(1); }
  const child = spawn(process.execPath, [entry, ...args], {
    shell: false, windowsHide: true, stdio: ["pipe", "pipe", "pipe"],
    env: { ...process.env, IDEASWORK_RUNTIME_DISABLE_OAUTH_SESSION: "1", IDEASWORK_RUNTIME_LEASE: "", IDEASWORK_RUNTIME_ENDPOINT: "" },
  });
  let stdout = "", stderr = "";
  child.stdout.setEncoding("utf8"); child.stderr.setEncoding("utf8");
  child.stdout.on("data", chunk => { stdout += chunk; });
  child.stderr.on("data", chunk => { stderr += chunk; });
  child.stdin.on("error", () => {});
  child.once("error", () => { restore(); process.stderr.write("Official Runtime could not start; no retry\n"); process.exitCode = 1; });
  child.once("close", code => {
    const redact = value => value.split(lease).join("[REDACTED]");
    restore(); process.stdout.write(redact(stdout)); process.stderr.write(redact(stderr)); lease = "";
    process.exitCode = code ?? 1;
  });
  child.stdin.end(`${lease}\n`);
});
process.stdin.resume();
