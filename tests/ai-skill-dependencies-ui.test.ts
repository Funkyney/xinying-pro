import { createElement } from "react";
import { renderToStaticMarkup } from "react-dom/server";
import { describe, expect, it } from "vitest";
import { AiSkillDependencies } from "../src/renderer/AiSkillsSettings";
import type { AiSkill } from "../src/shared/ai-contracts";
describe("truthful Skill dependency visibility", () => {
  const render = (details: Partial<AiSkill>) => renderToStaticMarkup(createElement(AiSkillDependencies, { skill: { name: "seedance-20", ...details } as AiSkill }));
  it("distinguishes an integrity-verified bundle from arbitrary dependency readiness", () => {
    const html = render({ runtimeDependencies: [{ runtime: "python", files: 15, state: "bundled", version: "3.14.10", detail: "不代表每个脚本已验证" }], dependencyFiles: ["requirements.txt"], unsupportedScripts: ["scripts/tool.sh"] });
    expect(html).toContain("Pro 内置"); expect(html).toContain("3.14.10"); expect(html).toContain("15"); expect(html).toContain("不代表每个脚本");
    expect(html).toContain("未自动安装或验证"); expect(html).toContain("不会改用 Shell"); expect(html).not.toContain("<button");
  });
  it("does not advertise development PATH or missing interpreters as packaged readiness", () => {
    expect(render({ runtimeDependencies: [{ runtime: "python", files: 1, state: "development", version: null, detail: "版本未核对" }] })).toContain("未证明随包可用");
    const missing = render({ runtimeDependencies: [{ runtime: "python", files: 1, state: "missing", version: null, detail: "未自动安装" }] });
    expect(missing).toContain("运行环境不可用"); expect(missing).toContain("ai-error"); expect(missing).not.toContain("Pro 内置");
    expect(() => render({})).not.toThrow();
  });
  it("distinguishes a reverified private runtime cache from packaged or native Mac acceptance", () => {
    const html = render({ runtimeDependencies: [{ runtime: "python", files: 15, state: "managed", version: "3.14.10", detail: "每次原生确认后重新核验；不代表 Mac 实机验收" }] });
    expect(html).toContain("Pro 私有运行环境"); expect(html).toContain("不代表 Mac 实机验收"); expect(html).not.toContain("Pro 内置");
  });
  it("keeps static resource and tool warnings in a collapsed disclosure without offering implicit setup", () => {
    const html = render({ resourceInspection: { checkedDocuments: 3, skippedDocuments: 1, checkedLinks: 5, issueCount: 2,
      issues: [{ document: "SKILL.md", target: "assets/missing.png", kind: "missing" }, { document: "SKILL.md", target: "../private", kind: "outside" }],
      toolCount: 2, tools: [{ document: "agents/openai.yaml", type: "mcp", name: "external_docs", transport: "streamable_http" }, { document: "SKILL.json", type: "env_var", name: "FIXTURE_TOKEN", transport: null }], warnings: ["声明过大，未解析"], truncated: true } });
    expect(html).toContain("资源与工具声明检查"); expect(html).toContain("2 项资源问题"); expect(html).toContain("2 项工具声明");
    expect(html).toContain("包外路径，未访问"); expect(html).toContain("不自动禁用整个技能"); expect(html).toContain("连接及可用性未核验");
    expect(html).toContain("超过1 MB，未检查"); expect(html).toContain("最多显示100项"); expect(html).toContain("external_docs");
    expect(html).toContain("SKILL.json"); expect(html).toContain("FIXTURE_TOKEN"); expect(html).toContain("按来源分别列出"); expect(html).toContain("不代表引擎合并");
    expect(html).not.toContain(" open="); expect(html).not.toContain("<button"); expect(html).not.toContain("<a ");
  });
  it("separates version comparisons and declared packages from actual installation or successful execution", () => {
    const html = render({ dependencyInspection: { checkedManifests: 2, uncheckedManifests: 1, packageCount: 1, runtimeCount: 2,
      packages: [{ document: "requirements.txt", ecosystem: "python", name: "Pillow", group: "requirements", requirement: ">=11,<12", conditional: true }],
      runtimes: [{ document: "pyproject.toml", runtime: "python", requirement: "<3.10", version: "3.14.10", state: "incompatible" }, { document: "package.json", runtime: "node", requirement: ">=22", version: "24.18.1", state: "compatible" }], warnings: ["动态条件未核验"], truncated: true } });
    expect(html).toContain("依赖清单与版本要求"); expect(html).toContain("版本不符合"); expect(html).toContain("版本符合；非运行验证");
    expect(html).toContain("不代表依赖已安装"); expect(html).toContain("不安装 pip／npm 包"); expect(html).toContain("全部依赖已检查");
    expect(html).toContain("Pillow"); expect(html).toContain("动态条件未核验"); expect(html).not.toContain(" open="); expect(html).not.toContain("<button");
    expect(html).toContain("要求 &gt;=11,&lt;12"); expect(html).toContain("条件未求值"); expect(html).toContain("实际版本须按所选脚本另行检查");
  });
});
