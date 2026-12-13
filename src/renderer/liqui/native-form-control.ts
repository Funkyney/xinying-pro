import type { CSSProperties } from "react";

// Visually hidden, not display:none: the real native control still owns refs,
// form data, required/invalid, autofill and existing React change handlers.
export const nativeMirrorStyle: CSSProperties = { position: "absolute", width: 1, height: 1, padding: 0, margin: -1, border: 0,
  overflow: "hidden", clip: "rect(0,0,0,0)", clipPath: "inset(50%)", whiteSpace: "nowrap", opacity: 0 };
export const nativeDisabled = (node: HTMLSelectElement | HTMLInputElement | null) => !node || node.disabled || node.matches(":disabled");

export function nativeControlLabel(node: HTMLSelectElement | HTMLInputElement): string {
  const explicit = node.getAttribute("aria-label");
  if (explicit) return explicit;
  return [...node.labels ?? []].map(label => {
    const strong = label.querySelector("strong");
    if (strong?.textContent?.trim()) return strong.textContent.trim();
    const copy = label.cloneNode(true) as HTMLElement;
    copy.querySelectorAll("[data-product-control],input,select,textarea,button").forEach(child => child.remove());
    return copy.textContent?.replace(/\s+/g, " ").trim() ?? "";
  }).filter(Boolean).join(" ") || node.title;
}

/** Observe only this control and inherited disabled fieldsets, never a page or
 * user file. Event-time guards remain necessary before this observer runs. */
export function observeNativeControl(node: HTMLSelectElement | HTMLInputElement, read: () => void): () => void {
  let live = true;
  const refresh = () => { if (live) read(); };
  const observer = new MutationObserver(refresh);
  observer.observe(node, { attributes: true, childList: true, characterData: true, subtree: true });
  for (let parent = node.parentElement; parent; parent = parent.parentElement) {
    if (parent.tagName === "FIELDSET") observer.observe(parent, { attributes: true, attributeFilter: ["disabled"] });
  }
  const form = node.form, reset = () => queueMicrotask(refresh);
  form?.addEventListener("reset", reset);
  return () => { live = false; observer.disconnect(); form?.removeEventListener("reset", reset); };
}
