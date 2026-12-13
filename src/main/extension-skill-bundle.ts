import fs from "node:fs";
import path from "node:path";

export interface ExtensionRuntime {
  appVersion: string;
  appExecutable: string;
  cliEntry: string;
  mcpEntry: string;
  bundledSkillPath: string;
  platform?: NodeJS.Platform;
}

export function skillLauncherName(platform: NodeJS.Platform): string {
  return platform === "win32" ? "xinying.cmd" : "xinying";
}

async function copySafeTree(source: string, destination: string, rootDestination: string): Promise<void> {
  const relative = path.relative(rootDestination, destination);
  if (!relative || relative === ".." || relative.startsWith(`..${path.sep}`) || path.isAbsolute(relative)) {
    throw new Error("扩展资源路径超出安装目录");
  }
  const stat = await fs.promises.lstat(source);
  if (stat.isSymbolicLink()) throw new Error(`扩展包不允许包含符号链接：${source}`);
  if (stat.isDirectory()) {
    await fs.promises.mkdir(destination, { recursive: true });
    for (const entry of await fs.promises.readdir(source)) {
      await copySafeTree(path.join(source, entry), path.join(destination, entry), rootDestination);
    }
    return;
  }
  if (!stat.isFile()) throw new Error(`扩展包包含不支持的文件类型：${source}`);
  await fs.promises.mkdir(path.dirname(destination), { recursive: true });
  await fs.promises.copyFile(source, destination);
}

function quoteShell(value: string): string {
  return `'${value.replace(/'/g, `'"'"'`)}'`;
}

function quotePowerShell(value: string): string {
  return `'${value.replace(/'/g, "''")}'`;
}

export async function stageSkillBundle(staging: string, runtime: ExtensionRuntime): Promise<void> {
  const platform = runtime.platform ?? process.platform;
  await fs.promises.mkdir(staging, { recursive: false });
  await copySafeTree(runtime.bundledSkillPath, path.join(staging, "bundle"), staging);

  const bundleRoot = path.join(staging, "bundle");
  for (const entry of await fs.promises.readdir(bundleRoot)) {
    await fs.promises.rename(path.join(bundleRoot, entry), path.join(staging, entry));
  }
  await fs.promises.rmdir(bundleRoot);

  const scriptsDir = path.join(staging, "scripts");
  await fs.promises.mkdir(scriptsDir, { recursive: true });
  const stagedLauncher = path.join(scriptsDir, skillLauncherName(platform));
  const launcher = platform === "win32"
    ? `@echo off\r\n"%SystemRoot%\\System32\\WindowsPowerShell\\v1.0\\powershell.exe" -NoLogo -NoProfile -ExecutionPolicy Bypass -File "%~dp0xinying.ps1" %*\r\nexit /b %ERRORLEVEL%\r\n`
    : `#!/bin/sh\nELECTRON_RUN_AS_NODE=1 exec ${quoteShell(runtime.appExecutable)} ${quoteShell(runtime.cliEntry)} "$@"\n`;
  await fs.promises.writeFile(stagedLauncher, launcher, "utf8");
  if (platform === "win32") {
    const powerShellLauncher = `\uFEFF$ErrorActionPreference = "Stop"\r\n[Console]::OutputEncoding = New-Object System.Text.UTF8Encoding($false)\r\n\r\nfunction ConvertTo-WindowsCommandLineArgument {\r\n  param([AllowEmptyString()][string]$Value)\r\n  if ($Value.Length -gt 0 -and $Value -notmatch '[\\s"]') { return $Value }\r\n  $builder = New-Object System.Text.StringBuilder\r\n  [void]$builder.Append([char]34)\r\n  $slashes = 0\r\n  foreach ($character in $Value.ToCharArray()) {\r\n    if ($character -eq [char]92) { $slashes += 1; continue }\r\n    if ($character -eq [char]34) {\r\n      [void]$builder.Append([char]92, ($slashes * 2) + 1)\r\n      [void]$builder.Append([char]34)\r\n      $slashes = 0\r\n      continue\r\n    }\r\n    if ($slashes -gt 0) { [void]$builder.Append([char]92, $slashes); $slashes = 0 }\r\n    [void]$builder.Append($character)\r\n  }\r\n  if ($slashes -gt 0) { [void]$builder.Append([char]92, $slashes * 2) }\r\n  [void]$builder.Append([char]34)\r\n  return $builder.ToString()\r\n}\r\n\r\n$arguments = @(${quotePowerShell(runtime.cliEntry)}) + @($args)\r\n$startInfo = New-Object System.Diagnostics.ProcessStartInfo\r\n$startInfo.FileName = ${quotePowerShell(runtime.appExecutable)}\r\n$startInfo.Arguments = (($arguments | ForEach-Object { ConvertTo-WindowsCommandLineArgument $_ }) -join ' ')\r\n$startInfo.UseShellExecute = $false\r\n$startInfo.CreateNoWindow = $true\r\n$startInfo.RedirectStandardOutput = $true\r\n$startInfo.RedirectStandardError = $true\r\n$startInfo.EnvironmentVariables['ELECTRON_RUN_AS_NODE'] = '1'\r\n$startInfo.EnvironmentVariables['XINYING_CLI_ASCII_JSON'] = '1'\r\n$process = New-Object System.Diagnostics.Process\r\n$process.StartInfo = $startInfo\r\n[void]$process.Start()\r\n$stdoutTask = $process.StandardOutput.ReadToEndAsync()\r\n$stderrTask = $process.StandardError.ReadToEndAsync()\r\n$process.WaitForExit()\r\n$stdout = $stdoutTask.Result\r\n$stderr = $stderrTask.Result\r\nif ($stdout) { [Console]::Out.Write($stdout) }\r\nif ($stderr) { [Console]::Error.Write($stderr) }\r\nexit $process.ExitCode\r\n`;
    await fs.promises.writeFile(path.join(scriptsDir, "xinying.ps1"), powerShellLauncher, "utf8");
  } else {
    await fs.promises.chmod(stagedLauncher, 0o755);
  }
}

