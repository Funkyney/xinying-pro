import path from "node:path";
import { OFFICIAL_ORIGIN } from "./transport";

export function officialRuntimeNativeCommandAllowed(args: string[]): boolean {
  if (args.length === 2 && args[0] === "version" && args[1] === "--json") return true;
  if (args.length === 3 && args.join(" ") === "material upload --help") return true;
  try {
    if (args.length !== 7 || args[0] !== "material" || args[1] !== "upload" || !path.isAbsolute(args[2])
      || args[3] !== "--runtime-endpoint" || args[5] !== "--runtime-lease-stdin" || args[6] !== "--json") return false;
    const endpoint = new URL(args[4]);
    return endpoint.origin === OFFICIAL_ORIGIN && !endpoint.username && !endpoint.password && !endpoint.hash;
  } catch { return false; }
}
