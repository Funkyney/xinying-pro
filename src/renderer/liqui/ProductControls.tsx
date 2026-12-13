import { useEffect, useState, type ComponentPropsWithRef } from "react";
import { LiquiGlass } from "@liqui-design/glass";
import { Button } from "./ui/button";
import { Input } from "./ui/input";

/** Native semantics stay native: in particular an omitted type still has the
 * browser's submit meaning inside a form. Liqui owns press/focus/material. */
export function ProductButton({ className = "", type, ...props }: ComponentPropsWithRef<"button">) {
  return <Button {...props} type={type ?? "submit"} variant={className.split(/\s+/).includes("danger") ? "danger" : "accent"} className={`product-button ${className}`} />;
}

/** File pickers, ranges and selection checkboxes keep their browser contract;
 * text/search/number/API fields use the actual Liqui Input, not a CSS imitation. */
export function ProductInput({ className = "", type, ...props }: ComponentPropsWithRef<"input">) {
  if (["checkbox", "radio", "file", "hidden", "range", "color"].includes(type ?? "")) return <input {...props} type={type} className={className} />;
  return <Input {...props} type={type} className={`product-input ${className}`} inputClassName={`product-input-native ${className}`} glass={{ frost: .55, blur: 2, refraction: 35, bezel: 9 }} />;
}

/** The same Liqui kernel used by the registry controls supplies the large
 * surfaces. This layer is decorative; it never owns a form or editable DOM. */
export function ProductGlassBackdrop({ radius = 20, frost = .55, className = "" }: { radius?: number; frost?: number; className?: string }) {
  const floating = document.documentElement.dataset.design === "floating";
  const [reduced, setReduced] = useState(() => Boolean(window.matchMedia?.("(prefers-reduced-transparency: reduce), (prefers-contrast: more)").matches));
  useEffect(() => {
    const media = window.matchMedia?.("(prefers-reduced-transparency: reduce), (prefers-contrast: more)");
    if (!media) return;
    const update = () => setReduced(media.matches);
    update(); media.addEventListener("change", update);
    return () => media.removeEventListener("change", update);
  }, []);
  return reduced ? null : <LiquiGlass aria-hidden="true" inert className={`product-glass-backdrop ${className}`} material="auto" radius={radius} blur={floating ? 9 : 3} frost={frost} refraction={floating ? 46 : 60} bezel={floating ? 20 : 18} {...(floating ? { edgeShade: .08, hairline: .2, brightness: 1, saturation: 1 } : {})} />;
}
