import { describe, expect, it } from "vitest";
import { inspectSkillResources } from "../src/main/ai/skill-resources";

function inspect(contents: Record<string, string>, extra: Array<{ relative: string; size: number }> = []) {
  const reads: string[] = [];
  const files = [...Object.entries(contents).map(([relative, text]) => ({ relative, size: Buffer.byteLength(text) })), ...extra];
  const directories = new Set<string>();
  for (const file of files) {
    const parts = file.relative.split("/"); parts.pop();
    while (parts.length) { directories.add(parts.join("/")); parts.pop(); }
  }
  const result = inspectSkillResources({ files, directories: [...directories] }, new Set(["director", "camera"]), file => {
    reads.push(file);
    if (!(file in contents)) throw Error("Must not read unlisted or oversized files");
    return contents[file];
  });
  return { ...result, reads };
}

describe("read-only Skill resources and declared tools", () => {
  it("resolves normal links, images and child-relative links from the complete package inventory", () => {
    const result = inspect({ "SKILL.md": "[Guide](references/guide.md) ![Image](assets/cover.png)", "references/guide.md": "[Back](../SKILL.md)", "assets/cover.png": "binary" });
    expect(result.resources).toMatchObject({ checkedDocuments: 2, skippedDocuments: 0, checkedLinks: 3, issueCount: 0, issues: [], toolCount: 0 });
    expect(result.reads).not.toContain("assets/cover.png");
  });
  it("reports missing links separately from paths outside the package without probing the filesystem", () => {
    const result = inspect({ "SKILL.md": "[Missing](assets/no.png) [Outside](../private.txt) [Drive](<C:/private.txt>) [Local](file:///private.txt)" });
    expect(result.resources.issues.map(item => item.kind)).toEqual(["missing", "outside", "outside", "outside"]);
    expect(result.reads).toEqual(["SKILL.md"]);
    expect(result.missingReferences).toEqual([]);
  });
  it("does not treat external URLs, anchors or queries of the current document as local dependencies", () => {
    const result = inspect({ "SKILL.md": "[Web](https://example.invalid/private) [Mail](mailto:test@example.invalid) [Web2](//example.invalid/a) [Here](#title) [Query](?v=1) [Empty]()" });
    expect(result.resources).toMatchObject({ checkedLinks: 0, issueCount: 0 });
  });
  it("supports angle paths, balanced and escaped parentheses, percent encoding, entities and optional titles", () => {
    const result = inspect({ "SKILL.md": '[A](<assets/a b.png> "title") [B](assets/a(b).png) [C](assets/a\\(b\\).png) [D](assets/a%20b.png#frame) [E](assets/a&amp;b.png) [F](assets/a&#32;b.png) [G](assets/a%23b.png)', "assets/a b.png": "a", "assets/a(b).png": "b", "assets/a&b.png": "c", "assets/a#b.png": "d" });
    expect(result.resources).toMatchObject({ checkedLinks: 4, issueCount: 0 });
  });
  it("supports full, collapsed and shortcut reference-style links without checking unused definitions", () => {
    const result = inspect({ "SKILL.md": "[first][guide]\n![guide][]\n[guide]\n[unused]: absent.md\n[GUIDE]: <references/guide.md> 'title'\n", "references/guide.md": "Contents" });
    expect(result.resources).toMatchObject({ checkedLinks: 1, issueCount: 0 });
  });
  it("does not flag examples in fenced code, inline code, front matter, comments or indented code", () => {
    const result = inspect({ "SKILL.md": "---\ndescription: '[example](not-a-file.md)'\n---\n```md\n[code](missing.md)\n```\n~~~\n[other](missing.md)\n~~~\n`[inline](missing.md)`\n<!-- [comment](missing.md) -->\n    [indented](missing.md)\n[real](real.md)", "real.md": "Available" });
    expect(result.resources).toMatchObject({ checkedLinks: 1, issueCount: 0 });
  });
  it("rejects invalid encodings and encoded traversal, while resolving a parent still inside the package", () => {
    const result = inspect({ "SKILL.md": "[Bad](a%ZZ.md) [Escaped](%2e%2e/private.md)", "skills/camera/SKILL.md": "[Root](../../SKILL.md)" });
    expect(result.resources.issues.map(item => item.kind)).toEqual(["invalid", "outside"]);
    expect(result.resources.checkedLinks).toBe(3);
  });
  it("deduplicates repeated targets per document, bounds displayed issues, but retains full counts", () => {
    const links = Array.from({ length: 110 }, (_, index) => `[missing](assets/${index}.png)`).join("\n");
    const result = inspect({ "SKILL.md": links + "\n[again](assets/0.png)" });
    expect(result.resources).toMatchObject({ checkedLinks: 110, issueCount: 110, truncated: true });
    expect(result.resources.issues).toHaveLength(100);
  });
  it("counts oversized Markdown as unchecked instead of reading it or claiming a complete check", () => {
    const result = inspect({ "SKILL.md": "No links" }, [{ relative: "references/large.md", size: 1024 * 1024 + 1 }]);
    expect(result.resources).toMatchObject({ checkedDocuments: 1, skippedDocuments: 1 });
    expect(result.reads).toEqual(["SKILL.md"]);
  });
  it("retains legacy dependency semantics but cannot satisfy a ref with an out-of-package file", () => {
    const result = inspect({ "SKILL.md": "[skill:camera] [ref:guide] [ref:../SKILL] [skill:absent]", "references/guide.md": "Guide" });
    expect(result.missingReferences).toEqual(["[ref:../SKILL]", "[skill:absent]"]);
  });
  it("reads root and child tool declarations as data, never returning endpoint secrets or configuration claims", () => {
    const yaml = "dependencies:\n  tools:\n    - type: mcp\n      value: external_docs\n      transport: streamable_http\n      url: https://user:SECRET@example.invalid/mcp?key=SECRET\n";
    const result = inspect({ "SKILL.md": "Main", "agents/openai.yaml": yaml, "skills/camera/SKILL.md": "Child", "skills/camera/agents/openai.yaml": yaml });
    expect(result.resources).toMatchObject({ toolCount: 2, warnings: [] });
    expect(result.resources.tools[1]).toMatchObject({ document: "skills/camera/agents/openai.yaml", type: "mcp", name: "external_docs", transport: "streamable_http" });
    expect(JSON.stringify(result.resources)).not.toMatch(/SECRET|https:|user:/);
  });
  it("does not interpret a random agents directory without an associated SKILL.md", () => {
    const result = inspect({ "SKILL.md": "Main", "assets/agents/openai.yaml": "!!invalid must never parse" });
    expect(result.resources.toolCount).toBe(0); expect(result.reads).toEqual(["SKILL.md"]);
  });
  it("reads root and child SKILL.json tools without returning interface, descriptions or endpoint secrets", () => {
    const json = JSON.stringify({ interface: { displayName: "SECRET" }, dependencies: { tools: [
      { type: "env_var", value: "FIXTURE_TOKEN", description: "SECRET" },
      { type: "mcp", value: "docs", transport: "streamable_http", url: "https://user:SECRET@example.invalid/mcp" },
    ] } });
    const result = inspect({ "SKILL.md": "Main", "SKILL.json": json, "skills/camera/SKILL.md": "Child", "skills/camera/SKILL.json": json });
    expect(result.resources).toMatchObject({ toolCount: 4, warnings: [] });
    expect(result.resources.tools).toEqual([
      { document: "SKILL.json", type: "env_var", name: "FIXTURE_TOKEN", transport: null },
      { document: "SKILL.json", type: "mcp", name: "docs", transport: "streamable_http" },
      { document: "skills/camera/SKILL.json", type: "env_var", name: "FIXTURE_TOKEN", transport: null },
      { document: "skills/camera/SKILL.json", type: "mcp", name: "docs", transport: "streamable_http" },
    ]);
    expect(JSON.stringify(result.resources)).not.toMatch(/SECRET|https:|user:|displayName/);
    expect(result.reads).toEqual(["SKILL.md", "skills/camera/SKILL.md", "SKILL.json", "skills/camera/SKILL.json"]);
  });
  it("keeps YAML and JSON source declarations separate, deduplicating only within each source", () => {
    const result = inspect({ "SKILL.md": "Main", "agents/openai.yaml": "dependencies:\n  tools:\n    - {type: mcp, value: docs}\n    - {type: mcp, value: docs}\n",
      "SKILL.json": JSON.stringify({ dependencies: { tools: [{ type: "mcp", value: "docs" }, { type: "mcp", value: "docs" }] } }) });
    expect(result.resources).toMatchObject({ toolCount: 2, warnings: [] });
    expect(result.resources.tools.map(tool => tool.document)).toEqual(["SKILL.json", "agents/openai.yaml"]);
  });
  it("does not read unrelated, mis-cased or oversized JSON metadata", () => {
    const result = inspect({ "SKILL.md": "Main", "assets/SKILL.json": "SECRET invalid JSON", "skill.json": "SECRET invalid JSON", "skills/camera/SKILL.md": "Child" },
      [{ relative: "skills/camera/SKILL.json", size: 256 * 1024 + 1 }]);
    expect(result.reads).toEqual(["SKILL.md", "skills/camera/SKILL.md"]);
    expect(result.resources).toMatchObject({ toolCount: 0 });
    expect(result.resources.warnings).toEqual([expect.stringContaining("超过256 KB")]);
  });
  it("isolates malformed JSON and continues to inspect valid YAML without leaking parser excerpts", () => {
    const result = inspect({ "SKILL.md": "Main", "SKILL.json": '{"dependencies": SECRET', "agents/openai.yaml": "dependencies:\n  tools:\n    - {type: mcp, value: docs}\n" });
    expect(result.resources.toolCount).toBe(1); expect(result.resources.warnings).toHaveLength(1);
    expect(result.resources.warnings[0]).toContain("SKILL.json"); expect(JSON.stringify(result.resources)).not.toContain("SECRET");
  });
  it.each([null, false, "SECRET", [], { dependencies: null }, { dependencies: [] }, { dependencies: "SECRET" }, { dependencies: { tools: {} } }].map(value => ({ value })))("warns on unsupported JSON mapping shapes: $value", ({ value }) => {
    const result = inspect({ "SKILL.md": "Main", "SKILL.json": JSON.stringify(value) });
    expect(result.resources).toMatchObject({ toolCount: 0 }); expect(result.resources.warnings).toHaveLength(1);
    expect(JSON.stringify(result.resources)).not.toContain("SECRET"); expect(result.missingReferences).toEqual([]);
  });
  it("accepts optional JSON metadata with no tools without inventing readiness or warnings", () => {
    expect(inspect({ "SKILL.md": "Main", "SKILL.json": '{"interface":{"displayName":"Director"}}' }).resources).toMatchObject({ toolCount: 0, tools: [], warnings: [] });
  });
  it("rejects invalid JSON tool identifiers and primitive entries without echoing their contents", () => {
    const tools = [null, false, [], "SECRET", { type: "mcp", value: "https://SECRET.invalid" }, { type: "mcp", value: "docs", transport: "https://SECRET.invalid" },
      { type: "mcp", value: "docs" }, { type: "env_var", value: "FIXTURE_TOKEN", description: "SECRET" }];
    const result = inspect({ "SKILL.md": "Main", "SKILL.json": JSON.stringify({ dependencies: { tools } }) });
    expect(result.resources).toMatchObject({ toolCount: 2 }); expect(result.resources.warnings).toHaveLength(6);
    expect(JSON.stringify(result.resources)).not.toMatch(/SECRET|https:/);
  });
  it("bounds JSON tool details and counts all valid source-specific declarations", () => {
    const tools = Array.from({ length: 110 }, (_, index) => ({ type: "mcp", value: "tool_" + index }));
    const result = inspect({ "SKILL.md": "Main", "SKILL.json": JSON.stringify({ dependencies: { tools: [...tools, tools[0]] } }) });
    expect(result.resources).toMatchObject({ toolCount: 110, truncated: true }); expect(result.resources.tools).toHaveLength(100);
  });
  it("isolates malformed YAML and oversized declarations without leaking parser excerpts", () => {
    const result = inspect({ "SKILL.md": "Main", "agents/openai.yaml": "dependencies: [\nSECRET", "skills/camera/SKILL.md": "Child" }, [{ relative: "skills/camera/agents/openai.yaml", size: 256 * 1024 + 1 }]);
    expect(result.resources.warnings.length).toBeGreaterThan(0);
    expect(JSON.stringify(result.resources)).not.toContain("SECRET");
  });
  it("warns on invalid tools arrays and recursive entries instead of treating metadata as installed tools", () => {
    const invalid = inspect({ "SKILL.md": "Main", "agents/openai.yaml": "dependencies:\n  tools: wrong\n" });
    expect(invalid.resources.warnings).toHaveLength(1);
    const cyclic = inspect({ "SKILL.md": "Main", "agents/openai.yaml": "dependencies:\n  tools:\n    - &loop {type: mcp, value: *loop}\n" });
    expect(cyclic.resources.toolCount).toBe(0); expect(cyclic.resources.warnings).toHaveLength(1);
  });
  it.each(["just a string", "- array", "dependencies: wrong", "dependencies: null"])("reports unsupported optional metadata without disabling a package: %s", yaml => {
    const result = inspect({ "SKILL.md": "Main", "agents/openai.yaml": yaml });
    expect(result.resources.warnings).toHaveLength(1); expect(result.resources.toolCount).toBe(0); expect(result.missingReferences).toEqual([]);
  });
  it("bounds tool detail output while counting all valid declarations and ignores duplicates", () => {
    const entries = Array.from({ length: 110 }, (_, index) => `    - {type: mcp, value: tool_${index}}`).join("\n");
    const result = inspect({ "SKILL.md": "Main", "agents/openai.yaml": "dependencies:\n  tools:\n" + entries + "\n    - {type: mcp, value: tool_0}\n" });
    expect(result.resources).toMatchObject({ toolCount: 110, truncated: true }); expect(result.resources.tools).toHaveLength(100);
  });
});
