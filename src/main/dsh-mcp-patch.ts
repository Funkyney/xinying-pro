import { isDeepStrictEqual } from "node:util";
import { isMap, isScalar, isSeq, parseDocument, visit } from "yaml";

export const DSH_MCP_SERVER_NAME = "xinying_pro_local";
const ENTRY_ID = "xinying-pro-local-mcp";

interface McpRuntime {
  appExecutable: string;
  mcpEntry: string;
}

function insertion(runtime: McpRuntime) {
  return { insert: [{ id: ENTRY_ID, name: "@deepseek-ai/dsh-mcp-client", config: {
    serverName: DSH_MCP_SERVER_NAME,
    transport: "stdio",
    command: runtime.appExecutable,
    args: [runtime.mcpEntry],
    env: { ELECTRON_RUN_AS_NODE: "1", XINYING_APP_EXECUTABLE: runtime.appExecutable },
    startupTimeoutMs: 30_000,
    toolCallTimeoutMs: 3_600_000,
  } }] };
}

function afterLine(text: string, offset: number): number {
  if (offset === 0 || text[offset - 1] === "\n") return offset;
  const index = text.indexOf("\n", offset);
  return index < 0 ? text.length : index + 1;
}

/** Splice only our entry. In particular DSH's !!js tags are parsed, never evaluated or rewritten. */
export function planDshMcpPatch(text: string, runtime: McpRuntime, installed: McpRuntime | null) {
  const doc = parseDocument(text, { prettyErrors: false });
  const content = doc.contents;
  const sequence = isSeq(content) ? content : null;
  if (doc.errors.length || (!sequence && content !== null && !(isScalar(content) && content.value === null))) {
    return { configured: false, next: text, conflict: "DeepSeek Harness 的 cordis.patch.yml 无法作为补丁列表读取。请在修复配置后再安装。" };
  }

  const oldInsertion = installed ? insertion(installed) : null;
  const owned = oldInsertion ? sequence?.items.find((item) => {
    if (!isMap(item) || item.items.length !== 1) return false;
    const entries = item.get("insert", true);
    if (!isSeq(entries) || entries.items.length !== 1) return false;
    const entry = entries.items[0];
    return isMap(entry) && entry.get("id") === ENTRY_ID && isDeepStrictEqual(item.toJSON(), oldInsertion);
  }) : undefined;
  let conflict = false;
  visit(doc, {
    Node(_key, node) { if (node === owned) return visit.SKIP; },
    Scalar(_key, node) {
      if (node.value === ENTRY_ID || node.value === DSH_MCP_SERVER_NAME) conflict = true;
    },
  });
  if (conflict) {
    return { configured: false, next: text, conflict: "DeepSeek Harness 配置中存在同名的手动 MCP 设置，心影Pro未覆盖。" };
  }

  const entry = insertion(runtime);
  if (owned?.range) {
    const [start, end] = owned.range;
    const configured = isDeepStrictEqual(entry, oldInsertion);
    return { configured, next: configured ? text : text.slice(0, start) + JSON.stringify(entry) + text.slice(end), conflict: null };
  }
  const json = JSON.stringify(entry);
  const newline = text.includes("\r\n") ? "\r\n" : "\n";
  let next: string;
  if (sequence?.flow && sequence.range) {
    const start = sequence.range[0] + 1;
    next = text.slice(0, start) + json + (sequence.items.length ? ", " : "") + text.slice(start);
  } else if (sequence?.range) {
    const [start, end] = sequence.range;
    const indent = " ".repeat(start - (text.lastIndexOf("\n", start - 1) + 1) - (start === 1 && text.startsWith("\uFEFF") ? 1 : 0));
    const offset = afterLine(text, end);
    const prefix = text.slice(0, offset);
    next = prefix + (prefix.endsWith("\n") ? "" : newline) + indent + "- " + json + newline + text.slice(offset);
  } else if (content?.range && content.range[1] > content.range[0]) {
    const [start, end] = content.range;
    next = text.slice(0, start) + "[" + json + "]" + text.slice(end);
  } else {
    const offset = doc.range?.[1] ?? text.length;
    const prefix = text.slice(0, offset);
    next = prefix + (prefix && !prefix.endsWith("\n") ? newline : "") + "- " + json + newline + text.slice(offset);
  }
  if (parseDocument(next).errors.length) {
    return { configured: false, next: text, conflict: "无法安全合并 DeepSeek Harness 的 cordis.patch.yml。原来的配置已保留。" };
  }
  return { configured: false, next, conflict: null };
}

