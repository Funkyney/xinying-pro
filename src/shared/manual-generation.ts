import type { ManualGenerationRequest } from "./contracts";

export const MANUAL_REQUEST_UUID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/;
export function validManualRequest(value: unknown): value is ManualGenerationRequest {
  if (!value || typeof value !== "object" || Array.isArray(value)) return false;
  const input = value as Record<string, unknown>;
  return Object.keys(input).length === 2 && typeof input.requestId === "string" && MANUAL_REQUEST_UUID.test(input.requestId)
    && typeof input.snapshotDigest === "string" && /^[a-f0-9]{64}$/.test(input.snapshotDigest);
}
export const validGenerationCount = (count: unknown): count is number => Number.isInteger(count) && Number(count) >= 1 && Number(count) <= 20;
