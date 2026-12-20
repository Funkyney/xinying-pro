import { describe, expect, it } from "vitest";
import { exactOfficialProjectMetadata, exactOfficialProjectTeam, officialCustomerId, officialProjectCatalog, parseOfficialProjectDirectory } from "../src/main/official-mcp/project-directory";
import type { PlatformCatalogSnapshot, Project } from "../src/shared/contracts";

export const directoryItem = (id = "remote-project") => ({ context_ref: `workspace-${id}`, project_id: id, project_name: `项目 ${id}`,
  group_id: "group", group_name: "组织", team_id: "team", team_name: "团队", space_type: "TEAM" });
export const directoryPage = (items = [directoryItem()], page = 1, pageSize = 200, total = items.length, more = false) =>
  ({ items, page, page_size: pageSize, total, has_more: more });
const empty = (): PlatformCatalogSnapshot => ({ workspaces: [], projects: [], currentWorkspaceId: "", currentProjectId: "", customerOptions: [], creationTypeOptions: [], syncedAt: "" });
const parsed = (id = "remote-project") => parseOfficialProjectDirectory(directoryPage([directoryItem(id)]), 1, 200).items[0];

describe("official project directory consumed-field validation", () => {
  it("uses only declared root identity and display fields", () => {
    const value = { ...directoryItem(), secret: "not-a-real-secret", nested: { project_id: "wrong" } };
    const result = parseOfficialProjectDirectory(directoryPage([value]), 1, 200);
    expect(result.items[0]).toMatchObject({ projectId: "remote-project", contextRef: "workspace-remote-project", teamId: "team" });
    expect(JSON.stringify(result)).not.toMatch(/secret|nested|wrong/);
  });
  it("normalizes surrounding display-name whitespace without changing identities or the upstream object", () => {
    const value = { ...directoryItem(), project_name: "  项目  内部空格 \u3000", group_name: "\u00a0组织 ", team_name: " 团队\u3000" };
    const before = structuredClone(value);
    const result = parseOfficialProjectDirectory(directoryPage([value]), 1, 200);
    expect(result.items[0]).toEqual({ contextRef: value.context_ref, projectId: value.project_id, projectName: "项目  内部空格",
      groupId: value.group_id, groupName: "组织", teamId: value.team_id, teamName: "团队", spaceType: value.space_type });
    expect(value).toEqual(before);
  });
  it("allows empty optional display names after normalization", () => {
    const value = { ...directoryItem(), group_name: "  ", team_name: "\u3000\u00a0" };
    expect(parseOfficialProjectDirectory(directoryPage([value]), 1, 200).items[0]).toMatchObject({ groupName: "", teamName: "" });
  });
  it("does not merge projects whose display names normalize to the same text", () => {
    const first = { ...directoryItem("one"), project_name: " 同名项目 " }, second = { ...directoryItem("two"), project_name: "同名项目" };
    expect(parseOfficialProjectDirectory(directoryPage([first, second]), 1, 200).items.map(item => item.projectId)).toEqual(["one", "two"]);
  });
  it.each(["context_ref", "project_id", "group_id", "team_id", "space_type"])("still rejects surrounding whitespace in identity/enum field %s", key => {
    const value = directoryItem();
    expect(() => parseOfficialProjectDirectory(directoryPage([{ ...value, [key]: ` ${value[key as keyof typeof value]} ` }]), 1, 200)).toThrow();
  });
  it.each([
    { project_name: "  \u3000" }, { project_name: "\u0000项目" }, { project_name: "项目\u000b" },
    { group_name: "\u0008组织 " }, { team_name: " 团队\u007f" }, { project_name: " ".repeat(512) + "项目" },
  ])("does not trim away unsafe or malformed display data: %j", patch => {
    expect(() => parseOfficialProjectDirectory(directoryPage([{ ...directoryItem(), ...patch }]), 1, 200)).toThrow();
  });
  it.each([
    { page: 2 }, { page_size: 0 }, { page_size: 201 }, { page_size: "25" }, { total: -1 }, { total: 0 }, { total: 100001 }, { has_more: "true" },
    { has_more: true }, { items: [directoryItem(), directoryItem()] }, { items: [{ ...directoryItem(), context_ref: "" }] },
    { items: [{ ...directoryItem(), project_id: "a&sessionId=wrong" }] }, { items: [{ ...directoryItem(), team_id: {} }] },
    { items: [{ ...directoryItem(), project_name: "untrusted\u0000name" }] },
  ])("rejects malformed or contradictory pages %j", patch => {
    expect(() => parseOfficialProjectDirectory({ ...directoryPage(), ...patch }, 1, 200)).toThrow();
  });
  it("does not manufacture records from nested responses", () => {
    expect(() => parseOfficialProjectDirectory({ data: directoryPage() }, 1, 200)).toThrow();
  });
  it("accepts an explicitly capped page size and validates offsets using that exact size", () => {
    const first = directoryPage(Array.from({ length: 25 }, (_, i) => directoryItem(`p${i}`)), 1, 25, 26, true);
    expect(parseOfficialProjectDirectory(first, 1, 200)).toMatchObject({ pageSize: 25, hasMore: true, total: 26 });
    expect(parseOfficialProjectDirectory(directoryPage([directoryItem("last")], 2, 25, 26), 2, 25)).toMatchObject({ pageSize: 25, hasMore: false });
    expect(() => parseOfficialProjectDirectory({ ...first, items: first.items.slice(0, 24) }, 1, 200)).toThrow("DIR_PAGE_COUNTS");
    expect(() => parseOfficialProjectDirectory({ ...first, page_size: 24 }, 1, 200)).toThrow("DIR_PAGE_LENGTH");
  });
  it("normalizes multiline display labels only, retaining exact references and IDs", () => {
    const item = { ...directoryItem(), project_name: "\n 项目\r\n名称\t ", team_name: " 团队\n名称", group_name: "\t组织\r" };
    expect(parseOfficialProjectDirectory(directoryPage([item]), 1, 200).items[0]).toMatchObject({ projectName: "项目 名称", teamName: "团队 名称", groupName: "组织", projectId: item.project_id, contextRef: item.context_ref });
  });
  it("reports bounded diagnostic metadata, never private names or references", () => {
    const item = { ...directoryItem(), project_name: "private-name\u0000", context_ref: "private-reference" };
    try { parseOfficialProjectDirectory(directoryPage([item]), 1, 200); throw Error("Expected validation failure"); }
    catch (error: any) {
      expect(error.code).toBe("OFFICIAL_DIRECTORY_INVALID");
      expect(error.details).toEqual({ reason: "DISPLAY_NAME", stage: "page", page: 1, requestedPageSize: 200, returnedPageSize: 200, index: 0, field: "project_name" });
      expect(JSON.stringify(error) + error.message).not.toMatch(/private-name|private-reference/);
    }
  });
  it("does not substitute the first project when the real service ignores project_id", () => {
    const target = { project_id: "exact", project_name: "正确项目", app_domain: "VIDEO_PRODUCER", group_id: "group", team_id: "team", private: "not-exposed" };
    expect(exactOfficialProjectMetadata({ code: 0, data: [{ project_id: "other" }, target] }, "exact")).toEqual({
      project_id: "exact", project_name: "正确项目", app_domain: "VIDEO_PRODUCER", group_id: "group", team_id: "team" });
    expect(() => exactOfficialProjectMetadata({ code: 0, data: [{ project_id: "other" }] }, "exact")).toThrow();
    expect(() => exactOfficialProjectMetadata({ code: 0, data: [target, target] }, "exact")).toThrow();
  });
  it("matches customer names only inside the exact official workspace", () => {
    const own = { team_id: "team", group_id: "group", client_name: "客户", client_id: "own" };
    expect(officialCustomerId({ code: 0, data: [{ ...own, team_id: "other", client_id: "foreign" }, own] }, parsed(), "客户")).toBe("own");
    expect(() => officialCustomerId({ code: 0, data: [own, { ...own, client_id: "ambiguous" }] }, parsed(), "客户")).toThrow();
    expect(() => officialCustomerId({ code: 0, data: [own] }, parsed(), "客")).toThrow();
  });
  it("applies the same display-name rules to a project-list readback as to the directory", () => {
    const row = { ...directoryItem(), project_name: " \n 项目\r\n名称\t ", app_domain: "VIDEO_PRODUCER" }, before = structuredClone(row);
    expect(exactOfficialProjectMetadata({ code: "0", data: [row] }, row.project_id)).toMatchObject({
      project_id: row.project_id, project_name: "项目 名称", team_id: "team" });
    expect(exactOfficialProjectMetadata({ code: 0, data: [row] }, row.project_id).project_name).toBe("项目 名称");
    expect(row).toEqual(before);
    expect(() => exactOfficialProjectMetadata({ code: 0, data: [{ ...row, project_name: "\u0000项目" }] }, row.project_id)).toThrow();
    expect(() => exactOfficialProjectMetadata({ code: 0, data: [{ ...row, app_domain: null }] }, row.project_id)).toThrow();
  });
});

