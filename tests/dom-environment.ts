// JSDOM has no layout engine and does not currently provide ResizeObserver.
// Production Electron/WebView uses the real browser implementation. Individual
// geometry tests can replace this inert observer and drive measurements.
if (typeof window !== "undefined" && typeof globalThis.ResizeObserver === "undefined") {
  globalThis.ResizeObserver = class implements ResizeObserver {
    observe(): void {}
    unobserve(): void {}
    disconnect(): void {}
  };
}

// Liqui's real switch observes reduced-motion. Preserve the product's responsive
// width queries as well: callers can read a live matches value, and resize only
// notifies listeners when that query actually crosses its boundary. Individual
// accessibility tests may replace the default no-preference implementation.
if (typeof window !== "undefined" && typeof window.matchMedia !== "function") {
  const evaluate = (query: string): boolean => query.split(",").some(branch => {
    const conditions = [...branch.matchAll(/\(([^)]+)\)/g)].map(match => match[1].trim());
    if (!conditions.length) return /^(?:all|screen)$/i.test(branch.trim());
    return conditions.every(condition => {
      const width = /^(min|max)-width\s*:\s*([\d.]+)px$/i.exec(condition);
      if (!width) return false; // prefers-* has no preference unless a test opts in.
      return width[1].toLowerCase() === "min" ? window.innerWidth >= Number(width[2]) : window.innerWidth <= Number(width[2]);
    });
  });
  const liveQueries = new Set<() => void>();
  window.addEventListener("resize", () => liveQueries.forEach(update => update()));
  window.matchMedia = (query: string): MediaQueryList => {
    const target = new EventTarget(), listeners = new Set<EventListenerOrEventListenerObject>();
    let previous = evaluate(query), changeHandler: MediaQueryList["onchange"] = null;
    const update = () => {
      const next = evaluate(query);
      if (next === previous) return;
      previous = next;
      const event = new Event("change") as MediaQueryListEvent;
      Object.defineProperties(event, { matches: { value: next }, media: { value: query } });
      result.dispatchEvent(event);
    };
    const watch = () => {
      if (listeners.size || changeHandler) { previous = evaluate(query); liveQueries.add(update); }
      else liveQueries.delete(update);
    };
    const result: MediaQueryList = {
      get matches() { return evaluate(query); }, media: query,
      get onchange() { return changeHandler; },
      set onchange(handler) { changeHandler = handler; watch(); },
      addListener(callback) { if (callback) result.addEventListener("change", callback as EventListener); },
      removeListener(callback) { if (callback) result.removeEventListener("change", callback as EventListener); },
      addEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | AddEventListenerOptions) {
        target.addEventListener(type, listener, options);
        if (type === "change" && listener) { listeners.add(listener); watch(); }
      },
      removeEventListener(type: string, listener: EventListenerOrEventListenerObject | null, options?: boolean | EventListenerOptions) {
        target.removeEventListener(type, listener, options);
        if (type === "change" && listener) { listeners.delete(listener); watch(); }
      },
      dispatchEvent(event) {
        const accepted = target.dispatchEvent(event);
        if (event.type === "change") changeHandler?.call(result, event as MediaQueryListEvent);
        return accepted;
      },
    };
    return result;
  };
}

// JSDOM cannot render browser backdrop filters. Let the real Liqui package use
// its supported non-refraction tier instead of claiming optical capabilities.
if (typeof window !== "undefined") {
  if (typeof globalThis.CSS === "undefined") Object.defineProperty(globalThis, "CSS", { configurable: true, value: {} });
  if (typeof CSS.supports !== "function") CSS.supports = () => false;
}
