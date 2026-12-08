import type { ClipboardEvent } from "react";

/** File paste shares the same operation lock, frozen conversation and add path
 * as drag/drop. Plain text remains native (selection, undo and IME intact). */
export function pasteComposerFiles(event: ClipboardEvent, options: {
  disabled: boolean; filePath(file: File): string;
  add(paths: string[]): void; native(): void; error(error: unknown): void;
}): void {
  const files = Array.from(event.clipboardData.files);
  if (!files.length && event.clipboardData.getData("text/plain")) return;
  event.preventDefault(); event.stopPropagation();
  if (options.disabled) return;
  try {
    const paths = files.map(file => options.filePath(file));
    if (paths.length && paths.every(Boolean)) options.add(paths);
    else options.native(); // Explorer/Finder may expose only a native file list.
  } catch (error) { options.error(error); }
}
