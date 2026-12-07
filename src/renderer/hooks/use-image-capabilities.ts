import { useEffect, useState } from "react";
import type { GenerationCapabilities } from "../../shared/contracts";

export function useImageCapabilities(enabled: boolean): GenerationCapabilities | null {
  const [value, setValue] = useState<GenerationCapabilities | null>(null);
  useEffect(() => {
    let live = true;
    setValue(null);
    if (enabled && window.xinying?.generationCapabilities) void window.xinying.generationCapabilities("image-generation")
      .then(result => { if (live) setValue(result); }).catch(() => { /* Unknown is not approval; submit still preflights. */ });
    return () => { live = false; };
  }, [enabled]);
  return value;
}
