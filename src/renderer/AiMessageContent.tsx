import { useEffect, useRef, useState } from "react";
import { Check, Copy } from "lucide-react";
import Markdown from "react-markdown";
import remarkGfm from "remark-gfm";
import type { AiMessage } from "../shared/ai-contracts";

export interface AiMessagePart { kind: "text" | "block"; text: string; language?: string }
/** Presentation only. Never interprets text as a plan, command or executable HTML. */
export function aiMessageParts(text: string): AiMessagePart[] {
  const result: AiMessagePart[] = [];
  const fence = /^([ \t]{0,3})(`{3,}|~{3,})([^\r\n]*)\r?\n/gm;
  let start = 0, match: RegExpExecArray | null;
  while ((match = fence.exec(text))) {
    const marker = match[2], bodyStart = fence.lastIndex;
    const close = new RegExp(`^[ \\t]{0,3}${marker[0]}{${marker.length},}[ \\t]*\\r?$`, "gm");
    close.lastIndex = bodyStart;
    const end = close.exec(text);
    if (!end) break; // Incomplete stream remains ordinary selectable text.
    if (match.index > start) result.push({ kind: "text", text: text.slice(start, match.index) });
    // Exclude only the structural line break before the closing fence, never
    // trim the user's indentation, leading spaces or meaningful blank lines.
    const body = text.slice(bodyStart, end.index).replace(/\r?\n$/, "");
    result.push({ kind: "block", text: body, language: match[3].trim().slice(0, 60) });
    start = end.index + end[0].length; fence.lastIndex = start;
  }
  if (start < text.length) result.push({ kind: "text", text: text.slice(start) });
  return result;
}

export function AiCopyButton({ text, label = "复制", disabled = false }: { text: string; label?: string; disabled?: boolean }) {
  const [state, setState] = useState<"idle" | "copying" | "copied" | "failed">("idle");
  const operation = useRef(0), live = useRef(true), pending = useRef(false);
  const timer = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => { live.current = true; return () => { live.current = false; operation.current++; clearTimeout(timer.current); }; }, []);
  useEffect(() => { operation.current++; setState("idle"); clearTimeout(timer.current); }, [text]);
  const copy = async () => {
    if (pending.current || disabled) return;
    const ticket = ++operation.current; pending.current = true; setState("copying");
    try { await navigator.clipboard.writeText(text); if (live.current && ticket === operation.current) setState("copied"); }
    catch { if (live.current && ticket === operation.current) setState("failed"); }
    finally {
      pending.current = false;
      if (live.current && ticket === operation.current) timer.current = setTimeout(() => setState("idle"), 1800);
    }
  };
  return <span className="ai-copy-control"><button type="button" className="ai-copy-button" aria-label={label} disabled={disabled || state === "copying" || !text} onClick={() => void copy()}>
    {state === "copied" ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}<span>{state === "copied" ? "已复制" : state === "copying" ? "复制中…" : label}</span>
  </button><span className={state === "failed" ? "ai-error" : "sr-only"} role="status">{state === "copied" ? `${label}成功` : state === "failed" ? "复制失败，请选中文字复制" : ""}</span></span>;
}

function CopyBlock({ text, title, disabled }: { text: string; title: string; disabled: boolean }) {
  return <section className="ai-copy-block" aria-label={title}><header><span>{title}</span><AiCopyButton text={text} label={title.startsWith("提示词") ? "复制提示词" : "复制内容"} disabled={disabled} /></header><pre><code>{text}</code></pre></section>;
}

function MessageProse({ text, streaming }: { text: string; streaming: boolean }) {
  // Keep incomplete fenced blocks as literal text until the existing exact-copy
  // parser can separate them. Never run raw HTML or fetch Markdown image URLs.
  if (streaming && /(?:^|\n)[ \t]{0,3}(?:`{3,}|~{3,})/.test(text)) return <div className="ai-message-prose ai-message-raw">{text}</div>;
  return <div className="ai-message-prose"><Markdown remarkPlugins={[remarkGfm]} skipHtml
    urlTransform={url => /^https?:\/\//i.test(url) ? url : ""}
    components={{ a: ({ children, href }) => href ? <a href={href} target="_blank" rel="noopener noreferrer">{children}</a> : <span>{children}</span>,
      img: ({ alt }) => <span>{alt ? `[图片：${alt}]` : "[图片链接]"}</span> }}>{text}</Markdown></div>;
}

export function AiMessageContent({ message }: { message: AiMessage }) {
  const parts = aiMessageParts(message.text), delivery = message.planDelivery;
  const disabled = message.status === "streaming";
  const hasPromptBlock = Boolean(delivery && parts.some(part => part.kind === "block" && part.text === delivery.prompt));
  const fullText = delivery && !message.text.includes(delivery.prompt) ? `${message.text}${message.text ? "\n\n" : ""}${delivery.prompt}` : message.text;
  return <div className="ai-message-content">
    {parts.map((part, index) => part.kind === "block" ? <CopyBlock key={index} text={part.text} disabled={disabled}
      title={/^(prompt|seedance|提示词)/i.test(part.language ?? "") ? "提示词" : part.language ? `代码 · ${part.language}` : "可复制文本"} /> : <MessageProse key={index} text={part.text} streaming={disabled} />)}
    {delivery && !hasPromptBlock && <CopyBlock text={delivery.prompt} title={`提示词 · 方案 v${delivery.revision}`} disabled={false} />}
    {delivery && <small className="ai-plan-delivered">已同步本地方案 v{delivery.revision} · 未因此提交生成</small>}
    {!disabled && fullText && <footer className="ai-message-actions"><AiCopyButton text={fullText} label={message.role === "user" ? "复制消息" : "复制回复"} /></footer>}
  </div>;
}
