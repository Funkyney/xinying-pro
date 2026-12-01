import childProcess from "node:child_process";
import path from "node:path";

// A Pro-owned Node host, never the desktop main. It runs the official launcher
// unchanged, but owns its asynchronous children and reports numeric close proof.
const [, , script, ...args] = process.argv;
if (!script || !path.isAbsolute(script) || !process.send) throw new Error("Invalid official runtime host entry");
const children = new Set<childProcess.ChildProcess>(), observed = new WeakSet<childProcess.ChildProcess>();
const terminationRequested = new WeakSet<childProcess.ChildProcess>();
const originalExit = process.exit.bind(process);
let started = 0, closed = 0, stopping = false, finalizing = false, exitRequested = false;
const onDisconnect = () => stop();
const finish = () => {
  if (finalizing || children.size) return;
  finalizing = true;
  process.off("disconnect", onDisconnect);
  const complete = () => {
    if (process.connected) process.disconnect();
    if (exitRequested || stopping) originalExit(process.exitCode);
  };
  if (!process.connected) { complete(); return; }
  process.channel?.ref();
  try { process.send!({ type: "runtime-closed", started, closed, stopped: stopping }, complete); }
  catch { complete(); }
};
const stop = () => {
  stopping = true; process.exitCode = 1;
  for (const child of children) {
    if (terminationRequested.has(child)) continue;
    terminationRequested.add(child);
    try { child.kill(); } catch { /* Ownership remains until close. */ }
  }
  finish();
};
const track = (child: childProcess.ChildProcess) => {
  if (observed.has(child)) return child;
  observed.add(child); children.add(child); started++; process.channel?.ref();
  child.on("error", () => { process.exitCode = 1; });
  child.once("close", () => {
    children.delete(child); closed++;
    if (!children.size) process.channel?.unref();
    if (stopping || exitRequested) finish();
  });
  return child;
};
for (const name of ["spawn", "exec", "execFile", "fork"] as const) {
  const original = childProcess[name];
  (childProcess as any)[name] = (...values: any[]) => {
    if (stopping) throw new Error("Official runtime host is stopping");
    return track(Reflect.apply(original, childProcess, values));
  };
}
process.on("disconnect", onDisconnect);
process.on("message", message => {
  if (message && typeof message === "object" && Object.keys(message).length === 1 && (message as { type?: unknown }).type === "stop") stop();
});
process.on("uncaughtException", stop);
process.on("unhandledRejection", stop);
process.channel?.unref();
process.on("beforeExit", finish);
// npm's normal completion can call process.exit(). It must not skip owned
// children or the close proof. A live child at explicit exit is a stopped run.
process.exit = ((code?: number | string | null) => {
  if (code !== undefined && code !== null) process.exitCode = code;
  exitRequested = true;
  if (children.size) stop(); else finish();
}) as typeof process.exit;
process.argv = [process.execPath, script, ...args];
try { require(script); } catch { stop(); }
