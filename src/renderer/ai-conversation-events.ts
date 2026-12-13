import type { AiConversation, AiConversationDetail, AiEvent, AiGenerationSubmission, AiMessage } from "../shared/ai-contracts";
import { mergeExecutions } from "./AiExecutionDetails";

export function aiEventConversation(event: AiEvent): string | null {
  return event.type === "message" ? event.message.conversationId : "conversationId" in event ? event.conversationId : null;
}

/** Old batches can finish or be inspected later. Their newer observation time
 * must never replace the currently selected batch or re-enable the wrong action. */
export function mergeAiGenerationSubmission(current: AiGenerationSubmission | null | undefined, incoming: AiGenerationSubmission | null | undefined,
  preferCurrentOnEqual = true): AiGenerationSubmission | null | undefined {
  if (!current) return incoming;
  if (!incoming || current.conversationId !== incoming.conversationId) return current;
  if (current.planId === incoming.planId && current.planRevision !== incoming.planRevision) return current.planRevision > incoming.planRevision ? current : incoming;
  return current.updatedAt > incoming.updatedAt || preferCurrentOnEqual && current.updatedAt === incoming.updatedAt ? current : incoming;
}

/** Only lives for one local read. Adjacent append-only deltas are compacted,
 * retaining their original offset so a snapshot can bisect the combined run.
 * Overflow requires a fresh local read, never dropping events silently. */
export class AiPendingConversationEvents {
  private events: AiEvent[] = [];
  private characters = 0;
  overflow = false;
  constructor(private readonly maxEvents = 2048, private readonly maxCharacters = 2_000_000) {}
  add(event: AiEvent): void {
    if (this.overflow || aiEventConversation(event) === null || event.type === "creative-context") return;
    const previous = this.events.at(-1);
    if (event.type === "delta" && previous?.type === "delta" && event.messageId === previous.messageId
      && event.offset !== undefined && previous.offset !== undefined && event.offset === previous.offset + previous.text.length) {
      this.events[this.events.length - 1] = { ...previous, text: previous.text + event.text, sequence: event.sequence };
      this.characters += event.text.length;
    } else { this.events.push(event); this.characters += JSON.stringify(event).length; }
    if (this.events.length > this.maxEvents || this.characters > this.maxCharacters) { this.overflow = true; this.events = []; }
  }
  after(sequence = -1): AiEvent[] { return this.events.filter(event => event.sequence === undefined || event.sequence > sequence); }
}

export function mergeAiMessages(current: AiMessage[], incoming: AiMessage[]): AiMessage[] {
  const messages = new Map(current.map(message => [message.id, message]));
  for (const message of incoming) {
    const previous = messages.get(message.id);
    if (!previous || message.generationDelivery && (message.generationDelivery.revision > (previous.generationDelivery?.revision ?? 0)) || previous.status === "streaming" && (message.status !== "streaming" || !previous.text.startsWith(message.text))) messages.set(message.id, message.harness ? message : previous?.harness ? { ...message, harness: previous.harness } : message);
    else if (message.planDelivery && message.planDelivery.revision > (previous.planDelivery?.revision ?? 0)) messages.set(message.id, { ...previous, planDelivery: message.planDelivery });
    else if (message.quickGeneration && (message.quickGeneration.revision ?? 0) > (previous.quickGeneration?.revision ?? 0)) messages.set(message.id, { ...previous, quickGeneration: message.quickGeneration });
  }
  return [...messages.values()];
}

