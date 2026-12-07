import { AppError } from "../../core/errors";
import type { OfficialMcpToolCatalog } from "../../shared/contracts";
import { inspectOfficialCapabilityContract } from "./capability-inspection";
import { surveyOfficialNavigationDeclarations } from "./navigation-declarations";

const object = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);
const invalid = () => new AppError("OFFICIAL_TOOL_CATALOG_INVALID", "官方 MCP 原生工具目录或分页无法核实；未将不完整结果当作不支持，未执行任何发现的工具");

/** Only fixed structural metadata crosses IPC. Descriptions, examples,
 * annotations, raw schemas, context references and cursors never do. In
 * particular readOnlyHint is not trusted as permission to execute a tool. */
export async function readOfficialToolCatalog(query: (cursor?: string) => Promise<unknown>, assertCurrent: () => void): Promise<OfficialMcpToolCatalog["items"]> {
  const items: OfficialMcpToolCatalog["items"] = [], names = new Set<string>(), cursors = new Set<string>();
  let cursor: string | undefined;
  for (let page = 0; page < 100; page++) {
    assertCurrent(); const result = await query(cursor); assertCurrent();
    if (!object(result) || !Array.isArray(result.tools) || result.tools.length > 512) throw invalid();
    try { if (Buffer.byteLength(JSON.stringify(result), "utf8") > 4 * 1024 * 1024) throw invalid(); }
    catch { throw invalid(); }
    for (const value of result.tools) {
      if (!object(value) || typeof value.name !== "string" || !/^[A-Za-z][A-Za-z0-9_.-]{0,127}$/.test(value.name)
        || names.has(value.name) || names.size >= 512) throw invalid();
      let inputProjection: OfficialMcpToolCatalog["items"][number]["inputProjection"] = { status: "unresolved" };
      if (object(value.inputSchema)) {
        try { inputProjection = inspectOfficialCapabilityContract({ api_code: "native_tool", request_schema: value.inputSchema }, "native_tool").requestProjection; }
        catch { /* Preserve a declared tool without pretending its input is understood. */ }
      }
      names.add(value.name);
      items.push({ name: value.name, inputProjection, navigationDeclarations: {
        request: surveyOfficialNavigationDeclarations(value.inputSchema), response: surveyOfficialNavigationDeclarations(value.outputSchema),
      } });
    }
    if (!Object.hasOwn(result, "nextCursor")) {
      assertCurrent(); return items.sort((left, right) => left.name.localeCompare(right.name, "en"));
    }
    if (!result.tools.length || typeof result.nextCursor !== "string" || !result.nextCursor.length || result.nextCursor.length > 16_384
      || /[\u0000-\u001f\u007f]/.test(result.nextCursor) || cursors.has(result.nextCursor)) throw invalid();
    cursor = result.nextCursor; cursors.add(cursor);
  }
  throw invalid();
}
