import { useCallback, useEffect, type RefObject } from "react";

/** Native details keep their DOM/drafts; only floating dismissal is added. */
export function useDismissableDetails(ref: RefObject<HTMLDetailsElement | null>, enabled = true) {
  const close = useCallback((restoreFocus = false) => {
    const node = ref.current;
    if (!node?.open) return;
    node.open = false;
    if (restoreFocus) node.querySelector<HTMLElement>(":scope > summary")?.focus({ preventScroll: true });
  }, [ref]);
  useEffect(() => {
    if (!enabled) return;
    const ownedByOverlay = (target: EventTarget | null) => target instanceof Element
      && Boolean(target.closest('dialog[open], [role="dialog"], [role="listbox"], [role="menu"]'));
    const outside = (event: PointerEvent) => {
      const node = ref.current;
      if (node?.open && event.target instanceof Node && !node.contains(event.target) && !ownedByOverlay(event.target)) close(node.contains(document.activeElement));
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== "Escape" || event.defaultPrevented || !ref.current?.open || ownedByOverlay(event.target)
        || document.querySelector('dialog[open]')) return;
      event.preventDefault(); event.stopPropagation(); close(true);
    };
    document.addEventListener("pointerdown", outside);
    document.addEventListener("keydown", escape);
    return () => { document.removeEventListener("pointerdown", outside); document.removeEventListener("keydown", escape); };
  }, [ref, enabled, close]);
  return close;
}
