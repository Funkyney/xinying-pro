import { useEffect, useLayoutEffect, useRef, type RefObject } from "react";
import { animate } from "motion";
import { ProductGlassBackdrop } from "./liqui/ProductControls";
import { Tabs, TabsList, TabsTab, TabsIndicator } from "./liqui/ui/tabs";
import type { PageKey } from "./components/AppNavigation";

const quietQuery = "(prefers-reduced-motion: reduce), (prefers-reduced-transparency: reduce), (prefers-contrast: more)";
const captureMotionStyles = (element: HTMLElement) => ({ opacity: element.style.opacity, transform: element.style.transform });
const restoreMotionStyles = (element: HTMLElement, styles: ReturnType<typeof captureMotionStyles>) => {
  element.style.opacity = styles.opacity; element.style.transform = styles.transform;
};
let keyboardInput = false;
export function installLiquidInputTracking() {
  const pointer = () => { keyboardInput = false; document.documentElement.dataset.uiInput = "pointer"; };
  const keyboard = () => { keyboardInput = true; document.documentElement.dataset.uiInput = "keyboard"; };
  document.addEventListener("pointerdown", pointer, true);
  document.addEventListener("keydown", keyboard, true);
  return () => { document.removeEventListener("pointerdown", pointer, true); document.removeEventListener("keydown", keyboard, true); };
}
function quiet() { return keyboardInput || Boolean(window.matchMedia?.(quietQuery).matches); }
// Compatibility export: the active product now uses the selected Liqui kernel,
// not the previous comparison prototype's separate canvas/snapshot engine.
export function LiquidGlassLayer() {
  const floating = document.documentElement.dataset.design === "floating";
  return <ProductGlassBackdrop className="product-composer-glass" frost={floating ? .27 : .5} radius={floating ? 26 : 20} />;
}

const workspaces = [{ value: "director", label: "AI 导演" }, { value: "studio", label: "生成工作台" }, { value: "results", label: "结果库" }] as const;
export function WorkspaceSwitcher({ page, onNavigate }: { page: PageKey; onNavigate: (page: PageKey) => void }) {
  const selected = workspaces.find(item => item.value === page)?.value ?? null;
  const arrowActivation = useRef(false);
  return <Tabs className="liquid-workspace-switcher" value={selected} onValueChange={(value, details) => {
    // Preserve the old navigation contract: arrows activate, ordinary focus
    // (Tab/programmatic/pointer-down) does not. Pointer navigation happens on
    // click, so focus+click must never deliver the same route twice.
    if (details.event.type === "focusin" || details.event.type === "focus") {
      if (!arrowActivation.current) { details.cancel(); return; }
      arrowActivation.current = false;
    }
    const item=workspaces.find(item=>item.value===value); if(item) onNavigate(item.value);
  }}><TabsList className="liquid-workspace-tabs" aria-label="创作工作区" activateOnFocus
    onKeyDownCapture={event => { arrowActivation.current = ["ArrowLeft", "ArrowRight", "Home", "End"].includes(event.key); }}
    onPointerDownCapture={() => { arrowActivation.current = false; }}>
    {workspaces.map((item, index)=><TabsTab key={item.value} type="button" value={item.value} {...(selected === null ? { tabIndex: index === 0 ? 0 : -1 } : {})} onClick={() => { if (item.value === selected) onNavigate(item.value); }}><span>{item.label}</span></TabsTab>)}
    <TabsIndicator className="product-workspace-lens" />
  </TabsList></Tabs>;
}

/** Presentation only: it neither retains extra business pages nor changes the
 * original mount/unmount, autosave, polling, disabled or submission semantics. */
export function useLiquidStage(page: string, root: RefObject<HTMLElement | null>) {
  const pageAnimation = useRef<{ element: HTMLElement; animation: ReturnType<typeof animate>; styles: ReturnType<typeof captureMotionStyles> } | null>(null);
  useLayoutEffect(() => {
    const stage = root.current?.querySelector<HTMLElement>(".page-stage");
    if (!stage || quiet()) return;
    const styles = captureMotionStyles(stage);
    const animation = animate(stage, document.documentElement.dataset.design === "floating"
      ? { opacity: [.85, 1] }
      : { opacity: [.78, 1], transform: ["translateY(6px)", "translateY(0)"] }, { duration: .18, ease: [.23,1,.32,1] });
    const owned = { element: stage, animation, styles }; pageAnimation.current = owned;
    const release = () => { if (pageAnimation.current === owned) { pageAnimation.current = null; restoreMotionStyles(stage, styles); } };
    void animation.then(release, release);
    return () => { animation.stop(); release(); };
  }, [page, root]);
  useEffect(() => {
    const host = root.current;
    if (!host) return;
    const running = new Map<HTMLElement, ReturnType<typeof animate>>();
    const interrupted = new WeakSet<HTMLElement>();
    const originalStyles = new Map<HTMLElement, ReturnType<typeof captureMotionStyles>>();
    const surfaceSelector = ".ai-dock-panel,.ai-preview-pane,.ai-plan-panel,[role=tabpanel]";
    const stop = (surface: HTMLElement) => { if(running.has(surface)) interrupted.add(surface); running.get(surface)?.stop(); running.delete(surface); };
    const restore = (surface: HTMLElement) => {
      const styles = originalStyles.get(surface);
      if (styles) restoreMotionStyles(surface, styles);
      originalStyles.delete(surface); interrupted.delete(surface);
    };
    const play = (surface: HTMLElement) => {
      if (quiet() || surface.hidden || !surface.getClientRects().length) { stop(surface); restore(surface); return; }
      stop(surface);
      if (!originalStyles.has(surface)) originalStyles.set(surface, captureMotionStyles(surface));
      if (!interrupted.has(surface)) { surface.style.opacity=".8"; surface.style.transform="translateX(8px)"; }
      interrupted.delete(surface);
      const animation = animate(surface, { opacity: 1, transform: "translateX(0)" }, { type: "spring", duration: .28, bounce: 0 });
      running.set(surface, animation);
      const release = () => { if (running.get(surface) === animation) { running.delete(surface); restore(surface); } };
      void animation.then(release, release);
    };
    const observer = new MutationObserver(records => {
      // Existing inspector panes are retained for drafts/media. Animate the
      // original hidden->visible transition rather than remounting their data.
      const candidates = new Set<HTMLElement>();
      for (const record of records) {
        if (record.type === "attributes" && record.target instanceof HTMLElement && record.target.matches(surfaceSelector)) {
          if (record.target.hidden) stop(record.target);
          else candidates.add(record.target);
        }
        for (const node of record.addedNodes ?? []) {
          if (node instanceof HTMLElement && node.matches(surfaceSelector)) candidates.add(node);
        }
        for (const node of record.removedNodes ?? []) {
          if (!(node instanceof HTMLElement) || host.contains(node)) continue;
          for (const surface of originalStyles.keys()) if (node === surface || node.contains(surface)) { stop(surface); restore(surface); }
        }
      }
      for (const surface of candidates) play(surface);
    });
    observer.observe(host, { subtree: true, childList: true, attributes: true, attributeFilter: ["hidden"] });
    const preferences = window.matchMedia?.(quietQuery);
    const settleQuiet = () => { if (preferences?.matches) for (const surface of originalStyles.keys()) { stop(surface); restore(surface); } };
    preferences?.addEventListener("change", settleQuiet);
    return () => {
      observer.disconnect(); preferences?.removeEventListener("change", settleQuiet);
      for (const surface of originalStyles.keys()) { stop(surface); restore(surface); }
    };
  }, [root]);
}
