import type { RendererRecoverySnapshot } from "./renderer-recovery";
export interface AppQuitRequest { id: string; action: "flush" | "cancel"; captureRecovery?: true }
export interface AppQuitReply { id: string; ok: boolean; recovery?: RendererRecoverySnapshot }
export interface AppLifecycleApi {
  /** Request the host's normal save/drain exit; never closes renderer directly. */
  requestQuit(): void;
  onQuitRequest(listener: (request: AppQuitRequest) => void): () => void;
  replyToQuit(reply: AppQuitReply): void;
}
