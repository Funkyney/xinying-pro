import { forwardRef, useCallback, useId, useLayoutEffect, useRef, useState, type SelectHTMLAttributes } from "react";
import { Select, SelectContent, SelectGroup, SelectGroupLabel, SelectItem, SelectTrigger, SelectValue } from "./ui/select";
import { nativeControlLabel, nativeDisabled, nativeMirrorStyle, observeNativeControl } from "./native-form-control";

interface Option { value: string; label: string; disabled: boolean; group: string | null }
interface Snapshot { value: string; label: string; disabled: boolean; options: Option[]; fallback: string | null }
const empty: Snapshot = { value: "", label: "", disabled: false, options: [], fallback: null };

/** Liqui/Base UI owns the visible menu and keyboard behavior. The unchanged
 * select is the sole form/ref/event authority, not an overlaid click target. */
export const ProductSelect = forwardRef<HTMLSelectElement, SelectHTMLAttributes<HTMLSelectElement>>(function ProductSelect({ children, onChange, onFocus, className = "", style, tabIndex, id, ...props }, forwardedRef) {
  const native = useRef<HTMLSelectElement>(null), visible = useRef<HTMLButtonElement>(null), generatedId = useId();
  const [snapshot, setSnapshot] = useState(empty), [open, setOpen] = useState(false), [, refresh] = useState(0);
  const latest = useRef(snapshot); latest.current = snapshot;
  const setNative = useCallback((node: HTMLSelectElement | null) => {
    native.current = node;
    if (typeof forwardedRef === "function") forwardedRef(node); else if (forwardedRef) forwardedRef.current = node;
  }, [forwardedRef]);
  const read = () => {
    const node = native.current;
    if (!node) return;
    const options = [...node.options].map(option => ({ value: option.value, label: option.label, disabled: option.disabled || Boolean(option.parentElement?.tagName === "OPTGROUP" && (option.parentElement as HTMLOptGroupElement).disabled), group: option.parentElement?.tagName === "OPTGROUP" ? (option.parentElement as HTMLOptGroupElement).label : null }));
    const fallback = node.multiple ? "multiple" : node.size > 1 ? "listbox-size" : new Set(options.map(option => option.value)).size !== options.length ? "duplicate-values" : null;
    const next = { value: node.value, label: nativeControlLabel(node), disabled: nativeDisabled(node), options, fallback };
    if (JSON.stringify(next) !== JSON.stringify(latest.current)) { latest.current = next; setSnapshot(next); }
    if (next.disabled || fallback) setOpen(false);
  };
  useLayoutEffect(read);
  useLayoutEffect(() => observeNativeControl(native.current!, read), [props.multiple, props.size, props.form, snapshot.fallback]);
  const fallback = Boolean(props.multiple || (props.size ?? 0) > 1 || snapshot.fallback);
  const groups: Array<{ label: string | null; options: Array<Option & { index: number }> }> = [];
  snapshot.options.forEach((option, index) => {
    const previous = groups.at(-1);
    if (previous && previous.label === option.group) previous.options.push({ ...option, index });
    else groups.push({ label: option.group, options: [{ ...option, index }] });
  });
  const choose = (value: string | null) => {
    const node = native.current;
    if (!node || nativeDisabled(node) || node.multiple || node.size > 1 || value === null
      || ![...node.options].some(option => option.value === value && !option.disabled && !(option.parentElement?.tagName === "OPTGROUP" && (option.parentElement as HTMLOptGroupElement).disabled))) return false;
    if (node.value === value) return true;
    node.value = value;
    // Actual DOM events: existing handlers see the real select target/value.
    node.dispatchEvent(new Event("input", { bubbles: true }));
    node.dispatchEvent(new Event("change", { bubbles: true }));
    return true;
  };
  const mirror = <select {...props} id={id ?? `product-select-${generatedId}`} ref={setNative} className={className} style={fallback ? style : { ...style, ...nativeMirrorStyle }}
    data-product-native-mirror="select" data-native-fallback={fallback ? (snapshot.fallback ?? (props.multiple ? "multiple" : "listbox-size")) : undefined}
    aria-hidden={fallback ? props["aria-hidden"] : true} tabIndex={fallback ? tabIndex : -1}
    onFocus={event => { onFocus?.(event); if (!fallback) visible.current?.focus({ preventScroll: true }); }}
    onChange={event => {
      if (nativeDisabled(event.currentTarget)) { event.preventDefault(); refresh(value => value + 1); return; }
      onChange?.(event); refresh(value => value + 1);
    }}>{children}</select>;
  if (fallback) return mirror;
  return <span className={`product-select ${className}`} data-product-control="select" style={{ display: "inline-grid", position: "relative", minWidth: 0, width: "100%", ...style }}>
    {mirror}
    <Select value={snapshot.value} items={snapshot.options.map(option => ({ value: option.value, label: option.label }))} disabled={props.disabled || snapshot.disabled}
      open={open} onOpenChange={(next, details) => {
        if (next && nativeDisabled(native.current)) { details.cancel(); setOpen(false); return; }
        setOpen(next);
      }} onValueChange={(value, details) => { if (!choose(value)) details.cancel(); }}>
      <SelectTrigger ref={visible} className="product-select-trigger min-w-0 w-full" tabIndex={tabIndex} title={props.title}
        aria-label={props["aria-labelledby"] ? props["aria-label"] : snapshot.label || props["aria-label"]} aria-labelledby={props["aria-labelledby"]}
        aria-describedby={props["aria-describedby"]} aria-required={props.required || undefined} aria-invalid={props["aria-invalid"]}
        onPointerDownCapture={event => { if (nativeDisabled(native.current)) { event.preventDefault(); event.stopPropagation(); } }}
        onKeyDownCapture={event => { if (nativeDisabled(native.current)) { event.preventDefault(); event.stopPropagation(); } }}>
        <SelectValue />
      </SelectTrigger>
      <SelectContent className="product-select-popup">
        {groups.map((group, index) => {
          const items = group.options.map(option => <SelectItem key={option.index} value={option.value} label={option.label} disabled={option.disabled}>{option.label}</SelectItem>);
          return group.label !== null ? <SelectGroup key={index}><SelectGroupLabel>{group.label}</SelectGroupLabel>{items}</SelectGroup> : items;
        })}
      </SelectContent>
    </Select>
  </span>;
});
