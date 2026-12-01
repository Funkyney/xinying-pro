import { AppError } from "../core/errors";

/** Shared by visible navigation and submission. Normalize the entry, never
 * create/adopt a session or replace the selected project/conversation IDs. */
export function webGenerationUrl(value: string): URL {
  let url: URL;
  try { url = new URL(value); } catch { throw invalid(); }
  if (url.protocol !== "https:" || url.hostname !== "blueaivideo.com" || url.port || url.username || url.password
    || !["/avpAgent", "/agentlab"].includes(url.pathname)) throw invalid();
  for (const key of ["projectId", "sessionId"]) {
    const values = url.searchParams.getAll(key);
    if (values.length > 1 || (key === "projectId" && values.length !== 1)
      || values.some(item => !item || item.trim() !== item)) throw invalid();
  }
  url.pathname = "/agentlab";
  url.searchParams.set("tab", "generation");
  url.searchParams.delete("view");
  url.searchParams.delete("homeView");
  // Keep read-only/evaluation flags: editor checks must refuse these links,
  // never silently turn them into an editable conversation.
  return url;
}

const invalid = () => new AppError("GENERATION_TARGET_MISMATCH", "心影生成链接缺少唯一有效的项目或会话标识，未打开、上传或生成");
