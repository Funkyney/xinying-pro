// @vitest-environment jsdom
import fs from "node:fs";
import path from "node:path";
import { act, createElement } from "react";
import { createRoot, type Root } from "react-dom/client";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";
import {
  EmbeddedMobileAccessPanel,
  resetEmbeddedMobileControlForTest,
} from "../src/renderer/components/EmbeddedMobileAccessPanel";
import { adaptProMobileDiagnostics } from "../src/main/mobile-access/diagnostics";

const clientBundlePath = path.resolve(__dirname, "../vendor/dsh-mobile/lib/client.js");
const realClientBundle = fs.readFileSync(clientBundlePath, "utf8");

(globalThis as unknown as { IS_REACT_ACT_ENVIRONMENT?: boolean }).IS_REACT_ACT_ENVIRONMENT = true;

describe("EmbeddedMobileAccessPanel", () => {
  let host: HTMLDivElement;
  let root: Root;
  let requestSpy: ReturnType<typeof vi.fn>;

  beforeEach(() => {
    resetEmbeddedMobileControlForTest();
    document.head.innerHTML = "";
    document.body.innerHTML = "";
    host = document.createElement("div");
    document.body.appendChild(host);
    root = createRoot(host);

    requestSpy = vi.fn(async (apiPath: string) => {
      if (apiPath === "/api/mobile-access/lan/control") {
        return {
          status: 200,
          ok: true,
          body: JSON.stringify({
            enabled: false,
            listening: false,
            port: 3543,
            addresses: [],
            pairing: null,
            devices: [],
          }),
        };
      }
      if (apiPath === "/api/mobile-access/remote/control") {
        return {
          status: 200,
          ok: true,
          body: JSON.stringify({
            provider: "tailscale-funnel",
            providers: [
              { id: "tailscale-funnel", available: true },
              { id: "cpolar", available: true },
              { id: "cloudflared", available: true },
              { id: "frp", available: true },
              { id: "custom-origin", available: true },
              { id: "iroh", available: true },
            ],
            enabled: false,
            status: "stopped",
          }),
        };
      }
      if (apiPath === "/api/mobile-access/release") {
        return { status: 200, ok: true, body: JSON.stringify({ version: "0.9.13" }) };
      }
      return { status: 200, ok: true, body: "{}" };
    });

    (window as unknown as { xinying: unknown }).xinying = {
      mobileAccess: {
        status: vi.fn(async () => ({ ready: true, origin: "http://127.0.0.1:41234", error: null })),
        clientBundle: vi.fn(async () => realClientBundle),
        request: requestSpy,
      },
    };
  });

  afterEach(async () => {
    await act(async () => {
      root.unmount();
    });
    resetEmbeddedMobileControlForTest();
    document.body.innerHTML = "";
    document.head.innerHTML = "";
    vi.restoreAllMocks();
  });

  it("loads the real vendored dsh-mobile client.js via window.__ModuleLoader__.load and opens the modal from both compact topbar and settings panel", async () => {
    await act(async () => {
      root.render(
        createElement(
          "div",
          null,
          createElement(EmbeddedMobileAccessPanel, { compact: true }),
          createElement(EmbeddedMobileAccessPanel, { compact: false }),
        ),
      );
    });

    const buttons = host.querySelectorAll<HTMLButtonElement>("button.dsh-mobile-control__trigger");
    expect(buttons.length).toBe(2);

    // Click compact topbar button
    await act(async () => {
      buttons[0].click();
      await Promise.resolve();
      await Promise.resolve();
    });

    // __ModuleLoader__ shim must be cleaned up after evaluation
    expect((window as unknown as Record<string, unknown>).__ModuleLoader__).toBeUndefined();

    // Control styles injected and modal panel visible
    expect(document.getElementById("xinying-dsh-mobile-control-styles")).not.toBeNull();
    const controlRoot = document.querySelector(".dsh-mobile-control");
    expect(controlRoot).not.toBeNull();
    const panel = document.querySelector<HTMLElement>(".dsh-mobile-control__panel");
    expect(panel).not.toBeNull();
    expect(panel?.hidden).toBe(false);

    // No error banner shown
    expect(host.textContent).not.toContain("打开控制面板失败");

    // Verify IPC admin requests were invoked
    const calledPaths = requestSpy.mock.calls.map((c) => c[0]);
    expect(calledPaths).toContain("/api/mobile-access/lan/control");
    expect(calledPaths).toContain("/api/mobile-access/remote/control");

    // Clicking pointerdown on the trigger button does not immediately dismiss the panel
    await act(async () => {
      buttons[1].dispatchEvent(new Event("pointerdown", { bubbles: true }));
    });
    expect(panel?.hidden).toBe(false);
  });

  it("defaults to the local view and does not advertise a working public tunnel", async () => {
    await act(async () => { root.render(createElement(EmbeddedMobileAccessPanel, { compact: true })); });
    await act(async () => { host.querySelector<HTMLButtonElement>("button")!.click(); await Promise.resolve(); await Promise.resolve(); });
    const modal = document.querySelector<HTMLElement>(".dsh-mobile-control")!;
    expect(modal.querySelector(".xinying-mobile-scope-note")?.textContent).toContain("公网通道尚未接通");
    const choices = [...modal.querySelectorAll<HTMLButtonElement>(".dsh-mobile-control__provider:not(.is-lan)")];
    expect(choices.length).toBeGreaterThan(0);
    expect(choices.every(button => button.disabled && button.getAttribute("aria-disabled") === "true")).toBe(true);
    await act(async () => { choices.forEach(button => button.click()); });
    expect(requestSpy.mock.calls.every(call => !call[0].startsWith("/api/mobile-access/remote") || !(call[1] as { method?: string } | undefined)?.method || (call[1] as { method?: string }).method === "GET")).toBe(true);
    const local = modal.querySelector<HTMLButtonElement>(".dsh-mobile-control__provider.is-lan")!;
    expect(local.disabled).toBe(false);
    expect(local.getAttribute("aria-checked")).toBe("true");
    const css = document.getElementById("xinying-dsh-mobile-control-styles")!.textContent!;
    expect(css.lastIndexOf("grid-template-columns: 220px minmax(0, 1fr)")).toBeGreaterThan(css.indexOf("grid-template-columns:260px"));
    expect(css).toContain("calc(100dvh - 24px)");
  });

  it("renders the adapted diagnostic and copied report without treating DSH absence as a fault", async () => {
    const fallback = requestSpy.getMockImplementation()!;
    const checks = [
      { id: "versions", status: "ok", reason: "versions-current", scope: "configuration", label: "版本", detail: "旧版本说明" },
      { id: "plugin-inspection", status: "warning", reason: "plugin-inspection-unavailable", scope: "computer", label: "页面脚本", detail: "旧警告" },
      { id: "lan", status: "info", reason: "lan-off", scope: "computer", label: "局域网", detail: "未启用" },
    ];
    const diagnostic = adaptProMobileDiagnostics({ version: 1, overall: "attention", generatedAt: 123, checks,
      versions: { plugin: "0.9.13", dsh: "unknown", minimumAndroidApp: "0.2.2" },
      report: checks.map(item => `[${item.status.toUpperCase()}][${item.scope}] ${item.label}: ${item.detail}`).join("\n"),
      coverage: { measuredFrom: "computer", unverified: ["phone", "authenticated-page", "resources", "websocket"] } });
    requestSpy.mockImplementation(async (apiPath: string) => apiPath === "/api/mobile-access/diagnostics"
      ? { status: 200, ok: true, body: JSON.stringify(diagnostic) } : fallback(apiPath));
    await act(async () => { root.render(createElement(EmbeddedMobileAccessPanel, { compact: true })); });
    await act(async () => { host.querySelector<HTMLButtonElement>("button")!.click(); await Promise.resolve(); await Promise.resolve(); });
    await act(async () => { document.querySelector<HTMLButtonElement>(".dsh-mobile-control__diagnostic-entry")!.click(); await Promise.resolve(); await Promise.resolve(); });
    const modal = document.querySelector<HTMLElement>(".dsh-mobile-control")!;
    expect(modal.querySelector(".dsh-mobile-control__diagnostic-summary.is-ok")).not.toBeNull();
    expect(modal.querySelectorAll(".dsh-mobile-control__diagnostic-check.is-warning")).toHaveLength(0);
    expect(modal.textContent).toContain("此项不适用");
    expect(modal.textContent).toContain("无需安装 DeepSeek Harness");
    expect(modal.querySelector(".dsh-mobile-control__diagnostic-report")?.textContent).toContain("此项不适用");
    expect(modal.querySelector(".dsh-mobile-control__diagnostic-report")?.textContent).not.toContain("DSH unknown");
  });
});

