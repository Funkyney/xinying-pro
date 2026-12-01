import { describe, expect, it } from "vitest";
import { inspectSkillManifests } from "../src/main/ai/skill-manifests";

function inspect(contents: Record<string, string>, extra: Array<{ relative: string; size: number }> = [], runtime = { node: { version: "24.18.1", state: "bundled" }, python: { version: "3.14.10", state: "bundled" } }) {
  const reads: string[] = [];
  const files = [...Object.entries(contents).map(([relative, text]) => ({ relative, size: Buffer.byteLength(text) })), ...extra];
  const result = inspectSkillManifests({ files }, runtime as any, relative => {
    reads.push(relative); if (!(relative in contents)) throw Error("Must only read listed, bounded manifests"); return contents[relative];
  });
  return { result, reads };
}

describe("static Skill package and interpreter requirements", () => {
  it("reads npm groups without exposing URLs, script commands or credentials", () => {
    const { result } = inspect({ "package.json": JSON.stringify({ engines: { node: ">=22 <25" }, dependencies: { sharp: "https://user:SECRET@example.invalid/p.tgz" }, devDependencies: { vitest: "*" }, optionalDependencies: { "@scope/helper": "*" }, scripts: { postinstall: "echo SECRET" } }) });
    expect(result).toMatchObject({ checkedManifests: 1, uncheckedManifests: 0, packageCount: 3 });
    expect(result.packages.map(item => [item.name, item.group])).toEqual([["sharp", "dependencies"], ["vitest", "devDependencies"], ["@scope/helper", "optionalDependencies"]]);
    expect(result.runtimes).toEqual([{ document: "package.json", runtime: "node", requirement: ">=22 <25", version: "24.18.1", state: "compatible" }]);
    expect(JSON.stringify(result)).not.toMatch(/SECRET|https:|postinstall/);
  });
  it("reports incompatible Node versions without silently selecting another runtime", () => {
    const { result } = inspect({ "package.json": '{"engines":{"node":"<22"}}' });
    expect(result.runtimes[0]).toMatchObject({ runtime: "node", state: "incompatible", version: "24.18.1" });
  });
  it("keeps malformed or unsupported engine values unknown and never echoes an endpoint", () => {
    const { result } = inspect({ "package.json": '{"engines":{"node":"https://SECRET@example.invalid"}}' });
    expect(result.runtimes[0]).toMatchObject({ state: "unknown", requirement: null });
    expect(JSON.stringify(result)).not.toContain("SECRET");
  });
  it("parses project, optional and build requirements from TOML as data", () => {
    const { result } = inspect({ "pyproject.toml": '[project]\nrequires-python = ">=3.10, <4"\ndependencies = ["Pillow>=11", "custom @ https://SECRET@example.invalid/file.whl"]\n[project.optional-dependencies]\nvideo = ["av>=12; python_version >= \'3.10\'"]\n[build-system]\nrequires = ["setuptools>=77"]\n' });
    expect(result.runtimes[0]).toMatchObject({ runtime: "python", state: "compatible", version: "3.14.10" });
    expect(result.packages.map(item => item.name)).toEqual(["Pillow", "custom", "av", "setuptools"]);
    expect(result.packages.map(item => item.group)).toContain("optional:video");
    expect(JSON.stringify(result)).not.toContain("SECRET");
  });
  it.each([
    [">=3.10, <4", "compatible"], ["~=3.14.1", "compatible"], ["~=3.13.0", "incompatible"],
    ["==3.14.*", "compatible"], ["!=3.14.*", "incompatible"], ["==3.14.10", "compatible"],
    [">3.14.10", "incompatible"], ["<=3.14.10", "compatible"], ["===3.14.10", "unknown"], [">=3.15rc1", "unknown"],
  ])("compares supported final-version Python constraints conservatively: %s", (requirement, state) => {
    expect(inspect({ "pyproject.toml": `[project]\nrequires-python = "${requirement}"\n` }).result.runtimes[0].state).toBe(state);
  });
  it("does not equate missing, unchecked and development interpreter metadata", () => {
    const contents = { "pyproject.toml": '[project]\nrequires-python = ">=3.10"\n' };
    const missing = inspect(contents, [], { python: { version: null, state: "missing" } } as any).result;
    const unknown = inspect(contents, [], {} as any).result;
    const development = inspect(contents, [], { python: { version: null, state: "development" } } as any).result;
    expect(missing.runtimes[0].state).toBe("missing"); expect(unknown.runtimes[0].state).toBe("unknown"); expect(development.runtimes[0].state).toBe("unknown");
  });
  it("follows only inventory-listed local requirements includes, separates constraints and terminates cycles", () => {
    const { result, reads } = inspect({ "requirements.txt": "-r deps/base.in\n-c deps/constraints.in\nPillow>=11\n", "deps/base.in": "-r ../requirements.txt\nav>=12\n", "deps/constraints.in": "av==12.0.0\n" });
    expect(result.packages.map(item => [item.name, item.group])).toEqual(expect.arrayContaining([["Pillow", "requirements"], ["av", "requirements"], ["av", "constraints"]]));
    expect(reads).toEqual(["requirements.txt", "deps/base.in", "deps/constraints.in"]);
    expect(result.checkedManifests).toBe(3);
  });
  it("does not probe external paths, URL includes or index servers", () => {
    const { result, reads } = inspect({ "requirements.txt": "-r ../outside.txt\n-r https://SECRET@example.invalid/deps\n--index-url https://SECRET@example.invalid/simple\n-r missing.txt\nreal-package @ https://SECRET@example.invalid/a.whl\n" });
    expect(reads).toEqual(["requirements.txt"]); expect(result.packages.map(item => item.name)).toEqual(["real-package"]);
    expect(result.warnings.length).toBeGreaterThan(0); expect(JSON.stringify(result)).not.toMatch(/SECRET|outside\.txt|https:/);
  });
  it("does not turn includes into arbitrary package-file or credential reads", () => {
    const { result, reads } = inspect({ "requirements.txt": "-r .env\n-r .npmrc\n-r scripts/helper.py\n", ".env": "SECRET", ".npmrc": "SECRET", "scripts/helper.py": "raise Exception('SECRET')" });
    expect(reads).toEqual(["requirements.txt"]); expect(result.packageCount).toBe(0); expect(result.warnings).toHaveLength(1);
    expect(JSON.stringify(result)).not.toContain("SECRET");
  });
  it("handles pip continuations, extras and hashes without interpreting markers or install flags", () => {
    const { result } = inspect({ "requirements.txt": "# Comment\nPillow[extra]>=11 \\\n  --hash=sha256:SECRET\nav>=12; sys_platform == 'win32'\n-e .\n" });
    expect(result.packages.map(item => item.name)).toEqual(["Pillow", "av"]);
    expect(result.warnings.length).toBeGreaterThan(0); expect(JSON.stringify(result)).not.toContain("SECRET");
  });
  it("isolates invalid JSON/TOML and unsupported manifest formats rather than breaking a Skill", () => {
    const { result, reads } = inspect({ "package.json": "{SECRET", "pyproject.toml": "[project\nSECRET", "uv.lock": "SECRET", "setup.py": "raise Exception('SECRET')" });
    expect(result).toMatchObject({ checkedManifests: 0, uncheckedManifests: 4, packageCount: 0 });
    expect(reads).toEqual(["package.json", "pyproject.toml"]); expect(JSON.stringify(result)).not.toContain("SECRET");
  });
  it("marks dynamic Python dependency declarations and unsupported schemas as unchecked", () => {
    const { result } = inspect({ "pyproject.toml": '[project]\ndynamic = ["dependencies"]\n[tool.poetry.dependencies]\npython = "^3.10"\nrequests = "*"\n', "package.json": '{"dependencies":"invalid"}' });
    expect(result.warnings.length).toBeGreaterThanOrEqual(2); expect(result.packageCount).toBe(0);
  });
  it("does not mistake TOML dates for dependency tables", () => {
    const { result } = inspect({ "pyproject.toml": "project = 1979-05-27\nbuild-system = 1979-05-27\n" });
    expect(result.warnings).toHaveLength(2); expect(result.packageCount).toBe(0);
  });
  it("bounds individual reads and detail output while retaining complete declared package counts", () => {
    const { result, reads } = inspect({ "package.json": JSON.stringify({ dependencies: Object.fromEntries(Array.from({ length: 110 }, (_, index) => ["package-" + index, "*"])) }) }, [{ relative: "pyproject.toml", size: 256 * 1024 + 1 }]);
    expect(result).toMatchObject({ checkedManifests: 1, uncheckedManifests: 1, packageCount: 110, truncated: true });
    expect(result.packages).toHaveLength(100); expect(reads).toEqual(["package.json"]);
  });
  it("bounds the combined read budget and distinguishes untouched lockfiles from parsed declarations", () => {
    const contents = Object.fromEntries(Array.from({ length: 9 }, (_, index) => [`requirements-${index}.txt`, "#".repeat(256 * 1024)]));
    const { result, reads } = inspect(contents);
    expect(result).toMatchObject({ checkedManifests: 8, uncheckedManifests: 1 }); expect(reads).toHaveLength(8);
  });
  it("counts a shared requirement and constraint document once but retains both declaration contexts", () => {
    const { result, reads } = inspect({ "requirements.txt": "-r deps/shared.in\n-c deps/shared.in\n", "deps/shared.in": "Pillow==11.0.0\n" });
    expect(result).toMatchObject({ checkedManifests: 2, packageCount: 2 }); expect(reads).toEqual(["requirements.txt", "deps/shared.in"]);
    expect(result.packages.map(item => item.group)).toEqual(["requirements", "constraints"]);
  });
  it("treats nested manifests case-sensitively and reads no unrelated package assets", () => {
    const { result, reads } = inspect({ "skills/child/package.json": '{"peerDependencies":{"zod":"*"}}', "assets/config.json": "SECRET" });
    expect(result.packages[0]).toMatchObject({ document: "skills/child/package.json", name: "zod", group: "peerDependencies" });
    expect(reads).toEqual(["skills/child/package.json"]);
  });
  it("retains only safe npm version ranges, never URLs, aliases or distribution tags", () => {
    const { result } = inspect({ "package.json": JSON.stringify({ dependencies: {
      compatible: "^2.1.0", prerelease: ">=3.0.0-beta.1 <4", any: "*", tagged: "latest",
      address: "https://user:SECRET@example.invalid/a.tgz", alias: "npm:SECRET@^1.0.0",
    } }) });
    expect(result.packages).toEqual(expect.arrayContaining([
      expect.objectContaining({ name: "compatible", requirement: "^2.1.0", conditional: false }),
      expect.objectContaining({ name: "prerelease", requirement: ">=3.0.0-beta.1 <4", conditional: false }),
      expect.objectContaining({ name: "any", requirement: "*", conditional: false }),
      expect.objectContaining({ name: "tagged", requirement: null }),
      expect.objectContaining({ name: "address", requirement: null }),
      expect.objectContaining({ name: "alias", requirement: null }),
    ]));
    expect(JSON.stringify(result)).not.toMatch(/SECRET|https:|npm:|latest/);
  });
  it("retains separate Python constraints for one package without evaluating markers or extras", () => {
    const { result } = inspect({ "requirements.txt": "Pillow>=11\nPillow<12\nPillow>=11\nav[video]>=12; sys_platform == 'SECRET'\ncustom @ https://SECRET@example.invalid/a.whl\nlegacy (>=1.2, <2)\n" });
    expect(result.packages).toEqual([
      expect.objectContaining({ name: "Pillow", requirement: ">=11", conditional: false }),
      expect.objectContaining({ name: "Pillow", requirement: "<12", conditional: false }),
      expect.objectContaining({ name: "av", requirement: ">=12", conditional: true }),
      expect.objectContaining({ name: "custom", requirement: null }),
      expect.objectContaining({ name: "legacy", requirement: ">=1.2,<2", conditional: false }),
    ]);
    expect(result.packageCount).toBe(5); expect(JSON.stringify(result)).not.toMatch(/SECRET|https:/);
  });
});
