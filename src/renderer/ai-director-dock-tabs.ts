/** Closing a tab is not the same as collapsing the dock. Keep an unrelated
 * active pane, otherwise select the next tab (or the previous tab at the end).
 * Missing/stale close callbacks must not change the current selection. */
export function directorDockTabAfterClose(tabs: readonly string[], active: string | null, closing: string): string | null {
  if (active !== closing) return active;
  const index = tabs.indexOf(closing);
  if (index < 0) return active;
  return tabs[index + 1] ?? tabs[index - 1] ?? null;
}
