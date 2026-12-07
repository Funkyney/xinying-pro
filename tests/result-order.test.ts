import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { expect, it } from "vitest";
import type { PlatformResult } from "../src/shared/contracts";
import { compareResultsNewestFirst, resultTimestamp, sortResultsNewestFirst } from "../src/shared/platform-results";
import { createAppPaths } from "../src/core/paths";
import { XinyingDatabase } from "../src/core/database";
import { XinyingService } from "../src/core/service";

const row = (id: string, createdAt: string, materialId = 1, timestampSource: "server" | "first-seen" = "server"): PlatformResult => ({
  id, projectId: "project", platformProjectId: "remote", platformTaskId: `material:remote:${materialId}`, jobId: null,
  officialMaterial: { materialId, remoteProjectId: "remote", timestampSource }, source: "project", mediaKind: "video",
  name: `${id}.mp4`, prompt: "", outputUrl: null, outputPath: null, previewUrl: null, marked: false, available: true,
  createdAt, lastSeenAt: "2099-01-01T00:00:00Z",
});
it("sorts by actual newest instant across formats/timezones, not lexically or by sync time", () => {
  const rows = [row("old-offset", "2026-12-04T10:00:00+08:00"), row("new-utc", "2026-12-04T03:00:00Z"), row("middle", "2026-12-04T02:30:00.000Z")];
  expect(rows.sort(compareResultsNewestFirst).map(r => r.id)).toEqual(["new-utc", "middle", "old-offset"]);
});
it("uses numeric official IDs for tied or missing dates, not random local IDs or first-seen time", () => {
  const rows = [row("z", "2099-01-01T00:00:00Z", 9, "first-seen"), row("a", "2020-01-01T00:00:00Z", 100, "first-seen"),
    row("y", "2026-12-04T00:00:00Z", 2), row("b", "2026-12-04T00:00:00Z", 12), row("invalid", "invalid", 1)];
  expect(rows.sort(compareResultsNewestFirst).map(r => r.id)).toEqual(["b", "y", "a", "z", "invalid"]);
});
it("keeps a new undated output ahead of dated historical assets, before filtering and pagination", () => {
  const old = Array.from({ length: 180 }, (_, index) => row(`old-${index}`, "2026-12-01T00:00:00Z", index + 1));
  const newest = row("newest-video", "2000-01-01T00:00:00Z", 2117201, "first-seen");
  const image = { ...row("new-image", "2000-01-01T00:00:00Z", 2117202, "first-seen"), mediaKind: "image" as const };
  const original = [...old, newest, image], snapshot = structuredClone(original);
  const sorted = sortResultsNewestFirst(original);
  expect(sorted.slice(0, 2).map(r => r.id)).toEqual(["new-image", "newest-video"]);
  expect(sorted.filter(r => r.mediaKind === "video").slice(0, 120)[0].id).toBe("newest-video");
  expect(resultTimestamp(newest)).toBeNull(); // ID order must not invent a date.
  expect(original).toEqual(snapshot);
});
it("uses real instants if the entire official scope is dated and does not mix different projects/sources", () => {
  const rows = [row("old-high-id", "2026-12-01T00:00:00Z", 100), row("new-low-id", "2026-12-07T00:00:00Z", 2),
    { ...row("other-project", "2099-01-01T00:00:00Z", 999, "first-seen"), officialMaterial: { materialId: 999, remoteProjectId: "other", timestampSource: "first-seen" as const } },
    { ...row("personal", "2099-01-01T00:00:00Z", 1000, "first-seen"), source: "personal" as const }];
  expect(sortResultsNewestFirst(rows).map(r => r.id)).toEqual(["new-low-id", "old-high-id", "personal", "other-project"]);
});
it("has deterministic, idempotent order for mixed missing/conflicting dates, not a cyclic comparator", () => {
  const rows = [row("dated-old-high", "2026-12-01T00:00:00Z", 20), row("dated-new-low", "2026-12-07T00:00:00Z", 10),
    row("undated-middle", "2099-01-01T00:00:00Z", 15, "first-seen")];
  const expected = ["dated-old-high", "undated-middle", "dated-new-low"];
  for (const input of [rows, [...rows].reverse(), [rows[1], rows[0], rows[2]], [rows[2], rows[0], rows[1]]]) {
    const sorted = sortResultsNewestFirst(input);
    expect(sorted.map(r => r.id)).toEqual(expected);
    expect(sortResultsNewestFirst(sorted)).toEqual(sorted);
  }
});
it("persists corrected server dates after resync/restart without changing download URLs, marks or ordering on export", async () => {
  const directory = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-result-order-"));
  const paths = createAppPaths(directory); let db = new XinyingDatabase(paths.databasePath);
  try {
    let core = new XinyingService(db, paths); const project = core.createProject({ name: "时间顺序验收", platformProjectId: "remote" });
    const file = path.join(directory, "original.mp4"), bytes = Buffer.from("\x00\x00\x00\x18ftypisomORIGINAL"); fs.writeFileSync(file, bytes);
    const rows = [row("older", "2026-12-01T00:00:00Z", 2), row("newer", "2026-11-01T00:00:00Z", 3)].map(r => ({ ...r, projectId: project.id, outputPath: file, marked: true }));
    core.syncPlatformResults(project.id, rows, "project", { exactOriginalUrls: true });
    expect(core.listResults().map(r => r.id)).toEqual(["older", "newer"]);
    rows[1].createdAt = "2026-12-04T03:00:00Z";
    core.syncPlatformResults(project.id, rows.reverse(), "project", { exactOriginalUrls: true });
    expect(core.listResults().map(r => r.id)).toEqual(["newer", "older"]);
    await core.exportResult("older", path.join(directory, "copy.mp4"));
    expect(fs.readFileSync(path.join(directory, "copy.mp4"))).toEqual(bytes);
    expect(core.listResults().map(r => r.id)).toEqual(["newer", "older"]);
    db.close(); db = new XinyingDatabase(paths.databasePath); core = new XinyingService(db, paths);
    expect(core.listResults().map(r => [r.id, r.marked, r.createdAt])).toEqual([["newer", true, "2026-12-04T03:00:00Z"], ["older", true, "2026-12-01T00:00:00Z"]]);
  } finally {
    db.close(); if (path.dirname(directory) !== os.tmpdir() || !path.basename(directory).startsWith("xinying-result-order-")) throw Error("Unsafe fixture path");
    fs.rmSync(directory, { recursive: true, force: true });
  }
});
