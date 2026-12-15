import fs from "node:fs";
import { createRequire } from "node:module";
import { parse } from "@babel/parser";
import { describe, expect, it } from "vitest";

const require = createRequire(import.meta.url);
const { load } = require("js-yaml") as { load(source: string): any };
const source = fs.readFileSync("scripts/verify-current-mcp-library.mjs", "utf8");
const ast = parse(source, { sourceType: "module" });
type Node = Record<string, any>;
const entries: Array<{ node: Node; parent?: Node }> = [];
function visit(value: unknown, parent?: Node): void {
  if (!value || typeof value !== "object") return;
  if (Array.isArray(value)) { for (const child of value) visit(child, parent); return; }
  const node = value as Node;
  if (typeof node.type === "string") entries.push({ node, parent });
  for (const child of Object.values(node)) if (child && typeof child === "object") visit(child, node);
}
visit(ast);
const all = (type: string) => entries.filter(entry => entry.node.type === type).map(entry => entry.node);
const key = (node: Node) => node?.type === "Identifier" ? node.name : node?.type === "StringLiteral" ? node.value : undefined;
const member = (node: Node, object: string, property: string) => node?.type === "MemberExpression"
  && node.object?.type === "Identifier" && node.object.name === object && key(node.property) === property;
const property = (node: Node, name: string) => node.properties?.find((item: Node) => item.type === "ObjectProperty" && key(item.key) === name)?.value;
const declarations = (name: string) => all("VariableDeclarator").filter(node => node.id.type === "Identifier" && node.id.name === name);

describe("current material-library release verifier isolation and Linux execution", () => {
  it("uses an explicit minimal Electron environment and carries xvfb display authorization into the child", () => {
    const env = declarations("env"); expect(env).toHaveLength(1); expect(env[0].init.type).toBe("ObjectExpression");
    expect(env[0].init.properties.every((node: Node) => node.type === "ObjectProperty")).toBe(true);
    expect(Object.fromEntries(env[0].init.properties.map((node: Node) => [key(node.key), node.value.value])))
      .toEqual({ PATH: "", XINYING_DISABLE_AUTO_UPDATE: "1" });
    const loops = all("ForOfStatement").filter(node => node.right.type === "ArrayExpression"
      && node.right.elements.some((item: Node) => item?.value === "DISPLAY"));
    expect(loops).toHaveLength(1);
    expect(loops[0].right.elements.map((node: Node) => node.value).sort())
      .toEqual(["SystemRoot", "WINDIR", "TEMP", "TMP", "DISPLAY", "XAUTHORITY"].sort());
    const assignment = entries.map(entry => entry.node).find(node => node.type === "AssignmentExpression"
      && member(node.left, "env", "name") && node.left.computed);
    expect(assignment).toBeDefined();
    expect(assignment!.right.type).toBe("MemberExpression"); expect(assignment!.right.computed).toBe(true);
    expect(member(assignment!.right.object, "process", "env")).toBe(true); expect(key(assignment!.right.property)).toBe("name");
    // Every process.env use must be a narrow single-field read, never a spread,
    // Object.assign, serialization, or forwarding the whole parent environment.
    for (const { node, parent } of entries.filter(entry => member(entry.node, "process", "env"))) {
      expect(parent?.type).toBe("MemberExpression"); expect(parent?.object).toBe(node);
      expect(parent?.computed ? key(parent.property) === "name" : key(parent?.property) === "XINYING_SMOKE_EXECUTABLE").toBe(true);
    }
  });

  it("launches only the owned temporary fixture, with no installed-profile discovery or production main", () => {
    const launch = all("CallExpression").filter(node => member(node.callee, "electron", "launch")); expect(launch).toHaveLength(1);
    const options = launch[0].arguments[0]; expect(options.type).toBe("ObjectExpression");
    expect(key(property(options, "env"))).toBe("env"); expect(key(property(options, "cwd"))).toBe("temporary");
    const args = property(options, "args"); expect(args.type).toBe("ArrayExpression");
    expect(args.elements.at(-1)).toMatchObject({ type: "Identifier", name: "temporary" });
    expect(args.elements[0]).toMatchObject({ type: "CallExpression", arguments: [{ type: "Identifier", name: "repo" }, { type: "StringLiteral", value: "scripts/fixtures/official-mcp-ui.cjs" }] });
    expect(all("CallExpression").some(node => member(node.callee, "fs", "mkdtempSync"))).toBe(true);
    expect(all("CallExpression").some(node => member(node.callee, "os", "homedir"))).toBe(false);
    expect(all("StringLiteral").map(node => node.value).filter(value => /(?:AppData[\\/](?:Local|Roaming)|\.codex[\\/]|^USERPROFILE$|^LOCALAPPDATA$|^APPDATA$|^CODEX_HOME$|dist-electron\/main\/main\.js$)/i.test(value))).toEqual([]);
  });

  it("uses both fixed read-only official declarations rather than invented model/material schemas", () => {
    const names = all("CallExpression").filter(node => node.callee.type === "Identifier" && node.callee.name === "fixture")
      .map(node => node.arguments[0]?.value).sort();
    expect(names).toEqual(["official-material-list-20261216.json", "official-session-material-membership-20261216.json"].sort());
    for (const name of names) expect(fs.existsSync(`tests/fixtures/${name}`)).toBe(true);
  });

  it("waits for real channel snapshots with a synchronous boolean predicate, never an async DOM wait callback", () => {
    const waits = all("CallExpression").filter(node => node.callee.type === "MemberExpression" && key(node.callee.property) === "waitForFunction");
    expect(waits.every(node => node.arguments[0]?.async !== true)).toBe(true);
    const snapshots = all("CallExpression").filter(node => node.callee.type === "Identifier" && node.callee.name === "waitForSnapshot");
    expect(snapshots.length).toBeGreaterThan(0);
    expect(snapshots.some(node => node.arguments[1]?.async === false && node.arguments[1]?.body?.type === "UnaryExpression"
      && node.arguments[1].body.operator === "!" && key(node.arguments[1].body.argument?.property) === "busy")).toBe(true);
    expect(all("ImportDeclaration").some(node => node.source.value === "./lib/wait-for-snapshot.mjs")).toBe(true);
  });

  it("runs this actual verifier under Linux xvfb only after build and browser dependencies, and gates publication on verification", () => {
    const workflow = load(fs.readFileSync(".github/workflows/release.yml", "utf8")), verify = workflow.jobs.verify;
    expect(verify["runs-on"]).toMatch(/^ubuntu-/);
    const steps = verify.steps as Array<{ run?: string }>;
    const current = steps.findIndex(step => /^xvfb-run\s+-a\s+node\s+scripts\/verify-current-mcp-library\.mjs\s*$/.test(step.run ?? ""));
    expect(current).toBeGreaterThan(-1);
    const build = steps.findIndex(step => step.run === "npm run build");
    expect(build).toBeGreaterThan(-1); expect(build).toBeLessThan(current);
    expect(steps.findIndex(step => /playwright-core install --with-deps chromium/.test(step.run ?? ""))).toBeGreaterThan(-1);
    expect(steps.findIndex(step => /playwright-core install --with-deps chromium/.test(step.run ?? ""))).toBeLessThan(current);
    expect(workflow.jobs.release.needs).toContain("verify"); expect(workflow.jobs.release.if).toContain("needs.verify.result == 'success'");
  });
});
