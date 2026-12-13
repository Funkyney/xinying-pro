/** Host-scoped fixes applied after the plugin stylesheet. No global overrides. */
export const EMBEDDED_MOBILE_LAYOUT = `
.dsh-mobile-control { box-sizing: border-box; padding: 16px; }
.dsh-mobile-control *, .dsh-mobile-control *::before, .dsh-mobile-control *::after { box-sizing: border-box; }
.dsh-mobile-control [hidden] { display: none !important; }
.dsh-mobile-control .dsh-mobile-control__panel {
  flex: 0 1 960px; width: min(960px, 100%); min-width: 0; max-width: 100%;
  height: min(820px, calc(100dvh - 32px)); max-height: calc(100dvh - 32px);
  min-height: 0; margin: 0; padding: 0; border-radius: 20px; overflow: hidden;
}
.dsh-mobile-control .dsh-mobile-control__header { min-width: 0; gap: 12px; padding: 12px 16px 8px 20px; }
.dsh-mobile-control .dsh-mobile-control__header h2 { min-width: 0; overflow-wrap: anywhere; }
.dsh-mobile-control .dsh-mobile-control__header-actions { flex: none; }
.dsh-mobile-control .dsh-mobile-control__app-downloads { gap: 8px; padding: 0 20px 12px; }
.dsh-mobile-control .dsh-mobile-control__app-download { flex: 1 1 220px; min-width: 0; overflow-wrap: anywhere; }
.dsh-mobile-control .dsh-mobile-control__view.is-remote { min-width: 0; min-height: 0; overflow: hidden; }
.dsh-mobile-control .dsh-mobile-control__view.is-remote > .dsh-mobile-control__intro { flex: none; margin: 0; padding: 10px 20px; }
.dsh-mobile-control .dsh-mobile-control__remote-columns { min-width: 0; min-height: 0; grid-template-columns: 220px minmax(0, 1fr); overflow: hidden; }
.dsh-mobile-control .dsh-mobile-control__remote-columns > .dsh-mobile-control__provider-section {
  min-width: 0; min-height: 0; max-height: none; padding: 12px 10px; overflow: auto;
  overscroll-behavior: contain; scrollbar-gutter: stable;
}
.dsh-mobile-control .dsh-mobile-control__channel-pane {
  min-width: 0; min-height: 0; max-height: none; padding: 16px 20px 24px; overflow: auto;
  overscroll-behavior: contain; scrollbar-gutter: stable;
}
.dsh-mobile-control .dsh-mobile-control__provider { width: 100%; min-width: 0; white-space: normal; }
.dsh-mobile-control .dsh-mobile-control__provider-top { flex-wrap: wrap; }
.dsh-mobile-control .dsh-mobile-control__provider-description { overflow-wrap: anywhere; }
.dsh-mobile-control .dsh-mobile-control__remote-workspace { min-width: 0; max-width: 100%; }
.dsh-mobile-control .dsh-mobile-control__actions { display: flex; flex-wrap: wrap; gap: 8px; }
.dsh-mobile-control .dsh-mobile-control__actions > button { flex: 1 1 140px; min-width: 0; min-height: 40px; white-space: normal; }
.dsh-mobile-control .dsh-mobile-control__view.is-remote .dsh-mobile-control__actions { grid-template-columns: repeat(auto-fit, minmax(min(140px, 100%), 1fr)); }
.dsh-mobile-control .dsh-mobile-control__diagnostics, .dsh-mobile-control .dsh-mobile-control__view.is-diagnostics,
.dsh-mobile-control .dsh-mobile-control__view.is-devices { min-width: 0; min-height: 0; overflow: auto; padding: 16px 20px; overscroll-behavior: contain; }
.dsh-mobile-control .xinying-mobile-scope-note { flex: none; margin: 0; padding: 10px 20px; border-top: 1px solid var(--dsw-alias-border-l2); color: var(--dsw-alias-label-secondary); font-size: 12px; line-height: 1.5; }
.dsh-mobile-control [data-xinying-remote-unavailable] { opacity: .58; cursor: not-allowed; }
.dsh-mobile-control button:focus-visible, .dsh-mobile-control a:focus-visible { outline: 2px solid var(--dsw-alias-label-primary-bluish, #b8842d); outline-offset: 2px; }
@media (max-width: 720px) {
  .dsh-mobile-control { padding: 12px; }
  .dsh-mobile-control .dsh-mobile-control__panel { height: calc(100dvh - 24px); max-height: calc(100dvh - 24px); border-radius: 16px; }
  .dsh-mobile-control .dsh-mobile-control__header { padding: 8px 10px 6px 16px; }
  .dsh-mobile-control .dsh-mobile-control__app-downloads { padding: 0 16px 10px; }
  .dsh-mobile-control .dsh-mobile-control__app-download { flex-basis: 100%; min-height: 36px; }
  .dsh-mobile-control .dsh-mobile-control__remote-columns { grid-template-columns: minmax(0, 1fr); grid-template-rows: minmax(0, auto) minmax(0, 1fr); }
  .dsh-mobile-control .dsh-mobile-control__remote-columns > .dsh-mobile-control__provider-section { max-height: min(180px, 27dvh); border-right: 0; border-bottom: 1px solid var(--dsw-alias-border-l2); }
  .dsh-mobile-control .dsh-mobile-control__provider-choices { grid-template-columns: repeat(2, minmax(0, 1fr)); }
  .dsh-mobile-control .dsh-mobile-control__provider-description { display: none; }
  .dsh-mobile-control .dsh-mobile-control__channel-pane { padding: 12px 16px 20px; }
  .dsh-mobile-control .dsh-mobile-control__view.is-remote > .dsh-mobile-control__intro { padding: 8px 16px; }
  .dsh-mobile-control .xinying-mobile-scope-note { padding: 8px 16px; }
}
@media (max-height: 600px) {
  .dsh-mobile-control .dsh-mobile-control__header { padding-block: 4px; }
  .dsh-mobile-control .dsh-mobile-control__app-downloads { padding-bottom: 6px; }
  .dsh-mobile-control .dsh-mobile-control__app-download { flex-basis: 180px; min-height: 32px; }
  .dsh-mobile-control .dsh-mobile-control__view.is-remote > .dsh-mobile-control__intro { padding-block: 6px; }
}
`;

