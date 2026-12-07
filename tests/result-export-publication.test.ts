import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

const state = vi.hoisted(() => ({ afterMetadata: () => {} }));
vi.mock("node:child_process", () => ({ execFile: (_binary: string, _args: string[], _options: object, callback: (error: Error | null, value: object) => void) => {
  state.afterMetadata(); callback(null, { stdout: "1 image files updated", stderr: "" });
} }));
import { exportMarkedClip } from "../src/core/export-clip-markers";

describe("marker export source guard at final publication", () => {
  let directory: string, source: string, destination: string;
  beforeEach(() => {
    directory = fs.mkdtempSync(path.join(os.tmpdir(), "xinying-marker-publication-"));
    source = path.join(directory, "original.mp4"); destination = path.join(directory, "previous.mp4");
    fs.writeFileSync(source, "original bytes"); fs.writeFileSync(destination, "previous user export"); state.afterMetadata = () => {};
  });
  afterEach(() => { if (path.dirname(directory) === os.tmpdir() && path.basename(directory).startsWith("xinying-marker-publication-")) fs.rmSync(directory, { recursive: true, force: true }); });
  it("does not replace a previous file when source identity changes while the metadata tool runs", async () => {
    let current = true; state.afterMetadata = () => { current = false; };
    await expect(exportMarkedClip(source, destination, [1000], () => { if (!current) throw Error("source changed"); })).rejects.toThrow("source changed");
    expect(fs.readFileSync(destination, "utf8")).toBe("previous user export"); expect(fs.readFileSync(source, "utf8")).toBe("original bytes");
    expect(fs.readdirSync(directory).sort()).toEqual(["original.mp4", "previous.mp4"]);
  });
  it("checks before doing any staging and again after metadata preparation", async () => {
    const check = vi.fn(); await exportMarkedClip(source, destination, [1000], check); expect(check).toHaveBeenCalledTimes(2);
    expect(fs.readFileSync(destination, "utf8")).toBe("original bytes"); expect(fs.readFileSync(source, "utf8")).toBe("original bytes");
  });
});
