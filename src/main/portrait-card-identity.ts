/** Read-only projection of rendered role cards. This function is serialized by
 * Playwright: keep it self-contained and never inspect stores, setupState,
 * event handlers or authentication data. A changed site fails closed. */
export interface RenderedPortraitCard {
  displayName: string;
  previewUrl: string;
  officialPortraitId?: string;
  identityStatus: "confirmed" | "missing" | "conflict" | "unavailable";
}

export function readRenderedPortraitCards(elements: Element[]): RenderedPortraitCard[] {
  interface VNode {
    type?: { __name?: string };
    props?: { faceItem?: { id?: unknown; _raw?: { portrait_id?: unknown } } };
    el?: unknown;
    children?: unknown;
    component?: { subTree?: unknown };
    suspense?: { activeBranch?: unknown };
  }
  interface Owner { id?: string; conflict: boolean }
  const targets = new Set(elements);
  const claims = new Map<Element, Set<Owner>>();
  const app = document.querySelector("#app") as (Element & { _vnode?: unknown }) | null;
  const root = app?._vnode;
  const pending: Array<{ node: unknown; owner?: Owner }> = root ? [{ node: root }] : [];
  const seen = new Set<object>();
  // A loaded shared library can contain thousands of real cards. Scale the
  // bounded traversal to that rendered collection, not a first-page budget.
  const limit = Math.min(2_000_000, 50_000 + Math.max(elements.length, document.querySelectorAll(".faceCard").length) * 256);
  let visited = 0, unavailable = !root;
  const scalar = (value: unknown): string | undefined => {
    if (typeof value === "number" && Number.isSafeInteger(value) && value >= 0) return String(value);
    return typeof value === "string" && /^[A-Za-z0-9_-]{1,160}$/.test(value) ? value : undefined;
  };
  while (pending.length) {
    const current = pending.pop()!;
    if (!current.node || typeof current.node !== "object" || seen.has(current.node)) continue;
    seen.add(current.node);
    if (++visited > limit) { unavailable = true; break; }
    if (Array.isArray(current.node)) {
      if (pending.length + current.node.length > limit) { unavailable = true; break; }
      for (const node of current.node) pending.push({ node, owner: current.owner });
      continue;
    }
    const vnode = current.node as VNode;
    let owner = current.owner;
    if (vnode.type?.__name === "faceCard") {
      // Both fields are used by the current public faceCard component. Only
      // corroborating IDs are accepted; no relation to list position/cover.
      const item = vnode.props?.faceItem;
      const values = [item?.id, item?._raw?.portrait_id].filter(value => value !== undefined && value !== null);
      const ids = values.map(scalar);
      owner = { id: ids.find(Boolean), conflict: ids.some(id => !id) || new Set(ids).size > 1 };
    }
    if (owner && vnode.el instanceof Element && targets.has(vnode.el) && vnode.el.isConnected && vnode.el.matches(".faceCard")) {
      const owners = claims.get(vnode.el) ?? new Set<Owner>();
      owners.add(owner); claims.set(vnode.el, owners);
    }
    // Follow rendered children only. Never enumerate arbitrary object keys or
    // execute a slot/render function; inactive suspense content isn't shown.
    if (vnode.component?.subTree) pending.push({ node: vnode.component.subTree, owner });
    if (vnode.suspense?.activeBranch) pending.push({ node: vnode.suspense.activeBranch, owner });
    if (Array.isArray(vnode.children)) pending.push({ node: vnode.children, owner });
  }
  return elements.map(card => {
    const owners = [...(claims.get(card) ?? [])];
    const ids = new Set(owners.map(owner => owner.id));
    const conflict = owners.some(owner => owner.conflict) || ids.size > 1;
    const id = !unavailable && !conflict && ids.size === 1 ? owners[0]?.id : undefined;
    return {
      displayName: (card.querySelector(".face-name-text")?.textContent ?? card.textContent ?? "").replace(/\s+/g, " ").trim(),
      previewUrl: card.querySelector<HTMLImageElement>("img:not(.previewBg)")?.src ?? card.querySelector<HTMLImageElement>("img")?.src ?? "",
      ...(id ? { officialPortraitId: id } : {}),
      identityStatus: unavailable ? "unavailable" : conflict ? "conflict" : id ? "confirmed" : "missing",
    };
  });
}

/** An exact known ID is mandatory. Legacy cover matching is allowed only when
 * exactly one candidate matches; callers must load the relevant collection
 * before attempting that legacy path. Never return the first of duplicates. */
export function uniquePortraitCardIndex<T>(entries: T[], matches: (entry: T) => boolean): number | null {
  let index: number | null = null;
  for (let i = 0; i < entries.length; i += 1) {
    if (!matches(entries[i])) continue;
    if (index !== null) return null;
    index = i;
  }
  return index;
}
