/** Native picking, chat drops, cleanup and paid approval share one per-result
 * lock, even though their trusted IPC handlers live in different modules. */
const owners = new WeakMap<object, Set<string>>();
export function resultEditLocks(owner: object): Set<string> {
  let locks = owners.get(owner);
  if (!locks) { locks = new Set(); owners.set(owner, locks); }
  return locks;
}
