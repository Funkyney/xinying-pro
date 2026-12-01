import { spawn } from "node:child_process";
import path from "node:path";
import { verifyOfficialRuntimeBinary } from "./runtime-installation";
import { officialRuntimeNativeCommandAllowed } from "./runtime-native-command";

// Loaded only by Pro's owned runtime-host, never the application main. Keep a
// narrower allowlist than the upstream CLI; OAuth, context changes, arbitrary
// scripts, runtime leases from the environment and CLI login are not routes.
const [, , binary, ...args] = process.argv;
try {
  if (!binary || !path.isAbsolute(binary) || !officialRuntimeNativeCommandAllowed(args)
    || process.env.IDEASWORK_RUNTIME_DISABLE_OAUTH_SESSION !== "1" || process.env.IDEASWORK_RUNTIME_LEASE || process.env.IDEASWORK_RUNTIME_ENDPOINT) throw new Error("Invalid Runtime invocation");
  verifyOfficialRuntimeBinary(binary);
  const child = spawn(binary, args, { stdio: "inherit", env: process.env, windowsHide: true, shell: false });
  child.once("error", () => { process.exitCode = 1; });
  child.once("close", (code, signal) => { process.exitCode = signal ? 1 : code ?? 1; });
} catch { process.exitCode = 1; }
