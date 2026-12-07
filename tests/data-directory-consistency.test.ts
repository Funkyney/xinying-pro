import fs from "node:fs";
import os from "node:os";
import path from "node:path";
import { parse } from "@babel/parser";
import { afterEach, describe, expect, it, vi } from "vitest";
import { resolveDataDir } from "../src/core/paths";

afterEach(() => { vi.unstubAllEnvs(); vi.restoreAllMocks(); });

describe("main, CLI and local MCP data directory consistency", () => {
  it("makes the MCP endpoint reader call the same no-side-effect resolver as main and CLI", () => {
    const source = fs.readFileSync(path.resolve("src/mcp/server.mts"), "utf8");
    const statements = parse(source, { sourceType: "module", plugins: ["typescript"] }).program.body;
    const imported = statements.find(node => node.type === "ImportDeclaration" && node.source.value === "../core/paths.js");
    expect(imported?.type).toBe("ImportDeclaration");
    if (imported?.type !== "ImportDeclaration") throw Error("Shared resolver import missing");
    expect(imported.specifiers.some(item => item.type === "ImportSpecifier" && item.imported.type === "Identifier"
      && item.imported.name === "resolveDataDir" && item.local.name === "resolveDataDir")).toBe(true);
    const declaration = statements.find(node => node.type === "FunctionDeclaration" && node.id?.name === "dataDir");
    expect(declaration?.type).toBe("FunctionDeclaration");
    if (declaration?.type !== "FunctionDeclaration") throw Error("MCP endpoint resolver missing");
    expect(declaration.body.body).toHaveLength(1);
    const statement = declaration.body.body[0]; expect(statement.type).toBe("ReturnStatement");
    if (statement.type !== "ReturnStatement" || statement.argument?.type !== "CallExpression") throw Error("Shared resolver is not used directly");
    expect(statement.argument.callee).toMatchObject({ type: "Identifier", name: "resolveDataDir" });
    expect(statement.argument.arguments).toEqual([]);
  });
  it("does not trim a data override in only the MCP process and attach to a different profile", () => {
    vi.stubEnv("XINYING_DATA_DIR", " relative profile ");
    expect(resolveDataDir()).toBe(path.resolve(" relative profile "));
    expect(resolveDataDir()).not.toBe(path.resolve("relative profile"));
  });
  it("keeps explicit, inherited and default path precedence unchanged", () => {
    vi.stubEnv("XINYING_DATA_DIR", "inherited-fixture");
    vi.stubEnv("APPDATA", path.resolve("fixture-app-data"));
    expect(resolveDataDir("explicit-fixture")).toBe(path.resolve("explicit-fixture"));
    expect(resolveDataDir()).toBe(path.resolve("inherited-fixture"));
    vi.stubEnv("XINYING_DATA_DIR", undefined);
    expect(resolveDataDir()).toBe(path.join(path.resolve("fixture-app-data"), "xinying-director"));
  });
  it("retains the existing non-Windows legacy location instead of silently moving old data", () => {
    const fakeHome = path.resolve("inert-fake-home");
    vi.stubEnv("XINYING_DATA_DIR", undefined); vi.stubEnv("APPDATA", undefined);
    vi.spyOn(os, "homedir").mockReturnValue(fakeHome);
    const mkdir = vi.spyOn(fs, "mkdirSync"), read = vi.spyOn(fs, "readFileSync");
    expect(resolveDataDir()).toBe(path.join(fakeHome, "AppData/Roaming/xinying-director"));
    expect(mkdir).not.toHaveBeenCalled(); expect(read).not.toHaveBeenCalled();
  });
});
