import crypto from "node:crypto";
import type { PlatformPortrait } from "../shared/contracts";

type ObservedPortrait = Pick<PlatformPortrait, "displayName" | "previewUrl" | "ownerType" | "mediaKind">
  & { portraitId: string };

const contentKey = (portrait: Pick<PlatformPortrait, "displayName" | "previewUrl">) =>
  JSON.stringify([portrait.displayName.trim(), portrait.previewUrl.split("?")[0].trim()]);

/** Only identities from this project's naturally observed picker responses.
 * Equal thumbnails are not proof that two official portrait records are one. */
export function enrichPortraitSyncIdentities(rows: PlatformPortrait[], observed: ObservedPortrait[]): PlatformPortrait[] {
  const groups = new Map<string, Map<string, ObservedPortrait>>();
  for (const record of observed) {
    if (!record.portraitId.trim()) continue;
    const key = contentKey(record), group = groups.get(key) ?? new Map<string, ObservedPortrait>();
    group.set(record.portraitId, record);
    groups.set(key, group);
  }
  return rows.flatMap(row => {
    const matches = [...(groups.get(contentKey(row))?.values() ?? [])];
    if (!matches.length) return [row];
    return matches.map(record => ({
      ...row,
      // Keep the historical local identity for unambiguous content. Split
      // actual duplicates by official ID, never by list order or thumbnail.
      id: matches.length === 1 ? row.id : crypto.createHash("sha256")
        .update(JSON.stringify([row.workspaceId, "official-portrait", record.portraitId])).digest("hex"),
      officialPortraitId: record.portraitId,
      ownerType: record.ownerType === "unknown" ? row.ownerType : record.ownerType,
      mediaKind: record.mediaKind === "unknown" ? row.mediaKind : record.mediaKind,
      canDelete: row.canDelete && record.ownerType !== "public",
    }));
  });
}

/** Preserve explicit old ID bindings. An ambiguous old thumbnail-only row
 * must not be silently rebound to one of several distinct official records. */
export function preservePortraitCacheIdentities(incoming: PlatformPortrait[], existing: PlatformPortrait[], workspaceId: string): {
  portraits: PlatformPortrait[]; retireLegacyIds: string[];
} {
  const oldRows = existing.filter(row => row.workspaceId === workspaceId);
  const byOfficial = new Map<string, PlatformPortrait[]>();
  for (const row of oldRows) {
    if (!row.officialPortraitId) continue;
    const matches = byOfficial.get(row.officialPortraitId) ?? [];
    matches.push(row); byOfficial.set(row.officialPortraitId, matches);
  }
  const portraits = incoming.map(row => {
    const exact = row.officialPortraitId ? byOfficial.get(row.officialPortraitId) : undefined;
    return exact?.length === 1 ? { ...row, id: exact[0].id } : row;
  });
  const incomingIds = new Set(portraits.map(row => row.id));
  const officialByContent = new Map<string, Set<string>>();
  for (const row of portraits) {
    if (!row.officialPortraitId) continue;
    const key = contentKey(row), ids = officialByContent.get(key) ?? new Set<string>();
    ids.add(row.officialPortraitId); officialByContent.set(key, ids);
  }
  const retireLegacyIds = oldRows.filter(row => !row.officialPortraitId && !incomingIds.has(row.id)
    && (officialByContent.get(contentKey(row))?.size ?? 0) > 1).map(row => row.id);
  return { portraits, retireLegacyIds };
}
