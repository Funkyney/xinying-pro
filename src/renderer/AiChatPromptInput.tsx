import { useId, useLayoutEffect, useRef, useState, type ReactElement, type ReactNode, type RefObject } from "react";
import { FileText, FolderOpen, Image, Music, Video } from "lucide-react";
import type { AiAttachment } from "../shared/ai-contracts";
import { attachmentMentionQuery, attachmentMentions, filterAttachmentMentions, insertAttachmentMention, type AttachmentMention } from "./ai-attachment-mentions";

const icons = { text: FileText, document: FileText, directory: FolderOpen, image: Image, video: Video, audio: Music };

export function AiChatPromptInput({ inputRef, value, attachments, disabled, placeholder, onChange, onSend, renderInput }: {
  inputRef: RefObject<HTMLTextAreaElement | null>; value: string; attachments: AiAttachment[]; disabled: boolean;
  placeholder: string; onChange(value: string): void; onSend(): void;
  renderInput?(input: ReactElement): ReactNode;
}) {
  const menuId = useId();
  const [selection, setSelection] = useState({ start: 0, end: 0 });
  const [focused, setFocused] = useState(false);
  const [composing, setComposing] = useState(false);
  const composition = useRef(false);
  const [dismissed, setDismissed] = useState("");
  const [active, setActive] = useState<string | null>(null);
  const pendingCaret = useRef<number | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const query = focused && !disabled && !composing ? attachmentMentionQuery(value, selection.start, selection.end) : null;
  const signature = query ? JSON.stringify([query.start, query.end, query.query]) : "";
  const matches = query ? filterAttachmentMentions(attachmentMentions(attachments), query.query) : [];
  const open = Boolean(query && matches.length && dismissed !== signature);
  const selected = Math.max(0, matches.findIndex(item => item.attachment.id === active));
  const updateSelection = (input: HTMLTextAreaElement) => setSelection({ start: input.selectionStart, end: input.selectionEnd });
  useLayoutEffect(() => { setActive(null); }, [signature]);
  useLayoutEffect(() => {
    if (pendingCaret.current === null) return;
    const caret = pendingCaret.current; pendingCaret.current = null;
    inputRef.current?.focus(); inputRef.current?.setSelectionRange(caret, caret);
    setSelection({ start: caret, end: caret });
  });
  useLayoutEffect(() => { if (open) list.current?.querySelector('[aria-selected="true"]')?.scrollIntoView({ block: "nearest" }); }, [open, selected]);
  const choose = (item: AttachmentMention) => {
    // Selection and candidates always come from the current draft, not from an
    // earlier attachment receipt or a stale menu rendered before removal.
    if (!query || !attachments.some(attachment => attachment.id === item.attachment.id)) return;
    const inserted = insertAttachmentMention(value, query, item.label);
    pendingCaret.current = inserted.caret; setDismissed(signature); onChange(inserted.text);
  };
  const input = <textarea ref={inputRef} id="ai-director-prompt" value={value} placeholder={placeholder} disabled={disabled} rows={2}
      aria-autocomplete="list" aria-haspopup="listbox" aria-expanded={open} aria-controls={open ? menuId : undefined}
      aria-activedescendant={open ? `${menuId}-${matches[selected].attachment.id}` : undefined}
      onFocus={event => { setFocused(true); updateSelection(event.currentTarget); }} onBlur={() => { setFocused(false); setDismissed(""); }}
      onSelect={event => updateSelection(event.currentTarget)}
      onCompositionStart={() => { composition.current = true; setComposing(true); }}
      onCompositionEnd={event => { composition.current = false; setComposing(false); updateSelection(event.currentTarget); }}
      onChange={event => { setDismissed(""); updateSelection(event.currentTarget); onChange(event.currentTarget.value); }}
      onKeyDown={event => {
        if (composition.current || event.nativeEvent.isComposing || event.keyCode === 229) return;
        if (open && (event.key === "ArrowDown" || event.key === "ArrowUp")) {
          event.preventDefault(); setActive(matches[(selected + (event.key === "ArrowDown" ? 1 : matches.length - 1)) % matches.length].attachment.id); return;
        }
        if (open && event.key === "Enter" && !event.shiftKey) { event.preventDefault(); choose(matches[selected]); return; }
        if (open && event.key === "Escape") { event.preventDefault(); event.stopPropagation(); setDismissed(signature); return; }
        if (event.key === "Enter" && (event.ctrlKey || event.metaKey)) { event.preventDefault(); onSend(); }
      }} />;
  return <div className="ai-prompt-input">
    <label className="sr-only" htmlFor="ai-director-prompt">给 AI 导演的消息</label>
    {renderInput ? renderInput(input) : input}
    {open && <div ref={list} id={menuId} className="ai-attachment-mentions" role="listbox" aria-label="引用已添加素材">
      {matches.map((item, index) => { const Icon = icons[item.attachment.kind]; return <button key={item.attachment.id} id={`${menuId}-${item.attachment.id}`} type="button" role="option"
        aria-selected={index === selected} tabIndex={-1} title={item.attachment.path}
        onMouseDown={event => event.preventDefault()} onPointerMove={() => setActive(item.attachment.id)} onClick={() => choose(item)}>
        <Icon size={16} /><strong>{item.label}</strong>{item.label !== `@${item.attachment.name}` && <span>{item.attachment.name}</span>}
      </button>; })}
    </div>}
  </div>;
}
