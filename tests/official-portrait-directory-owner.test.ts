import { describe, expect, it } from "vitest";
import { exactOfficialPortraitDirectoryOwner } from "../src/main/official-mcp/project-directory";
import type { PlatformCatalogSnapshot } from "../src/shared/contracts";

const projectId = "exact-project", accountScope = "a".repeat(64), groupId = "exact-group", teamId = "exact-team";
const row = (privateOwner = true) => ({ context_ref: "opaque-exact-ref", project_id: projectId, project_name: " private-only-name ",
  group_id: groupId, team_id: privateOwner ? "" : teamId, space_type: privateOwner ? "PRIVATE" : "TEAM" });
const other = () => ({ ...row(), project_id: "other-project", context_ref: "opaque-other-ref" });
const page = (items: unknown[], pageNumber = 1, size = 200, total = items.length, hasMore = false) => ({
  result: { items, page: pageNumber, page_size: size, total, has_more: hasMore }, page: pageNumber, requestedPageSize: size,
});
const selection = (privateOwner = true) => ({
  project: { platformWorkspaceId: "local-workspace", platformProjectId: "local-catalog" }, accountScope,
  catalog: {
    workspaces: [{ id: "local-workspace", name: "Cached workspace", kind: privateOwner ? "personal" : "team", description: "",
      available: true, isCurrent: true, sortOrder: 0, lastSeenAt: "synthetic",
      officialIdentity: { teamId: privateOwner ? "" : teamId, groupId, accountScope } }],
    projects: [{ id: "local-catalog", workspaceId: "local-workspace", name: "Cached project", shortId: "exact", remoteId: projectId,
      remoteTeamId: privateOwner ? "" : teamId, remoteGroupId: groupId, homeUrl: `https://blueaivideo.com/home?projectId=${projectId}`,
      available: true, isCurrent: true, sortOrder: 0, lastSeenAt: "synthetic" }],
    currentWorkspaceId: "local-workspace", currentProjectId: "local-catalog", customerOptions: [], creationTypeOptions: [], syncedAt: "synthetic",
  } as PlatformCatalogSnapshot,
});
const resolve = (pages = [page([row()])], input = selection()) => exactOfficialPortraitDirectoryOwner(pages, projectId, input);

