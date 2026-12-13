import React, { useEffect, useState } from "react";
import { Smartphone } from "lucide-react";
import { adaptEmbeddedMobileControl, EMBEDDED_MOBILE_LAYOUT } from "./embedded-mobile-control-layout";

type ControlHandle = {
  remove: () => void;
  toggle: () => void;
  isOpen: () => boolean;
};

type EmbeddedClientExports = {
  installControl: () => ControlHandle;
  CONTROL_STYLES?: string;
};

let cachedExports: EmbeddedClientExports | null = null;
let loadingPromise: Promise<EmbeddedClientExports> | null = null;
let sharedControlHandle: ControlHandle | null = null;

function createFallbackSwitch(props: { checked?: boolean; onCheckedChange?: (checked: boolean) => void; disabled?: boolean; "aria-label"?: string }) {
  return React.createElement("input", {
    type: "checkbox",
    checked: Boolean(props.checked),
    disabled: Boolean(props.disabled),
    "aria-label": props["aria-label"],
    onChange: (event: React.ChangeEvent<HTMLInputElement>) => props.onCheckedChange?.(event.target.checked),
  });
}

function ensureControlStyles(controlStyles: string): void {
  const styleId = "xinying-dsh-mobile-control-styles";
  if (document.getElementById(styleId)) return;
  const style = document.createElement("style");
  style.id = styleId;
  style.textContent = `
:root[data-theme="dark"] .dsh-mobile-control {
  --dsw-alias-bg-layer-1: #14161b;
  --dsw-alias-bg-layer-2: #1c1f27;
  --dsw-alias-bg-layer-3: #232732;
  --dsw-alias-bg-mask-1: rgba(0, 0, 0, 0.58);
  --dsw-alias-border-l2: rgba(255, 255, 255, 0.14);
  --dsw-alias-border-l3: rgba(255, 255, 255, 0.22);
  --dsw-alias-label-primary: #eef1f7;
  --dsw-alias-label-secondary: #b4bccb;
  --dsw-alias-label-tertiary: #848e9f;
  --dsw-alias-label-primary-bluish: #e5b869;
  --dsw-alias-interactive-bg-hover: rgba(255, 255, 255, 0.08);
  --dsw-alias-interactive-bg-active: rgba(212, 166, 86, 0.18);
  --dsw-alias-interactive-bg-hover-solid: #262b36;
  --dsw-alias-state-business-primary: #d4a656;
  --dsw-alias-state-business-tertiary: rgba(212, 166, 86, 0.18);
  --dsw-alias-state-error-primary: #f87171;
  --dsw-alias-state-error-secondary: rgba(248, 113, 113, 0.16);
  --dsw-alias-state-success-primary: #34d399;
  --dsw-alias-state-success-tertiary: rgba(52, 211, 153, 0.16);
  --dsw-alias-state-warn-label: #fbbf24;
  --dsw-alias-state-warn-primary: #f59e0b;
  --dsw-alias-state-warn-tertiary: rgba(245, 158, 11, 0.16);
  --dsh-diagnostic-ok: #34d399;
  --dsh-diagnostic-warning: #fbbf24;
  --dsh-diagnostic-error: #f87171;
  --dsh-diagnostic-info: #60a5fa;
  --dsw-elevation-prominent: 0 24px 64px rgba(0, 0, 0, 0.55);
  --dsw-mask-blur: blur(6px);
}
:root[data-theme="light"] .dsh-mobile-control {
  --dsw-alias-bg-layer-1: #f6f4ef;
  --dsw-alias-bg-layer-2: #ffffff;
  --dsw-alias-bg-layer-3: #faf8f4;
  --dsw-alias-bg-mask-1: rgba(15, 23, 42, 0.42);
  --dsw-alias-border-l2: rgba(28, 30, 36, 0.12);
  --dsw-alias-border-l3: rgba(28, 30, 36, 0.2);
  --dsw-alias-label-primary: #1c1e24;
  --dsw-alias-label-secondary: #525866;
  --dsw-alias-label-tertiary: #848c9c;
  --dsw-alias-label-primary-bluish: #b8842d;
  --dsw-alias-interactive-bg-hover: rgba(28, 30, 36, 0.06);
  --dsw-alias-interactive-bg-active: rgba(184, 132, 45, 0.14);
  --dsw-alias-interactive-bg-hover-solid: #f3efe6;
  --dsw-alias-state-business-primary: #b8842d;
  --dsw-alias-state-business-tertiary: rgba(184, 132, 45, 0.14);
  --dsw-alias-state-error-primary: #dc2626;
  --dsw-alias-state-error-secondary: #fdecec;
  --dsw-alias-state-success-primary: #15803d;
  --dsw-alias-state-success-tertiary: #eaf8f2;
  --dsw-alias-state-warn-label: #92400e;
  --dsw-alias-state-warn-primary: #a35b00;
  --dsw-alias-state-warn-tertiary: #fff4d6;
  --dsh-diagnostic-ok: #16a34a;
  --dsh-diagnostic-warning: #d97706;
  --dsh-diagnostic-error: #dc2626;
  --dsh-diagnostic-info: #2563eb;
  --dsw-elevation-prominent: 0 24px 64px rgba(15, 23, 42, 0.22);
  --dsw-mask-blur: blur(6px);
}
.dsh-mobile-control {
  z-index: 9500 !important;
}
` + controlStyles + EMBEDDED_MOBILE_LAYOUT;
  document.head.appendChild(style);
}

