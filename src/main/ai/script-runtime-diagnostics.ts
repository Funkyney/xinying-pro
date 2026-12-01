import type { AiScriptFailureHint } from "../../shared/ai-contracts";

/** Explain known loader output only AFTER a failed real process. Never import
 * code, infer a pip/npm package from an import name, install, or grant a retry.
 * stderr is untrusted script output: these are hints, not verified root causes. */
export function diagnoseAiScriptFailure(runtime: "node" | "python", stderr: string): AiScriptFailureHint | undefined {
  const text = stderr.slice(0, 48 * 1024);
  let kind: AiScriptFailureHint["kind"] | undefined;
  if (runtime === "node") {
    if (/\bERR_DLOPEN_FAILED\b/.test(text)) kind = "native-load";
    else if (/\b(?:MODULE_NOT_FOUND|ERR_MODULE_NOT_FOUND)\b/.test(text)) kind = "missing-module";
    else if (/\b(?:ERR_REQUIRE_ESM|ERR_REQUIRE_ASYNC_MODULE|ERR_PACKAGE_PATH_NOT_EXPORTED|ERR_PACKAGE_IMPORT_NOT_DEFINED|ERR_UNKNOWN_FILE_EXTENSION)\b/.test(text)
      || /^SyntaxError: .*does not provide an export named /m.test(text)) kind = "module-interface";
  } else {
    if (/^ImportError: (?:DLL load failed|.*(?:invalid ELF header|wrong ELF class|undefined symbol|dynamic module does not define module export function|incompatible architecture|not a valid Win32 application))/m.test(text)) kind = "native-load";
    else if (/^ModuleNotFoundError: No module named /m.test(text)) kind = "missing-module";
    else if (/^ImportError: cannot import name /m.test(text)) kind = "module-interface";
  }
  if (!kind) return undefined;
  const hints: Record<AiScriptFailureHint["kind"], Omit<AiScriptFailureHint, "kind" | "basis">> = {
    "missing-module": {
      summary: "错误输出提示模块或相对文件无法导入；可能是依赖缺失、路径或间接依赖问题，模块名不一定等于安装包名。",
      nextAction: "请核对完整错误输出、所选解释器与脚本相邻依赖；不会自动安装、更换环境或重跑。",
    },
    "native-load": {
      summary: "错误输出提示原生模块加载失败；不能仅凭此确定是 ABI、系统库缺失、架构不符还是文件损坏。",
      nextAction: "请核对实际解释器、平台架构、原生文件与系统依赖；不会自动下载、修复或重跑。",
    },
    "module-interface": {
      summary: "错误输出提示模块接口或加载方式不匹配；也可能是包版本、导出配置或循环导入问题。",
      nextAction: "请核对脚本要求、包版本与 CommonJS／ESM 或 Python 导入方式；不会自动改代码、换模型或重跑。",
    },
  };
  return { kind, basis: "stderr-hint", ...hints[kind] };
}