describe("fresh complete official directory portrait ownership", () => {
  it.each(["", null])("accepts a PRIVATE row only with explicit empty team %j and exact same-account cached anchors", team => {
    const raw = { ...row(), team_id: team };
    expect(resolve([page([other(), raw])])).toEqual({ ownerType: "user" });
  });

  it("accepts a TEAM row only with its exact same-account cached team/project/group", () => {
    expect(resolve([page([row(false)])], selection(false))).toEqual({ ownerType: "team", teamId });
  });

  it("reads every page and respects a server-clamped first page size", () => {
    const first = page([other()], 1, 1, 2, true); first.requestedPageSize = 200;
    expect(resolve([first, page([row()], 2, 1, 2)])).toEqual({ ownerType: "user" });
  });

  it("can corroborate an exact canonical home URL when the cached remote ID is absent", () => {
    const input = selection(); delete input.catalog.projects[0].remoteId;
    expect(resolve(undefined, input)).toEqual({ ownerType: "user" });
  });

  it("does not mutate raw pages or cached identity and ignores unrelated display/template metadata", () => {
    const pages = [page([{ ...row(), app_domain: null, future_metadata: { value: "synthetic" } }])], input = selection();
    const before = JSON.stringify({ pages, input });
    expect(resolve(pages, input)).toEqual({ ownerType: "user" });
    expect(JSON.stringify({ pages, input })).toBe(before);
  });

  it.each(["empty", "unfinished", "page-gap", "response-page", "missing-count", "changed-total", "changed-size", "early-terminal", "duplicate-project", "duplicate-context",
    "request-size-zero", "request-size-large", "too-many-pages"])("rejects incomplete or ambiguous pagination: %s", scenario => {
    const first = page([other()], 1, 1, 2, true), last = page([row()], 2, 1, 2);
    let pages = [first, last];
    if (scenario === "empty") pages = [];
    if (scenario === "unfinished") pages = [first];
    if (scenario === "page-gap") last.page = 3;
    if (scenario === "response-page") last.result.page = 3;
    if (scenario === "missing-count") pages = [page([row()], 1, 200, 2)];
    if (scenario === "changed-total") last.result.total = 3;
    if (scenario === "changed-size") { last.requestedPageSize = 2; last.result.page_size = 2; last.result.total = 3; }
    if (scenario === "early-terminal") first.result.has_more = false;
    if (scenario === "duplicate-project") first.result.items = [{ ...row(), context_ref: "opaque-another-ref" }];
    if (scenario === "duplicate-context") first.result.items = [{ ...other(), context_ref: row().context_ref }];
    if (scenario === "request-size-zero") first.requestedPageSize = 0;
    if (scenario === "request-size-large") first.requestedPageSize = 201;
    if (scenario === "too-many-pages") pages = Array.from({ length: 501 }, () => first);
    expect(() => resolve(pages)).toThrow();
  });

  it("requires the exact project and preserves existing page parser validation", () => {
    expect(() => resolve([page([other()])])).toThrow("未找到当前项目");
    expect(() => resolve([page([row(), row()])])).toThrow();
    const malformed = page([row()]); (malformed.result as any).items = {};
    expect(() => resolve([malformed])).toThrow("分页格式不兼容");
  });

  it.each(["missing-space", "unknown-space", "lowercase-space", "missing-team", "private-team", "team-empty", "team-null", "team-whitespace",
    "missing-group", "null-group", "empty-group", "whitespace-group"])("does not infer raw ownership: %s", scenario => {
    const raw: any = row(!scenario.startsWith("team-"));
    if (scenario === "missing-space") delete raw.space_type;
    if (scenario === "unknown-space") raw.space_type = "PERSONAL";
    if (scenario === "lowercase-space") raw.space_type = "private";
    if (scenario === "missing-team") delete raw.team_id;
    if (scenario === "private-team") raw.team_id = teamId;
    if (scenario === "team-empty") raw.team_id = "";
    if (scenario === "team-null") raw.team_id = null;
    if (scenario === "team-whitespace") raw.team_id = " team ";
    if (scenario === "missing-group") delete raw.group_id;
    if (scenario === "null-group") raw.group_id = null;
    if (scenario === "empty-group") raw.group_id = "";
    if (scenario === "whitespace-group") raw.group_id = " group ";
    expect(() => resolve([page([raw])])).toThrow();
  });

  it.each([true, false])("requires all selected cache anchors for private=%s, including the TEAM path", privateOwner => {
    const mutations: Array<(input: ReturnType<typeof selection>) => void> = [
      value => { value.accountScope = "b".repeat(64); },
      value => { value.accountScope = "not-a-scope"; },
      value => { value.catalog.workspaces[0].officialIdentity!.accountScope = "b".repeat(64); },
      value => { delete value.catalog.workspaces[0].officialIdentity; },
      value => { value.catalog.workspaces[0].available = false; },
      value => { value.catalog.workspaces[0].kind = privateOwner ? "team" : "personal"; },
      value => { value.catalog.workspaces[0].officialIdentity!.groupId = "foreign-group"; },
      value => { value.catalog.workspaces[0].officialIdentity!.teamId = "foreign-team"; },
      value => { value.catalog.projects[0].available = false; },
      value => { value.catalog.projects[0].workspaceId = "foreign-workspace"; },
      value => { value.catalog.projects[0].remoteId = "foreign-project"; },
      value => { value.catalog.projects[0].homeUrl = "https://blueaivideo.com/home?projectId=foreign-project"; },
      value => { delete value.catalog.projects[0].remoteId; value.catalog.projects[0].homeUrl = ""; },
      value => { value.catalog.projects[0].remoteTeamId = "foreign-team"; },
      value => { value.catalog.projects[0].remoteGroupId = "foreign-group"; },
      value => { value.project.platformProjectId = "unselected-project"; },
      value => { value.project.platformWorkspaceId = "unselected-workspace"; },
      value => { value.catalog.workspaces.push(structuredClone(value.catalog.workspaces[0])); },
      value => { value.catalog.projects.push(structuredClone(value.catalog.projects[0])); },
    ];
    for (const mutate of mutations) {
      const input = selection(privateOwner); mutate(input);
      expect(() => resolve([page([row(privateOwner)])], input)).toThrow("归属不一致");
    }
  });

  it("does not disclose raw names, IDs or context references in a bounded ownership error", () => {
    const raw = { ...row(), group_id: "private-only-foreign-group" };
    try { resolve([page([raw])]); expect.unreachable(); }
    catch (error: any) {
      expect(error.code).toBe("OFFICIAL_PROJECT_METADATA_INVALID");
      expect(error.details).toEqual({ stage: "project-ownership", reason: "OWNER_CONFLICT" });
      expect(`${error.message} ${JSON.stringify(error.details)}`).not.toMatch(/private-only|exact-project|opaque-exact-ref/);
    }
  });
});
