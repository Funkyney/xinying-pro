import { describe, expect, it } from "vitest";
import { exactOfficialPortraitOwner } from "../src/main/official-mcp/project-directory";
import type { PlatformCatalogSnapshot } from "../src/shared/contracts";
import { officialPortraitRegistration } from "../src/main/official-mcp/portrait-review";
import { validateOfficialRequest } from "../src/main/official-mcp/request-contract";
import ownerDeclaration from "./fixtures/official-portrait-owner-declaration-20261220.json";

const selection = () => ({ accountScope: "a".repeat(64), project: { platformWorkspaceId: "personal", platformProjectId: "catalog" },
  catalog: { workspaces: [{ id: "personal", kind: "personal", available: true,
    officialIdentity: { teamId: "", groupId: "group", accountScope: "a".repeat(64) } }],
    projects: [{ id: "catalog", workspaceId: "personal", available: true, remoteId: "exact", remoteTeamId: "", remoteGroupId: "group",
      homeUrl: "https://blueaivideo.com/home?projectId=exact" }] } as PlatformCatalogSnapshot });
const response = (team_id: unknown = null) => ({ code: 0, data: [{ project_id: "other", team_id: "foreign" },
  { project_id: "exact", team_id, group_id: "group", project_name: null, app_domain: null }] });

describe("exact portrait registration owner is not inferred from missing fields", () => {
  it.each([null, ""])("accepts personal ownership with explicit team=%j and an exact account/project/group proof", team => {
    const input = selection(), result = response(team), before = structuredClone({ input, result });
    expect(exactOfficialPortraitOwner(result, "exact", input)).toEqual({ ownerType: "user" });
    expect({ input, result }).toEqual(before);
  });
  it("does not require a full listing of unrelated projects for a verified exact personal binding", () => {
    const input = selection(); input.catalog.officialDirectory = { complete: false, checkedAt: "partial" };
    expect(exactOfficialPortraitOwner(response(), "exact", input)).toEqual({ ownerType: "user" });
  });
  it.each(["no-workspace", "unavailable-workspace", "unknown-kind", "no-identity", "team-identity", "unknown-account", "wrong-account",
    "missing-project", "unavailable-project", "wrong-project", "wrong-workspace", "unknown-project-team", "wrong-project-group", "wrong-url",
    "missing-live-team", "invalid-live-team", "missing-live-group", "wrong-live-group", "duplicate-project", "duplicate-workspace-anchor", "duplicate-project-anchor"])("rejects %s before uploading", change => {
    const input = selection(), result = response(), w = input.catalog.workspaces[0], p = input.catalog.projects[0];
    if (change === "no-workspace") input.catalog.workspaces = [];
    if (change === "unavailable-workspace") w.available = false;
    if (change === "unknown-kind") w.kind = "team";
    if (change === "no-identity") delete w.officialIdentity;
    if (change === "team-identity") w.officialIdentity!.teamId = "foreign-team";
    if (change === "unknown-account") delete w.officialIdentity!.accountScope;
    if (change === "wrong-account") input.accountScope = "b".repeat(64);
    if (change === "missing-project") input.catalog.projects = [];
    if (change === "unavailable-project") p.available = false;
    if (change === "wrong-project") p.remoteId = "other";
    if (change === "wrong-workspace") p.workspaceId = "other";
    if (change === "unknown-project-team") delete p.remoteTeamId;
    if (change === "wrong-project-group") p.remoteGroupId = "other";
    if (change === "wrong-url") p.homeUrl = "https://blueaivideo.com/home?projectId=other";
    if (change === "missing-live-team") delete (result.data[1] as any).team_id;
    if (change === "invalid-live-team") result.data[1].team_id = " ";
    if (change === "missing-live-group") delete (result.data[1] as any).group_id;
    if (change === "wrong-live-group") result.data[1].group_id = "other";
    if (change === "duplicate-project") result.data.push(result.data[1]);
    if (change === "duplicate-workspace-anchor") input.catalog.workspaces.push(structuredClone(w));
    if (change === "duplicate-project-anchor") input.catalog.projects.push(structuredClone(p));
    expect(() => exactOfficialPortraitOwner(result, "exact", input)).toThrow();
  });
  it("still consumes only live exact project/team identity for the established team route", () => {
    expect(exactOfficialPortraitOwner({ code: 0, data: [{ project_id: "exact", team_id: "real-team" }] }, "exact",
      { ...selection(), catalog: { workspaces: [], projects: [] } as unknown as PlatformCatalogSnapshot })).toEqual({ ownerType: "team", teamId: "real-team" });
    expect(() => exactOfficialPortraitOwner(response("real-team"), "exact", selection())).toThrow("归属不一致");
    const input = selection(); input.catalog.workspaces[0].kind = "team"; input.catalog.workspaces[0].officialIdentity!.teamId = "real-team";
    expect(() => exactOfficialPortraitOwner(response("foreign-team"), "exact", input)).toThrow("归属不一致");
  });
  it.each([{ ownerType: "team" as const, teamId: "official-team" }, { ownerType: "user" as const }])("validates owner $ownerType against the read-only official legacy declaration, not invented fields", owner => {
    const job: any = { kind: "portrait-review", portraitId: "local", parameters: { portraitReviewSnapshot: {
      id: "local", consentConfirmed: true, displayName: "Synthetic video", applicationScope: "domestic", gender: "其他", ageGroup: "其他", ethnicity: "其他" } } };
    const body = officialPortraitRegistration(job, 101, owner); body.project_id = "exact";
    expect(ownerDeclaration.apiDocument.api_code).toBe("portrait_create");
    expect(ownerDeclaration.apiDocument.request_schema.properties.owner_type.description).toContain("user");
    expect(validateOfficialRequest(ownerDeclaration.apiDocument.request_schema, body)).toBeNull();
    if (owner.ownerType === "user") expect(body).not.toHaveProperty("team_id");
    job.parameters.portraitReviewSnapshot.consentConfirmed = false;
    expect(() => officialPortraitRegistration(job, 101, owner)).toThrow();
  });
});
