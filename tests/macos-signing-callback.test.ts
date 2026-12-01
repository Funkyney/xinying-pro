import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { createRequire } from "node:module";
import { expect, it, vi } from "vitest";

it("the pinned signer preserves the single ignore callback and never codesigns opaque archives (stubbed OS command)", async () => {
  const require = createRequire(import.meta.url);
  const { isMachOFile } = require("../scripts/macos/sign-native-only.cjs");
  const util = require(path.join(path.dirname(require.resolve("@electron/osx-sign")), "util.js"));
  const { signAsync } = require("@electron/osx-sign");
  const temporary = fs.mkdtempSync(path.join(fs.realpathSync(os.tmpdir()), "xinying-sign-callback-"));
  const app = path.join(temporary, "Fixture.app"), resources = path.join(app, "Contents/Resources");
  fs.mkdirSync(resources, { recursive: true });
  const native = path.join(resources, "fixture.node"), archive = path.join(resources, "original.tar.gz");
  fs.writeFileSync(native, Buffer.concat([Buffer.from("cffaedfe", "hex"), Buffer.alloc(64)]));
  fs.writeFileSync(archive, Buffer.concat([Buffer.from("1f8b0800", "hex"), Buffer.alloc(64)]));
  const commands: Array<{ command: string; args: string[] }> = [];
  const spy = vi.spyOn(util, "execFileAsync").mockImplementation(async (command: unknown, args: unknown) => {
    commands.push({ command: String(command), args: args as string[] }); return "";
  });
  try {
    await signAsync({ app, platform: "darwin", identity: "-", identityValidation: false,
      preAutoEntitlements: false, preEmbedProvisioningProfile: false,
      optionsForFile: () => ({ hardenedRuntime: false, entitlements: "fixture-only.plist" }),
      ignore: (file: string) => fs.statSync(file).isFile() && !isMachOFile(file),
    });
    const signed = commands.filter(command => command.command === "codesign" && command.args.includes("--sign"))
      .map(command => command.args.at(-1));
    expect(signed).toContain(native); expect(signed).toContain(app); expect(signed).not.toContain(archive);
    expect(commands.some(command => command.args.includes("--verify"))).toBe(true);
    expect(fs.readFileSync(archive).subarray(0, 4).toString("hex")).toBe("1f8b0800");
  } finally {
    spy.mockRestore();
    expect(path.dirname(temporary)).toBe(fs.realpathSync(os.tmpdir()));
    expect(path.basename(temporary).startsWith("xinying-sign-callback-")).toBe(true);
    fs.rmSync(temporary, { recursive: true, force: true });
  }
});