describe("portrait review project ownership consumes only exact project/team identity", () => {
  it.each([0, "0"])("accepts explicit success code %j without requiring display or project-creation fields", code => {
    const row = { project_id: "exact", team_id: "team", project_name: "\n 名称 \t", app_domain: null, group_id: null, unknown: "private-extra" };
    const before = structuredClone(row);
    expect(exactOfficialProjectTeam({ code, data: [{ project_id: "other", team_id: "foreign" }, row] }, "exact")).toBe("team");
    expect(exactOfficialProjectTeam({ code, data: [{ project_id: "exact", team_id: "team" }] }, "exact")).toBe("team");
    expect(row).toEqual(before);
  });
  it.each([undefined, null, false, "", "00", 1, "1"])("rejects non-success code %j without coercion", code => {
    expect(() => exactOfficialProjectTeam({ code, data: [{ project_id: "exact", team_id: "team" }] }, "exact"))
      .toThrow("响应格式不兼容");
  });
  it.each([undefined, null, "", " team", "team ", "team\n", "team\u0000", 42, "t".repeat(513)])("never guesses a missing or malformed team %j", team_id => {
    expect(() => exactOfficialProjectTeam({ code: 0, data: [{ project_id: "exact", team_id }] }, "exact"))
      .toThrow("有效的项目所属团队");
  });
  it("rejects missing/ambiguous exact IDs, nested guesses, and contradictory envelopes", () => {
    const row = { project_id: "exact", team_id: "team" };
    for (const result of [
      { code: 0, data: [{ ...row, project_id: "other" }] }, { code: 0, data: [row, { ...row, team_id: "other" }] },
      { code: 0, data: { items: [row] } }, { code: 0, data: [row], success: false }, { code: 0, data: [row], status: "fail" },
    ]) expect(() => exactOfficialProjectTeam(result, "exact")).toThrow();
    expect(() => exactOfficialProjectTeam({ code: 0, data: [row] }, " exact")).toThrow();
  });
  it("reports only a bounded phase/reason/field, never names, IDs or raw metadata", () => {
    try {
      exactOfficialProjectTeam({ code: 0, data: [{ project_id: "private-id", team_id: null, project_name: "private-name" }] }, "private-id");
      throw Error("Expected ownership failure");
    } catch (error: any) {
      expect(error.code).toBe("OFFICIAL_PROJECT_METADATA_INVALID");
      expect(error.details).toEqual({ stage: "project-ownership", reason: "TEAM_ID", field: "team_id" });
      expect(JSON.stringify(error) + error.message).not.toMatch(/private-id|private-name/);
    }
  });
});

