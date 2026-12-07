import { describe, expect, it } from "vitest";
// @ts-expect-error Local lifecycle helper is ESM JavaScript, not renderer code.
import { assertPreviewSwitchIdle } from "../scripts/lib/preview-switch-readiness.mjs";

const idle = () => ({ busy: false, aiRunning: true, aiOperationInProgress: false });

describe("authorized local preview switch readiness", () => {
  it("accepts a resident idle engine, not only an exited engine", () => {
    expect(() => assertPreviewSwitchIdle(idle())).not.toThrow();
    expect(() => assertPreviewSwitchIdle({ ...idle(), aiRunning: false })).not.toThrow();
  });
  it.each([true, undefined, null, 0, "false"])("does not interpret official busy=%s as idle", busy => {
    expect(() => assertPreviewSwitchIdle({ ...idle(), busy })).toThrow();
  });
  it.each([true, null, 0, "false"])("does not interpret AI activity=%s as idle", aiOperationInProgress => {
    expect(() => assertPreviewSwitchIdle({ ...idle(), aiOperationInProgress })).toThrow();
  });
  it("does not infer no active work from the engine being absent", () => {
    expect(() => assertPreviewSwitchIdle({ ...idle(), aiRunning: false, aiOperationInProgress: true })).toThrow();
  });
  it("requires a manual normal exit when a legacy resident engine has no activity signal", () => {
    expect(() => assertPreviewSwitchIdle({ busy: false, aiRunning: true })).toThrow(/旧体验版/);
    expect(() => assertPreviewSwitchIdle({ busy: false, aiRunning: false })).not.toThrow();
  });
  it("fails closed for malformed or absent status instead of requesting quit", () => {
    for (const value of [null, undefined, {}, [], { ...idle(), aiRunning: undefined }]) {
      expect(() => assertPreviewSwitchIdle(value)).toThrow();
    }
  });
});