/** Mirrors the current host's LAN-only boundary, without editing plugin code,
 * starting a gateway, reading pairing data, or attempting a rejected write. */
export function adaptEmbeddedMobileControl(root: HTMLElement): () => void {
  const panel = root.querySelector<HTMLElement>(".dsh-mobile-control__panel");
  if (!panel) return () => {};
  root.querySelector<HTMLButtonElement>(".dsh-mobile-control__close")?.setAttribute("aria-label", "关闭手机访问");
  const note = document.createElement("p");
  note.className = "xinying-mobile-scope-note";
  note.textContent = "本机集成版支持局域网配对。公网通道尚未接通；插件本身支持这些方式，启用需另行完成集成。";
  panel.append(note);
  const remoteChoices = [...root.querySelectorAll<HTMLButtonElement>(".dsh-mobile-control__provider:not(.is-lan)")];
  const protect = () => {
    for (const button of remoteChoices) {
      if (!button.disabled) button.disabled = true;
      button.dataset.xinyingRemoteUnavailable = "true";
      button.setAttribute("aria-disabled", "true");
      button.title = "此本机集成版尚未接通公网通道，请使用局域网";
    }
  };
  protect();
  const preventRemoteWrite = (event: Event) => {
    const target = event.target instanceof Element ? event.target : null;
    if (target?.closest("[data-xinying-remote-unavailable], .dsh-mobile-control__remote-workspace button")) {
      event.preventDefault(); event.stopImmediatePropagation();
    }
  };
  root.addEventListener("click", preventRemoteWrite, true);
  const observer = new MutationObserver(protect);
  observer.observe(root, { attributes: true, attributeFilter: ["disabled"], subtree: true });
  // Select the local view only; this is not a backend connection/identity change.
  root.querySelector<HTMLButtonElement>(".dsh-mobile-control__provider.is-lan")?.click();
  return () => { observer.disconnect(); root.removeEventListener("click", preventRemoteWrite, true); note.remove(); };
}
