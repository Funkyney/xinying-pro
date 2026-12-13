import { describe, expect, it } from "vitest";
import { adaptProMobileDiagnostics, adaptProMobileDiagnosticResponse } from "../src/main/mobile-access/diagnostics";

const check = (id: string, status: string, reason: string, detail = "原始检查") => ({ id, status, reason, scope: "computer", label: id, detail });
const script = check("plugin-inspection", "warning", "plugin-inspection-unavailable", "未能检查脚本");
const version = { ...check("versions", "ok", "versions-current"), scope: "configuration" };
const report = (extra: ReturnType<typeof check>[] = []) => {
  const checks = [version, { ...script, action: "原 DSH 建议" }, check("network", "info", "lan-setup-required"), check("lan", "info", "lan-off"), check("phone-network", "info", "phone-network-unknown"), ...extra];
  return { version: 1, generatedAt: 123, versions: { plugin: "0.9.13-xinying.1", dsh: "unknown", minimumAndroidApp: "0.2.2" },
    overall: extra.some(item => item.status === "error") ? "error" : "attention", checks,
    coverage: { measuredFrom: "computer", unverified: ["phone", "authenticated-page", "resources", "websocket"] },
    report: ["DSH Mobile 诊断报告", "版本: plugin=0.9.13; dsh=unknown; min-app=0.2.2", "Coverage: computer-side only", ...checks.map(item => `[${item.status.toUpperCase()}][${item.scope}] ${item.label}: ${item.detail}${"action" in item ? ` ${item.action}` : ""}`)].join("\n") };
};

describe("Pro standalone mobile diagnostics", () => {
  it("marks the unavailable DSH inspection informational, never passed, and preserves actual LAN facts", () => {
    const input = report(), before = structuredClone(input);
    const value = adaptProMobileDiagnostics(input) as ReturnType<typeof report>;
    expect(value.overall).toBe("ok");
    expect(value.checks.find(item => item.id === "plugin-inspection")).toMatchObject({ status: "info", reason: "xinying-pro-script-inspection-not-applicable" });
    expect(value.checks.find(item => item.id === "plugin-inspection")).not.toHaveProperty("action");
    for (const id of ["network", "lan", "phone-network"]) expect(value.checks.find(item => item.id === id)).toBe(input.checks.find(item => item.id === id));
    expect(value.coverage).toBe(input.coverage);
    expect(value.report).not.toContain("[WARNING][computer] plugin-inspection");
    expect(value.report).toContain("[INFO][computer] plugin-inspection");
    expect(value.report).not.toContain("dsh=unknown");
    expect(value.versions.dsh).toBe("not-applicable");
    expect(value.checks.find(item => item.id === "versions")?.detail).toContain("独立运行");
    expect(value.checks.find(item => item.id === "versions")?.detail).toContain("0.9.13-xinying.1");
    expect(value.checks.find(item => item.id === "versions")?.detail).toContain("0.2.2");
    expect(input).toEqual(before);
  });

  it.each([
    ["firewall", "warning", "firewall-missing", "attention"],
    ["remote-plugin-conflict", "warning", "competing-remote-channel", "attention"],
    ["remote", "error", "remote-controller-error", "error"],
    ["network", "error", "network-unavailable", "error"],
  ])("preserves %s %s and the corresponding overall severity", (id, status, reason, severity) => {
    const input = report([check(id, status, reason)]), value = adaptProMobileDiagnostics(input) as ReturnType<typeof report>;
    expect(value.overall).toBe(severity);
    expect(value.checks.at(-1)).toBe(input.checks.at(-1));
    expect(value.report).toContain(`[${status.toUpperCase()}][computer] ${id}: 原始检查`);
  });

  it("leaves unknown diagnostics, inconsistent severity and unrecognized inspection failures untouched", () => {
    for (const value of [null, {}, { ...report(), version: 2 }, { ...report(), overall: "error" }, { ...report(), checks: [check("plugin-inspection", "error", "new-reason")] }]) {
      expect(adaptProMobileDiagnostics(value)).toBe(value);
    }
    const input = report(); input.versions.dsh = "4.0.0"; input.checks = [check("plugin-inspection", "warning", "new-reason")];
    expect(adaptProMobileDiagnostics(input)).toBe(input);
  });

  it("does not conceal failed HTTP requests or malformed responses", () => {
    for (const response of [{ ok: false, status: 503, body: JSON.stringify(report()) }, { ok: true, status: 200, body: "invalid-json" }, { ok: true, status: 200, body: "{}" }]) expect(adaptProMobileDiagnosticResponse(response)).toBe(response);
    const response = adaptProMobileDiagnosticResponse({ ok: true, status: 200, body: JSON.stringify(report()) });
    expect(JSON.parse(response.body).overall).toBe("ok");
  });
});