export function applyAiConversationEvent(detail: AiConversationDetail, event: AiEvent): AiConversationDetail {
  if (aiEventConversation(event) !== detail.conversation.id || event.sequence !== undefined && event.sequence <= (detail.eventSequence ?? -1)) return detail;
  let next = detail;
  if (event.type === "message") {
    next = { ...detail, messages: mergeAiMessages(detail.messages, [event.message]) };
    if (event.message.role === "assistant" && !event.message.generationDelivery) next.activity = { error: detail.activity?.error ?? "", stage: event.message.status === "streaming" ? "正在回复" : event.message.status === "completed" ? "回复完成" : event.message.status === "interrupted" ? "已停止" : "回复失败" };
  } else if (event.type === "delta") {
    next = { ...detail, messages: detail.messages.map(message => {
      if (message.id !== event.messageId || message.status !== "streaming") return message;
      const offset = event.offset ?? message.text.length;
      if (offset > message.text.length || offset < 0) return message;
      const overlap = Math.min(message.text.length - offset, event.text.length);
      if (message.text.slice(offset, offset + overlap) !== event.text.slice(0, overlap)) return message;
      return { ...message, text: message.text + event.text.slice(overlap) };
    }) };
  } else if (event.type === "generation-plan") {
    if (!detail.generationPlan || detail.generationPlan.revision < event.plan.revision) next = { ...detail, generationPlan: event.plan };
  } else if (event.type === "generation-submission") next = { ...detail, generationSubmission: mergeAiGenerationSubmission(detail.generationSubmission, event.submission, false) };
  else if (event.type === "execution") next = { ...detail, executions: mergeExecutions(detail.executions, [event.execution]),
    ...(event.execution.revision === 1 && event.execution.status === "running" ? { activity: { stage: "", error: "" } } : {}) };
  else if (event.type === "stage") next = { ...detail, activity: { error: detail.activity?.error ?? "", stage: event.label } };
  else if (event.type === "error") next = { ...detail, activity: { stage: detail.activity?.stage ?? "", error: event.message } };
  else if (event.type === "thinking-delta") {
    next = { ...detail, messages: detail.messages.map(message => {
      if (message.id !== event.messageId) return message;
      const harness = message.harness ?? { engine: "harness" as const };
      return { ...message, harness: { ...harness, thinking: (harness.thinking ?? "") + event.text } };
    }) };
  } else if (event.type === "tool-trace") {
    next = { ...detail, messages: detail.messages.map(message => {
      if (message.id !== event.messageId) return message;
      const harness = message.harness ?? { engine: "harness" as const };
      const existing = harness.toolCalls ?? [];
      const idx = existing.findIndex(item => item.id === event.trace.id);
      const toolCalls = idx >= 0 ? existing.map((item, i) => i === idx ? event.trace : item) : [...existing, event.trace];
      return { ...message, harness: { ...harness, toolCalls } };
    }) };
  } else if (event.type === "harness-state") {
    next = { ...detail, harnessState: event.state };
  }
  return event.sequence === undefined ? next : { ...next, eventSequence: event.sequence };
}

/** A read owns fields that did not change locally while it was pending. Newer
 * messages/revisions and expanded history remain monotonic. This is UI merge,
 * not a permission grant: backend operations always recheck actual authority. */
export function mergeAiConversationRead(current: AiConversationDetail | null, received: AiConversationDetail, baseline: AiConversationDetail | null): AiConversationDetail {
  if (!current || current.conversation.id !== received.conversation.id) return received;
  const conversation = { ...received.conversation };
  if (baseline?.conversation.id === current.conversation.id) {
    for (const key of Object.keys(current.conversation) as Array<keyof AiConversation>) {
      if (!Object.is(current.conversation[key], baseline.conversation[key])) Object.assign(conversation, { [key]: current.conversation[key] });
    }
  }
  conversation.updatedAt = current.conversation.updatedAt > received.conversation.updatedAt ? current.conversation.updatedAt : received.conversation.updatedAt;
  const newerEvents = (current.eventSequence ?? -1) > (received.eventSequence ?? -1);
  const previous = current.generationSubmission, incoming = received.generationSubmission;
  return { ...received, conversation,
    messages: mergeAiMessages(current.messages, received.messages),
    executions: mergeExecutions(current.executions, received.executions), olderCursor: current.olderCursor,
    generationPlan: current.generationPlan && (!received.generationPlan || current.generationPlan.revision >= received.generationPlan.revision) ? current.generationPlan : received.generationPlan,
    generationSubmission: mergeAiGenerationSubmission(previous, incoming, newerEvents),
    eventSequence: Math.max(current.eventSequence ?? -1, received.eventSequence ?? -1), activity: newerEvents ? current.activity : received.activity,
    harnessState: newerEvents && current.harnessState ? current.harnessState : (received.harnessState ?? current.harnessState),
  };
}
