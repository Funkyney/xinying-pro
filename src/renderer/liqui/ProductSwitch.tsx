import { forwardRef, useImperativeHandle, useLayoutEffect, useRef, useState, type InputHTMLAttributes } from "react";
import { Switch } from "./ui/switch";
import { nativeControlLabel, nativeDisabled, nativeMirrorStyle, observeNativeControl } from "./native-form-control";

/** Only boolean switch rows use this adapter; selection/list checkboxes remain
 * native. The mirror alone owns the original change event, name and validity. */
export const ProductSwitch = forwardRef<HTMLInputElement, Omit<InputHTMLAttributes<HTMLInputElement>, "type"> & { type?: "checkbox" }>(function ProductSwitch({ onChange, onFocus, className = "", style, tabIndex, ...props }, forwardedRef) {
  const native = useRef<HTMLInputElement>(null), host = useRef<HTMLSpanElement>(null);
  const [snapshot, setSnapshot] = useState({ checked: Boolean(props.checked ?? props.defaultChecked), disabled: Boolean(props.disabled), label: props["aria-label"] ?? "" }), [, refresh] = useState(0);
  const latest = useRef(snapshot); latest.current = snapshot;
  useImperativeHandle(forwardedRef, () => native.current!, []);
  const read = () => {
    const node = native.current;
    if (!node) return;
    const next = { checked: node.checked, disabled: nativeDisabled(node), label: nativeControlLabel(node) };
    if (JSON.stringify(next) !== JSON.stringify(latest.current)) { latest.current = next; setSnapshot(next); }
  };
  useLayoutEffect(read);
  useLayoutEffect(() => observeNativeControl(native.current!, read), [props.form]);
  const blocked = () => nativeDisabled(native.current) || Boolean(props.readOnly);
  return <span ref={host} className="product-switch" data-product-control="switch" style={{ display: "inline-flex", position: "relative", flex: "0 0 auto" }}
    onPointerDownCapture={event => { if (blocked()) { event.preventDefault(); event.stopPropagation(); } }}
    onClickCapture={event => { if (blocked()) { event.preventDefault(); event.stopPropagation(); } }}
    onKeyDownCapture={event => { if (blocked()) { event.preventDefault(); event.stopPropagation(); } }}>
    <input {...props} type="checkbox" ref={native} className={className} style={{ ...style, ...nativeMirrorStyle }} tabIndex={-1} aria-hidden="true" data-product-native-mirror="switch"
      onFocus={event => { onFocus?.(event); host.current?.querySelector<HTMLElement>('[role="switch"]')?.focus({ preventScroll: true }); }}
      onChange={event => {
        if (blocked()) { event.preventDefault(); refresh(value => value + 1); return; }
        onChange?.(event); refresh(value => value + 1);
      }} />
    <Switch checked={snapshot.checked} disabled={props.disabled || snapshot.disabled} readOnly={props.readOnly} tabIndex={tabIndex}
      aria-label={props["aria-labelledby"] ? props["aria-label"] : snapshot.label || props["aria-label"]} aria-labelledby={props["aria-labelledby"]}
      aria-describedby={props["aria-describedby"]} aria-required={props.required || undefined} aria-invalid={props["aria-invalid"]}
      onCheckedChange={(next, details) => {
        const node = native.current;
        if (blocked() || !node) { details.cancel(); return; }
        if (node.checked !== next) node.click();
      }} />
  </span>;
});
