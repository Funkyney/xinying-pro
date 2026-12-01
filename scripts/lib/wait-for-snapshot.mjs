// Poll from the Node test host, not an async waitForFunction predicate. Some
// Playwright builds accept its Promise before the resolved condition is true.
// Each read is awaited in full; failures propagate without retries. The deadline
// bounds polling, not the lifetime of an underlying IPC or native operation.
export async function waitForSnapshot(read, ready, { label, timeoutMs = 15_000, intervalMs = 20 } = {}) {
  if (typeof read !== "function" || typeof ready !== "function" || typeof label !== "string" || !label.trim()
    || !Number.isSafeInteger(timeoutMs) || timeoutMs < 1 || !Number.isSafeInteger(intervalMs) || intervalMs < 1) {
    throw new TypeError("Snapshot wait requires read/ready functions, a label and positive integer limits");
  }
  const deadline = performance.now() + timeoutMs;
  while (true) {
    const snapshot = await read();
    const accepted = ready(snapshot);
    if (typeof accepted !== "boolean") {
      // Avoid an unhandled rejection from an accidentally async predicate, but
      // never treat that Promise (or any other truthy value) as success.
      if (accepted && typeof accepted.then === "function") void Promise.resolve(accepted).catch(() => undefined);
      throw new TypeError("Snapshot readiness must return a synchronous boolean");
    }
    const remaining = deadline - performance.now();
    if (remaining <= 0) throw new Error(`Timed out waiting for ${label}`);
    if (accepted === true) return snapshot;
    await new Promise(resolve => setTimeout(resolve, Math.min(intervalMs, remaining)));
    if (performance.now() >= deadline) throw new Error(`Timed out waiting for ${label}`);
  }
}
