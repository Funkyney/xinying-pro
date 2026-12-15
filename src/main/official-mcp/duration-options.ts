/** The renderer's duration is seconds, with 0 reserved for the existing
 * explicitly named `adaptive` mapping. A separately declared -1 token may be
 * selected verbatim, but is never guessed to mean adaptive or mapped from 0. */
export interface OfficialDurationBounds { min: number; max: number }
export interface OfficialFixedDuration { seconds: number; canonical: number | string }
export interface OfficialSpecialDuration { value: -1; canonical: number | string }
export interface OfficialDurationOptions {
  fixed: OfficialFixedDuration[];
  special: OfficialSpecialDuration[];
  adaptive?: string;
  /** The caller must expose/handle these limitations; this is not a complete
   * compatibility result and must not silently bless the whole declaration. */
  unmapped: Array<number | string>;
  failure?: string;
}

// The current official HappyWan declarations expose exact numeric choices up
// to 45 seconds. This bound does not make any intermediate value available:
// every selection must still occur in that model's untouched options array.
const defaults: OfficialDurationBounds = { min: 1, max: 45 };
const record = (value: unknown): value is Record<string, unknown> => Boolean(value) && typeof value === "object" && !Array.isArray(value);

/** Pure read-only projection. Fixed numeric strings retain their exact wire
 * type; sparse official enumerations are never widened into an interval. */
export function parseOfficialDurationOptions(spec: unknown, bounds: OfficialDurationBounds = defaults): OfficialDurationOptions {
  const result: OfficialDurationOptions = { fixed: [], special: [], unmapped: [] };
  const fail = (failure: string): OfficialDurationOptions => ({ ...result, failure });
  if (!Number.isSafeInteger(bounds.min) || !Number.isSafeInteger(bounds.max) || bounds.min <= 0 || bounds.max < bounds.min) return fail("本地时长范围无效");
  if (!record(spec) || spec.supported === false || !Array.isArray(spec.options) || !spec.options.length || spec.options.length > 128) return fail("官方目录未说明 duration 的可用值");
  const fixed = new Map<number, number | string>();
  for (const token of spec.options) {
    if (typeof token !== "string" && typeof token !== "number" || typeof token === "number" && !Number.isFinite(token)) return fail("模型时长枚举包含无效声明");
    if (typeof token === "string" && token.toLowerCase() === "adaptive") {
      if (result.adaptive !== undefined && result.adaptive !== token) return fail("模型自适应时长存在多个调用值，未任取其一");
      result.adaptive = token; continue;
    }
    // Match the real planner's former String comparison exactly: "05", "5.0",
    // whitespace and exponents are not the canonical string form of 5 seconds.
    const seconds = typeof token === "number" ? token : /^-?(?:0|[1-9]\d*)$/.test(token) ? Number(token) : NaN;
    if (seconds === -1) {
      const previous = result.special.find(option => option.value === -1);
      if (previous && previous.canonical !== token) return fail("同一特殊时长存在不同类型的官方调用值，未任取其一");
      if (!previous) result.special.push({ value: -1, canonical: token });
      continue;
    }
    if (Number.isFinite(seconds) && seconds < 0) return fail("模型包含尚未映射的负数时长，未猜测特殊值含义");
    if (!Number.isSafeInteger(seconds) || seconds < bounds.min || seconds > bounds.max) {
      if (!result.unmapped.some(value => Object.is(value, token))) result.unmapped.push(token);
      continue;
    }
    const previous = fixed.get(seconds);
    if (previous !== undefined && previous !== token) return fail("同一时长存在不同类型的官方调用值，未任取其一");
    fixed.set(seconds, token);
  }
  result.fixed = [...fixed].sort(([a], [b]) => a - b).map(([seconds, canonical]) => ({ seconds, canonical }));
  return result;
}

/** Use the same exact mapping for catalog projection and real submission.
 * Other unrepresentable optional tokens do not change a selected fixed value;
 * the parser still returns them to the catalog for explicit limitations. */
export function mapOfficialDuration(spec: unknown, selected: unknown, bounds: OfficialDurationBounds = defaults): { supported: true; canonical: number | string } | { supported: false; reason: string } {
  const options = parseOfficialDurationOptions(spec, bounds);
  if (options.failure) return { supported: false, reason: options.failure };
  if (selected === 0 && options.adaptive !== undefined) return { supported: true, canonical: options.adaptive };
  if (selected === -1) {
    const special = options.special.find(option => option.value === -1);
    return special ? { supported: true, canonical: special.canonical } : { supported: false, reason: "官方接口未支持所选 duration 参数" };
  }
  if (typeof selected !== "number" || !Number.isSafeInteger(selected)) return { supported: false, reason: "官方接口未支持所选 duration 参数" };
  const option = options.fixed.find(value => value.seconds === selected);
  return option ? { supported: true, canonical: option.canonical } : { supported: false, reason: "官方接口未支持所选 duration 参数" };
}