type ModuleLoaderPayload = {
  id?: string;
  factory?: (require: (id: string) => unknown) => Record<string, unknown>;
};

export async function loadEmbeddedExports(): Promise<EmbeddedClientExports> {
  if (cachedExports) return cachedExports;
  if (!loadingPromise) {
    loadingPromise = (async () => {
      const code = await window.xinying.mobileAccess.clientBundle();
      const customRequire = (id: string) => {
        if (id === "react") return React;
        if (id === "@deepseek-ai/dsh-client-ui-primitives") return { Switch: createFallbackSwitch };
        throw new Error(`Unsupported embedded mobile module: ${id}`);
      };

      const win = window as unknown as {
        __ModuleLoader__?: { load: (payload: ModuleLoaderPayload) => unknown };
      };
      let captured: ModuleLoaderPayload | null = null;
      const previousLoader = win.__ModuleLoader__;
      const hasOwnLoader = Object.prototype.hasOwnProperty.call(win, "__ModuleLoader__");
      win.__ModuleLoader__ = {
        load: (payload: ModuleLoaderPayload) => {
          captured = payload;
        },
      };

      const moduleObj: { exports: Record<string, unknown> } = { exports: {} };
      try {
        const runner = new Function("require", "module", "exports", code);
        runner(customRequire, moduleObj, moduleObj.exports);
      } finally {
        if (hasOwnLoader) {
          win.__ModuleLoader__ = previousLoader;
        } else {
          delete win.__ModuleLoader__;
        }
      }

      const resolvedExports: Record<string, unknown> =
        captured && typeof (captured as ModuleLoaderPayload).factory === "function"
          ? ((captured as ModuleLoaderPayload).factory!(customRequire) ?? {})
          : moduleObj.exports;

      const installControl = resolvedExports.installControl as (() => ControlHandle) | undefined;
      if (typeof installControl !== "function") {
        throw new Error("内置 dsh-mobile 控制面板加载失败（缺少 installControl 导出）");
      }
      const controlStyles = typeof resolvedExports.CONTROL_STYLES === "string" ? resolvedExports.CONTROL_STYLES : "";
      if (controlStyles) ensureControlStyles(controlStyles);
      cachedExports = { installControl, CONTROL_STYLES: controlStyles };
      return cachedExports;
    })().catch((error) => {
      loadingPromise = null;
      throw error;
    });
  }
  return loadingPromise;
}

