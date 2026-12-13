import fs from "node:fs";
import path from "node:path";
import { spawn } from "node:child_process";
import { AI_MODEL } from "../../shared/ai-contracts";
import { bundledCodexBinary } from "./security";
import { CodexRpc, type RpcProcess } from "./rpc";
import { assertNoManagedRecoveryHold } from "../../core/recovery-hold";

export interface AiRuntimeConnection { baseUrl: string; token: string; toolsEnabled?: boolean; model?: string }
export class AiRuntime {
  constructor(private readonly stateRoot: string, private readonly resolveBinary = bundledCodexBinary) {}
  available(): boolean { try { return fs.existsSync(this.resolveBinary()); } catch { return false; } }
  launch(connection: AiRuntimeConnection): CodexRpc {
    // The private engine must not bypass the application's persistent restore
    // hold by opening/migrating a staged profile before SQLite is opened.
    assertNoManagedRecoveryHold(path.join(path.dirname(this.stateRoot), "xinying.sqlite3"));
    const engineRoot = path.join(this.stateRoot, "engine");
    const profileRoot = path.join(this.stateRoot, "profile");
    const cwd = path.join(this.stateRoot, "workspace");
    fs.mkdirSync(engineRoot, { recursive: true, mode: 0o700 });
    fs.mkdirSync(cwd, { recursive: true, mode: 0o700 });
    for (const directory of [profileRoot, path.join(profileRoot, "AppData", "Roaming"), path.join(profileRoot, "AppData", "Local")]) fs.mkdirSync(directory, { recursive: true, mode: 0o700 });
    const overrides: Record<string, unknown> = {
      model: connection.model ?? AI_MODEL, model_provider: "xinying_pro", approval_policy: "on-request", sandbox_mode: "read-only",
      "model_providers.xinying_pro.name": "心影Pro API bridge",
      "model_providers.xinying_pro.base_url": connection.baseUrl,
      "model_providers.xinying_pro.env_key": "XINYING_AI_SESSION_KEY",
      "model_providers.xinying_pro.wire_api": "responses",
      "model_providers.xinying_pro.request_max_retries": 0,
      "model_providers.xinying_pro.stream_max_retries": 0,
      "shell_environment_policy.inherit": "none", "shell_environment_policy.ignore_default_excludes": false,
      "features.hooks": false, "features.multi_agent": false, "features.shell_snapshot": false,
      // Pin the private engine's complete plugin gate as well as its remote
      // catalog: remote_plugin=false alone still syncs local Git marketplaces.
      "features.plugins": false, "features.remote_plugin": false, "features.apps": false, web_search: "disabled",
      "features.skip_host_skill_discovery": true, "features.skill_mcp_dependency_install": false,
      "plugins._default.enabled": false,
      "features.code_mode.enabled": false, "features.shell_tool": false,
      "features.code_mode.direct_only_tool_namespaces": ["mcp__xinying_pro"],
      "skills.include_instructions": false, "skills.bundled.enabled": false,
      // Skill changes must unload and resume the same persistent thread rather
      // than waiting the default 60s or retaining its old config snapshot.
      thread_unload_delay_secs: 0,
      "analytics.enabled": false, "feedback.enabled": false, project_root_markers: [],
    };
    const args = Object.entries(overrides).flatMap(([key, value]) => ["-c", `${key}=${JSON.stringify(value)}`]);
    if (connection.toolsEnabled) {
      // Native approval and deterministic uploads may exceed the engine's
      // default 60s tool timeout. The turn's own 10-minute cancellation still
      // applies; a tool timeout must never be treated as permission to replay.
      const tools: Record<string, unknown> = { "mcp_servers.xinying_pro.url": connection.baseUrl.replace(/\/v1$/, "/mcp"), "mcp_servers.xinying_pro.bearer_token_env_var": "XINYING_AI_SESSION_KEY", "mcp_servers.xinying_pro.startup_timeout_sec": 10, "mcp_servers.xinying_pro.tool_timeout_sec": 600, "mcp_servers.xinying_pro.omit_tools_from": ["code_mode", "deferred"] };
      args.push(...Object.entries(tools).flatMap(([key, value]) => ["-c", `${key}=${JSON.stringify(value)}`]));
    }
    args.push("app-server", "--listen", "stdio://");
    // An allowlist, not a copy of process.env: never inherit the host's model/credential variables.
    const env: NodeJS.ProcessEnv = {};
    for (const name of ["PATH", "Path", "SystemRoot", "WINDIR", "COMSPEC", "PATHEXT", "TEMP", "TMP", "LANG", "LC_ALL"]) {
      if (process.env[name]) env[name] = process.env[name];
    }
    // Official per-child state-home setting; the parent environment and external Codex are unchanged.
    env["CODEX_HOME"] = engineRoot;
    // Child-only profile isolation; Windows can still resolve an OS known-folder,
    // so skills.include_instructions=false also suppresses the external catalog.
    // Only the Pro-owned Skill explicitly selected by the service enters a turn.
    env.HOME = profileRoot; env.USERPROFILE = profileRoot;
    env.APPDATA = path.join(profileRoot, "AppData", "Roaming"); env.LOCALAPPDATA = path.join(profileRoot, "AppData", "Local");
    env.XINYING_AI_SESSION_KEY = connection.token;
    const child = spawn(this.resolveBinary(), args, { cwd, env, windowsHide: true, shell: false, stdio: ["pipe", "pipe", "pipe"] });
    return new CodexRpc(child as RpcProcess);
  }
  cwd(): string { return path.join(this.stateRoot, "workspace"); }
  root(): string { return this.stateRoot; }
}
