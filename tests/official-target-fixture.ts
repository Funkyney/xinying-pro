import type { XinyingService } from "../src/core/service";

// Synthetic destinations only. Never use these to select a live workspace.
const base = "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=remote-session";
export const invalidOfficialTargets = [
  { name: "duplicate project", url: `${base}&projectId=remote-project` },
  { name: "conflicting project", url: `${base}&projectId=other-project` },
  { name: "duplicate session", url: `${base}&sessionId=remote-session` },
  { name: "conflicting session", url: `${base}&sessionId=other-session` },
  { name: "userinfo", url: base.replace("https://", "https://user:password@") },
  { name: "non-default port", url: base.replace(".com/", ".com:1234/") },
  { name: "fragment", url: `${base}#sessionId=another-session` },
  { name: "empty explicit session", url: base.replace("sessionId=remote-session", "sessionId=") },
  { name: "invalid identifier", url: base.replace("projectId=remote-project", "projectId=remote%20project") },
  { name: "uninitialized session", url: base.replace("sessionId=remote-session", "sessionId=uninitialized") },
];
export const validOfficialTargets = ["blueaivideo.com", "www.blueaivideo.com"].flatMap(host => ["avpAgent", "agentlab"].map(route =>
  `https://${host}/${route}?projectId=remote-project&sessionId=remote-session&tab=generation`));

// The public execution API correctly forbids changing frozen parameters. Only
// isolated test SQLite receives this legacy/damaged snapshot; do not weaken it.
export function legacyOfficialTarget(core: XinyingService, jobId: string, url: string) {
  const job = core.getJob(jobId);
  core.database.db.prepare("UPDATE jobs SET parameters_json = ? WHERE id = ?")
    .run(JSON.stringify({ ...job.parameters, platformUrl: url }), jobId);
  return core.getJob(jobId);
}
