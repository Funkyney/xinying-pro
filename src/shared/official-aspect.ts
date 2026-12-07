/** Official image task details can normalize "21:9" to "3136x1344".
 * This proves only the exact ratio, not resolution, prompt or other settings.
 * No rounding/tolerance, coercion, defaults or arbitrary aliases are allowed. */
export function isExactOfficialAspectDimensions(expected: unknown, returned: unknown): boolean {
  if (typeof expected !== "string" || typeof returned !== "string") return false;
  const ratio = /^([1-9]\d{0,3}):([1-9]\d{0,3})$/.exec(expected);
  const dimensions = /^([1-9]\d{0,4})[x×]([1-9]\d{0,4})$/.exec(returned);
  if (!ratio || !dimensions) return false;
  const [width, height] = dimensions.slice(1).map(Number);
  return width <= 65536 && height <= 65536 && Number(ratio[1]) * height === Number(ratio[2]) * width;
}
