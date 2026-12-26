/** Official receipts may change only the case of a resolution unit (4K ->
 * 4k, 1080p -> 1080P). Preserve the exact numeric spelling and primitive type.
 * This is not a resolution alias table: no dimensions, defaults, trimming,
 * rounding or 4K/2160p conversion can establish an equivalent request. */
export function isExactOfficialResolutionCaseVariant(expected: unknown, returned: unknown): boolean {
  if (typeof expected !== "string" || typeof returned !== "string") return false;
  const unitResolution = /^(?:[1-9]\d{0,2}(?:\.\d{1,2})?[kK]|[1-9]\d{2,4}[pP])(?![\s\S])/;
  return unitResolution.test(expected) && unitResolution.test(returned)
    && expected.toLowerCase() === returned.toLowerCase();
}