export function resetEmbeddedMobileControlForTest(): void {
  try { sharedControlHandle?.remove(); } catch { /* ignore */ }
  sharedControlHandle = null;
  cachedExports = null;
  loadingPromise = null;
}

async function openSharedControlModal(): Promise<void> {
  const { installControl } = await loadEmbeddedExports();
  if (!sharedControlHandle || !document.querySelector(".dsh-mobile-control")) {
    try { sharedControlHandle?.remove(); } catch { /* ignore */ }
    sharedControlHandle = installControl();
    const root = document.querySelector<HTMLElement>(".dsh-mobile-control");
    if (root) {
      const original = sharedControlHandle;
      const cleanup = adaptEmbeddedMobileControl(root);
      sharedControlHandle = { ...original, remove: () => { cleanup(); original.remove(); } };
    }
  }
  if (!sharedControlHandle.isOpen()) {
    sharedControlHandle.toggle();
  }
}

export function EmbeddedMobileAccessPanel({ compact = false }: { compact?: boolean }) {
  const [status, setStatus] = useState<{ ready: boolean; origin: string; error: string | null } | null>(null);
  const [openError, setOpenError] = useState<string | null>(null);
  const [opening, setOpening] = useState(false);

  useEffect(() => {
    let active = true;
    const pollStatus = () => {
      void window.xinying.mobileAccess.status().then((next) => {
        if (active) setStatus(next);
      }).catch((err) => {
        if (active) setStatus({ ready: false, origin: "", error: err instanceof Error ? err.message : String(err) });
      });
    };
    pollStatus();
    const timer = window.setInterval(() => {
      if (active) pollStatus();
    }, 3000);
    return () => {
      active = false;
      window.clearInterval(timer);
    };
  }, []);

  async function openControlModal() {
    setOpenError(null);
    setOpening(true);
    try {
      await openSharedControlModal();
    } catch (error) {
      const msg = error instanceof Error ? error.message : String(error);
      setOpenError(msg);
      console.error("[xinying-mobile] 打开控制面板失败:", error);
    } finally {
      setOpening(false);
    }
  }

  const blockedReason = status && !status.ready && status.error ? status.error : null;

  const stopDismissPointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    event.stopPropagation();
    event.nativeEvent.stopPropagation();
  };

  if (compact) {
    return (
      <button
        type="button"
        className="topbar-icon-chip dsh-mobile-control__trigger"
        aria-label={opening ? "正在打开手机访问" : "手机访问"}
        disabled={opening || Boolean(blockedReason)}
        onPointerDown={stopDismissPointerDown}
        onClick={() => void openControlModal()}
        title={openError ? `打开失败：${openError}` : blockedReason ?? "手机访问（本机集成版：局域网配对）"}
      >
        <Smartphone size={17} />
      </button>
    );
  }

  return (
    <section className="panel embedded-mobile-panel">
      <div className="panel-head">
        <div>
          <span className="eyebrow">EMBEDDED DSH-MOBILE</span>
          <h2>手机访问</h2>
        </div>
        <div className="action-group">
          <button
            type="button"
            className="button primary dsh-mobile-control__trigger"
            disabled={opening || Boolean(blockedReason)}
            onPointerDown={stopDismissPointerDown}
            onClick={() => void openControlModal()}
          >
            <Smartphone size={16} />
            <span>{opening ? "正在打开控制面板…" : "打开手机访问面板"}</span>
          </button>
        </div>
      </div>
      <p className="field-hint">
        基于 <strong>dsh-mobile</strong>，无需单独运行 DeepSeek Harness。本机集成版支持局域网配对，公网通道尚未接通。
      </p>
      {blockedReason && (
        <div className="inline-notice warning">
          内置手机访问引擎未能就绪：{blockedReason}
        </div>
      )}
      {openError && (
        <div className="inline-notice warning">
          打开控制面板失败：{openError}
        </div>
      )}
    </section>
  );
}

