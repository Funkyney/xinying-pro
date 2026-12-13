import { createContext, forwardRef, useContext, useLayoutEffect, useMemo, type ComponentPropsWithoutRef, type ReactElement, type ReactNode } from "react";
import { AssistantRuntimeProvider, ComposerPrimitive, MessagePrimitive, ThreadPrimitive, useAuiState, useExternalStoreRuntime, type ThreadMessageLike } from "@assistant-ui/react";
import type { AiMessage } from "../shared/ai-contracts";

/** A display projection only. The existing Director store still owns every
 * message, attachment, stream, tool invocation, draft and send operation. */
export function directorAssistantMessage(message: AiMessage): ThreadMessageLike {
  const timestamp = new Date(message.createdAt);
  const common = { id: message.id, role: message.role, content: message.text,
    ...(Number.isFinite(timestamp.getTime()) ? { createdAt: timestamp } : {}) };
  // assistant-ui deliberately rejects a status on non-assistant messages.
  if (message.role !== "assistant") return common;
  const status = message.status === "streaming" ? { type: "running" as const }
    : message.status === "failed" ? { type: "incomplete" as const, reason: "error" as const }
    : message.status === "interrupted" ? { type: "incomplete" as const, reason: "cancelled" as const }
    : { type: "complete" as const, reason: "stop" as const };
  return { ...common, status };
}

const OriginalMessages = createContext<ReadonlyMap<string, AiMessage>>(new Map());
const rejectRuntimeSend = async () => { throw new Error("Director messages must use the existing controlled send workflow"); };

/** Mount once per real conversation. No assistant-ui mutation adapters are
 * installed: its primitives render the host's authoritative snapshot only. */
export function AiAssistantThread({ messages, isRunning, disabled, children }: {
  messages: readonly AiMessage[]; isRunning: boolean; disabled: boolean; children: ReactElement;
}) {
  const originals = useMemo(() => new Map(messages.map(message => [message.id, message])), [messages]);
  const runtime = useExternalStoreRuntime<AiMessage>({
    messages, convertMessage: directorAssistantMessage, isRunning, isDisabled: disabled,
    isSendDisabled: true, onNew: rejectRuntimeSend,
    unstable_enableToolInvocations: false, unstable_persistsHistory: true,
  });
  return <AssistantRuntimeProvider runtime={runtime}><OriginalMessages.Provider value={originals}>
    <ThreadPrimitive.Root asChild>{children}</ThreadPrimitive.Root>
  </OriginalMessages.Provider></AssistantRuntimeProvider>;
}

/** Director's existing transcript ref and scroll-restoration effects remain
 * the only scroll owner, including located history windows and pagination. */
export const AiAssistantViewport = forwardRef<HTMLDivElement, ComponentPropsWithoutRef<"div">>(function AiAssistantViewport(props, ref) {
  return <ThreadPrimitive.Viewport {...props} ref={ref} autoScroll={false} turnAnchor="bottom"
    scrollToBottomOnRunStart={false} scrollToBottomOnInitialize={false} scrollToBottomOnThreadSwitch={false} />;
});

export function AiAssistantMessages({ children, onRendered }: { children(message: AiMessage): ReactElement; onRendered?(): void }) {
  const originals = useContext(OriginalMessages);
  const projected = useAuiState(state => state.thread.messages);
  // useExternalStoreRuntime publishes a host update in its layout effect. The
  // host must restore history geometry only after the matching rows commit,
  // not a layout pass before assistant-ui has accepted the new snapshot.
  useLayoutEffect(() => {
    const known = projected.filter(message => originals.has(message.id));
    const expected = [...originals.keys()];
    if (known.length === expected.length && known.every((message, index) => message.id === expected[index])) onRendered?.();
  }, [projected, originals, onRendered]);
  return <ThreadPrimitive.Messages>{({ message }) => {
    const original = originals.get(message.id);
    // A running external runtime may synthesize an assistant placeholder while
    // the server has not yet emitted a real row. Never show fake task/message UI.
    return original ? <MessagePrimitive.Root asChild>{children(original)}</MessagePrimitive.Root> : null;
  }}</ThreadPrimitive.Messages>;
}

/** Real assistant-ui Input, slotted onto the original controlled textarea.
 * Native Ctrl/Cmd+Enter, @, IME, paste/drop and form submit stay host-owned.
 * asChild also avoids introducing a second textarea autosize implementation. */
export function renderAiAssistantInput(input: ReactElement): ReactNode {
  return <ComposerPrimitive.Input asChild submitMode="none" addAttachmentOnPaste={false} cancelOnEscape={false}
    autoFocus={false} unstable_focusOnRunStart={false} unstable_focusOnScrollToBottom={false} unstable_focusOnThreadSwitched={false}>
    {input}
  </ComposerPrimitive.Input>;
}
