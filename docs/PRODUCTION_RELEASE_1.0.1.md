# 1.0.1 交付门禁

- 当前功能全量回归：404 个测试文件、7,957 项通过、7 项跳过；其后新增正式版承接和发布校验单测。
- 发布从同一提交构建 Windows 与 Mac Universal；Mac 同一 artifact 必须在原生 Intel 和 Apple Silicon 上运行包内组件。
- 发布前验证安装包大小、版本、更新清单 SHA-512。任何必要 job 失败，不发布正式更新。
- 没有 Apple Developer 证书／公证时只提供 ad-hoc 签名，不宣称终端用户 Gatekeeper 已通过。

## 本机体验版承接

默认安装不探测、不迁移体验版数据。明确授权本地转正式版时，可在 `%APPDATA%/xinying-director-profile.json` 写入唯一受支持标记：

```json
{"schemaVersion":1,"profile":"promoted-local-preview"}
```

正式版只接受固定的 `xinying-pro-pure-mcp-local-preview` 子目录、其既有归属标记、普通目录和已有数据库，不允许任意路径或链接。继续就地使用 `data` 与 `electron-profile`，不复制、读取或导出 Cookie、Token 或浏览器配置；更新器和正式版产品标识仍按正式版工作。主进程、包内 CLI 和 MCP 使用相同承接规则。开发环境不启用此规则，Mac 不使用 Windows 本机标记。

执行前通过 APP 真实草稿保存和正常退出屏障，确认空闲，离线备份并校验业务数据库。旧正式版目录不覆盖，体验版原件不删除。安装后从应用公开状态核对 API 配置、MCP 可用状态、Skill、项目和任务 ID；不能把静态检查当作真实付费生成验收。

恢复时先正常退出所有相关 APP，保留此标记的恢复副本后移走标记即可回到旧正式版数据；不要在 APP 运行时切换目录。数据库恢复必须在离线状态按对应版本处理，禁止直接以旧程序覆盖新数据库。
