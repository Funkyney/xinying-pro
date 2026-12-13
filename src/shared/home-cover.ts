export type HomeCoverTheme = "light" | "dark";
export type HomeCoverTarget = HomeCoverTheme | "both";
export type HomeCoverMode = "builtin-static" | "builtin-motion" | "custom";
export interface HomeCoverPosition { x: number; y: number }
export interface HomeCoverAsset {
  id: string; name: string; kind: "image" | "video";
  mimeType: "image/jpeg" | "image/png" | "image/webp" | "video/mp4" | "video/webm";
  bytes: number; width: number; height: number; durationSeconds?: number;
  url: string; posterUrl: string;
}
export interface HomeCoverChoice {
  mode: HomeCoverMode; dynamic: boolean; position: HomeCoverPosition; asset: HomeCoverAsset | null;
}
export interface HomeCoverState {
  schemaVersion: 1; revision: number; light: HomeCoverChoice; dark: HomeCoverChoice; warning?: string;
}
export interface HomeCoverUpdate {
  theme: HomeCoverTarget; expectedRevision: number; mode?: HomeCoverMode; dynamic?: boolean; position?: HomeCoverPosition;
}
export interface HomeCoverReset { theme: HomeCoverTarget; expectedRevision: number }
export interface HomeCoverApi {
  get(): Promise<HomeCoverState>;
  import(input: { theme: HomeCoverTarget }): Promise<HomeCoverState | null>;
  update(input: HomeCoverUpdate): Promise<HomeCoverState>;
  reset(input: HomeCoverReset): Promise<HomeCoverState>;
  onChanged?(listener: (state: HomeCoverState) => void): () => void;
  onVisibility?(listener: (visible: boolean) => void): () => void;
}
export const HOME_COVER_IPC = {
  get: "home-cover:get", import: "home-cover:import", update: "home-cover:update", reset: "home-cover:reset", changed: "home-cover:changed", visibility: "home-cover:visibility",
} as const;
export const HOME_COVER_SCHEME = "xinying-home-cover";
export const HOME_COVER_LIMITS = { imageBytes: 64 * 1024 * 1024, videoBytes: 256 * 1024 * 1024, pixels: 40_000_000, videoSeconds: 120 } as const;
export function defaultHomeCoverState(): HomeCoverState {
  const choice = (): HomeCoverChoice => ({ mode: "builtin-motion", dynamic: true, position: { x: 50, y: 50 }, asset: null });
  return { schemaVersion: 1, revision: 0, light: choice(), dark: choice() };
}