describe("official catalog projection preserves stable local identity", () => {
  it("reflects only the already-confirmed current project and keeps every draft untouched", () => {
    const locals = [{ id: "local", platformProjectId: "legacy-catalog", platformWorkspaceId: "legacy-team",
      platformUrl: "https://blueaivideo.com/agentlab?projectId=remote-project&sessionId=kept", prompt: "原稿" }] as Project[];
    const before = structuredClone(locals), next = officialProjectCatalog([parsed()], empty(), locals, "remote-project", "2026-12-02T03:00:00Z");
    expect(next).toMatchObject({ currentProjectId: "legacy-catalog", currentWorkspaceId: "legacy-team", officialDirectory: { complete: true },
      projects: [{ id: "legacy-catalog", remoteId: "remote-project", remoteTeamId: "team", workspaceId: "legacy-team", isCurrent: true }] });
    expect(locals).toEqual(before);
  });
  it("retains missing cached projects as unavailable, never deletes or rebinds them", () => {
    const previous = officialProjectCatalog([parsed("old")], empty(), [], "old", "2026-12-01T03:00:00Z");
    const next = officialProjectCatalog([parsed("new")], previous, [], "old", "2026-12-02T03:00:00Z");
    expect(next.projects).toHaveLength(2); expect(next.projects.find(item => item.id === "old")).toMatchObject({ available: false, isCurrent: false });
    expect(next.currentProjectId).toBe("");
  });
  it("puts newly discovered projects into the established exact-team workspace instead of creating a second tab", () => {
    const previous = officialProjectCatalog([parsed("old")], empty(), [], "old", "before");
    previous.workspaces[0].id = "legacy-workspace"; previous.projects[0].workspaceId = "legacy-workspace";
    const before = structuredClone(previous);
    const next = officialProjectCatalog([parsed("new"), parsed("old")], previous, [], "new", "after");
    expect(next.workspaces).toHaveLength(1);
    expect(next.projects.map(project => project.workspaceId)).toEqual(["legacy-workspace", "legacy-workspace"]);
    expect(next.currentWorkspaceId).toBe("legacy-workspace"); expect(previous).toEqual(before);
    expect(officialProjectCatalog([parsed("old"), parsed("new")], next, [], "old", "again").workspaces).toHaveLength(1);
  });
  it("does not collapse different local catalog bindings into one remote project", () => {
    const local = (id: string) => ({ platformProjectId: id, platformWorkspaceId: "team", platformUrl: "https://blueaivideo.com/agentlab?projectId=remote-project&sessionId=kept" }) as Project;
    expect(() => officialProjectCatalog([parsed()], empty(), [local("a"), local("b")], "remote-project", "now")).toThrow("DIR_DRAFT_ALIASES");
  });
  it("rejects a reused catalog ID whose established remote identity differs", () => {
    const previous = officialProjectCatalog([parsed("foreign")], empty(), [], "foreign", "before");
    const locals = [{ platformProjectId: "foreign", platformWorkspaceId: "team", platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=s" }] as Project[];
    expect(() => officialProjectCatalog([parsed()], previous, locals, "remote-project", "after")).toThrow();
  });
  it.each(["商汤善惠 sensemart os发布会技术视频", "Meta參訪Ben show視頻"])("accepts the proven stale internal alias of %s, without changing inputs", name => {
    const previous = officialProjectCatalog([{ ...parsed(), projectName: name }], empty(), [], "remote-project", "before");
    previous.projects[0].id = "stable-catalog";
    const locals = [{ id: "local", platformProjectId: "unclaimed-stale-alias", platformWorkspaceId: "team",
      platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=kept", prompt: "保留" }] as Project[];
    const before = structuredClone({ previous, locals });
    expect(officialProjectCatalog([parsed()], previous, locals, "remote-project", "after").projects[0].id).toBe("stable-catalog");
    expect({ previous, locals }).toEqual(before);
  });
  it.each(["owner", "url", "claimed-alias", "missing-evidence"])("does not reconcile an alias with conflicting %s", kind => {
    const previous = officialProjectCatalog([parsed()], empty(), [], "remote-project", "before");
    previous.projects[0].id = "stable";
    const local = { platformProjectId: "stale", platformWorkspaceId: kind === "owner" ? "other-team" : "team",
      platformUrl: "https://blueaivideo.com/avpAgent?projectId=remote-project&sessionId=kept" } as Project;
    if (kind === "url") previous.projects[0].homeUrl = "https://blueaivideo.com/home?projectId=other";
    if (kind === "missing-evidence") previous.projects[0].homeUrl = "";
    if (kind === "claimed-alias") previous.projects.push({ ...previous.projects[0], id: "stale", remoteId: "other", homeUrl: "https://blueaivideo.com/home?projectId=other" });
    expect(() => officialProjectCatalog([parsed()], previous, [local], "remote-project", "after")).toThrow();
  });
  it("allows legacy fallback local drafts alongside catalog-bound drafts for the same remote project", () => {
    const previous: PlatformCatalogSnapshot = {
      workspaces: [{ id: "hashed-team-ws", name: "团队", kind: "team", description: "", available: true, isCurrent: false, sortOrder: 0, lastSeenAt: "before" }],
      projects: [{ id: "hashed-proj", workspaceId: "hashed-team-ws", name: "老项目", shortId: "0001", remoteId: "remote-project", remoteTeamId: "team", remoteGroupId: "group", homeUrl: "https://blueaivideo.com/home?projectId=remote-project", available: true, isCurrent: false, sortOrder: 0, lastSeenAt: "before" }],
      currentWorkspaceId: "", currentProjectId: "", customerOptions: [], creationTypeOptions: [], syncedAt: "before",
    };
    const locals = [
      { id: "d1", platformProjectId: "hashed-proj", platformWorkspaceId: "hashed-team-ws", platformUrl: "https://blueaivideo.com/agentlab?projectId=remote-project&sessionId=s1" },
      { id: "d2", platformProjectId: "remote-project", platformWorkspaceId: "legacy", platformUrl: "https://blueaivideo.com/agentlab?projectId=remote-project&sessionId=s1" },
    ] as Project[];
    const next = officialProjectCatalog([parsed("brand-new"), parsed("remote-project")], previous, locals, "remote-project", "2026-12-09T02:00:00Z");
    expect(next.workspaces).toHaveLength(1);
    expect(next.workspaces[0].id).toBe("hashed-team-ws");
    expect(next.projects.map(p => ({ id: p.id, remoteId: p.remoteId, workspaceId: p.workspaceId }))).toEqual([
      { id: "hashed-proj", remoteId: "remote-project", workspaceId: "hashed-team-ws" },
      { id: "brand-new", remoteId: "brand-new", workspaceId: "hashed-team-ws" },
    ]);
  });
});
