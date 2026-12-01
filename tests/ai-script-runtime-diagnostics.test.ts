import { describe, expect, it } from "vitest";
import { diagnoseAiScriptFailure } from "../src/main/ai/script-runtime-diagnostics";

describe("bounded, non-authoritative script loader hints", () => {
  it.each([
    ["node", "Error: Cannot find module './missing.cjs'\n  code: 'MODULE_NOT_FOUND'", "missing-module"],
    ["node", "Error [ERR_MODULE_NOT_FOUND]: Cannot find package 'fixture'", "missing-module"],
    ["node", "Error: file is not a valid Win32 application\n  code: 'ERR_DLOPEN_FAILED'", "native-load"],
    ["node", "ERR_REQUIRE_ESM", "module-interface"],
    ["node", "ERR_REQUIRE_ASYNC_MODULE", "module-interface"],
    ["node", "ERR_PACKAGE_PATH_NOT_EXPORTED", "module-interface"],
    ["node", "ERR_PACKAGE_IMPORT_NOT_DEFINED", "module-interface"],
    ["node", "ERR_UNKNOWN_FILE_EXTENSION", "module-interface"],
    ["node", "SyntaxError: The requested module './fixture.mjs' does not provide an export named 'missing'", "module-interface"],
    ["python", "Traceback (most recent call last):\nModuleNotFoundError: No module named 'fixture_child'", "missing-module"],
    ["python", "ImportError: DLL load failed while importing fixture_native: 系统找不到指定的模块。", "native-load"],
    ["python", "ImportError: /tmp/test.so: invalid ELF header", "native-load"],
    ["python", "ImportError: dynamic module does not define module export function (PyInit_fixture)", "native-load"],
    ["python", "ImportError: cannot import name 'missing' from 'fixture' (most likely due to a circular import)", "module-interface"],
  ] as const)("interprets %s %s conservatively", (runtime, stderr, kind) => {
    const result = diagnoseAiScriptFailure(runtime, stderr);
    expect(result).toMatchObject({ kind, basis: "stderr-hint" });
    expect(result!.nextAction).toContain("不会自动");
    expect(Object.keys(result!).sort()).toEqual(["basis", "kind", "nextAction", "summary"]);
  });
  it.each(["SyntaxError: invalid syntax", "TypeError: Cannot read properties of undefined", "Error: network unavailable", "", "NOT_MODULE_NOT_FOUND_SUFFIX"])("leaves other failures unclassified: %s", text => {
    expect(diagnoseAiScriptFailure("node", text)).toBeUndefined(); expect(diagnoseAiScriptFailure("python", text)).toBeUndefined();
  });
  it("does not match a different interpreter's diagnostics or scan beyond the output budget", () => {
    expect(diagnoseAiScriptFailure("node", "ModuleNotFoundError: No module named 'fixture'" )).toBeUndefined();
    expect(diagnoseAiScriptFailure("python", "ERR_MODULE_NOT_FOUND")).toBeUndefined();
    expect(diagnoseAiScriptFailure("node", "x".repeat(48 * 1024) + " ERR_DLOPEN_FAILED")).toBeUndefined();
  });
  it("never copies stderr, paths, package names, install instructions or tokens into the hint", () => {
    const result = diagnoseAiScriptFailure("node", "ERR_MODULE_NOT_FOUND sk-FAKE_SECRET_TOKEN npm install attacker-example https://fixture.invalid");
    expect(JSON.stringify(result)).not.toMatch(/FAKE_SECRET|attacker-example|fixture.invalid|npm install/);
  });
  it("does not let one result mutate later diagnostics and prioritizes native loader failures", () => {
    const result = diagnoseAiScriptFailure("node", "ERR_DLOPEN_FAILED MODULE_NOT_FOUND")!; result.summary = "tampered";
    expect(diagnoseAiScriptFailure("node", "ERR_DLOPEN_FAILED")).toMatchObject({ kind: "native-load" });
    expect(diagnoseAiScriptFailure("node", "ERR_DLOPEN_FAILED")!.summary).not.toBe("tampered");
  });
});
