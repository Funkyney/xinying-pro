# 心影Pro

心影Pro（/DEASWork PRO）是 Windows / macOS 桌面创作客户端：通过心影官方 MCP 连接项目、素材、图片与视频生成。登录、审核、生成、额度和结果仍由心影处理；应用不绕过官方审核。

普通使用者请直接阅读 [心影Pro 使用手册](docs/USER_GUIDE.md)。

内置 AI 导演使用你配置的模型 API 分析授权资料、编写提示词并调用心影生成。正常生成只走官方 MCP；声明或权限不足时明确停止，不自动换模型或改走网页。首次配置见 [AI 导演说明](docs/WINDOWS_AI_DIRECTOR.md)，本轮能力与限制见 [1.0.6 更新说明](docs/releases/v1.0.6.md)。Windows、Intel Mac 与 Apple Silicon 的安装包由同一发布提交构建；只有原生流水线验证通过后才发布。

1.0.6 增加 Liquid Glass 日夜界面、动态／自定义首页封面和「设置 → 生成模型管理」。目前官方快照中 41 个图片／视频生成型号及 6 个处理型号通过只读契约检查；音频输出处理仍待适配。兼容检查不代表真实生成成功，各型号的素材、开关与人像授权限制仍有效。

## 已实现能力

- 在 Electron 内嵌心影官方页面，通过飞书二维码扫码登录，并使用独立持久会话。
- 同步心影“个人空间 / 团队空间 / 项目”目录，在 APP 内搜索、切换或新建项目；个人空间明确标记为仅自己可见，团队空间明确标记为成员互通。未选择并进入心影项目前，生成工作台保持门禁状态。
- 项目创建、重命名、说明、删除，以及心影生成链接、历史对话选择与复用、模型、提示词、画幅、时长、分辨率和声音参数管理；Seedance 2.5 与 Seedance 2.0 是一等模型选项，参数与素材上限会按心影当前能力联动。
- 已授权虚拟人像与本地图片、视频、音频进入同一个“APP 创作编号”面板，可任意穿插并直接拖动排序。APP 按心影真实规则分别显示 `@图N / @视频N / @音频N`；视频角色会从心影 `.mp4` 快照自动识别为 `@视频N`。
- 生成工作台提供统一共享素材库，按“全部 / 虚拟人像 / 图片 / 视频 / 音频”分类、计数和搜索。图片、视频、音频上传后作为 APP 级母版跨项目复用，直接上传或替换项目素材时也会自动入库并按内容哈希去重；点击卡片加入当前项目，再次点击移出。删除共享母版不会删除各项目已有的独立副本。
- 本地参考素材支持用途标记、单项替换和等量批量替换；心影实机支持的格式为图片 `.jpeg/.jpg/.png`、视频 `.mp4/.mov`、音频 `.wav/.mp3`。心影会按媒体类型重新排列网页卡片，因此 APP 提交时逐项比较加入前后的编号差异，把新增 `@图/@视频/@音频` 精确映射回 APP 顺序；媒体类型或提示词引用不一致时会在点击生成前停止并清空平台草稿，避免错号扣费。
- 生成入队时复制每张参考图为任务专属不可变快照；之后替换、重排或删除项目素材不会改变已排队任务。
- 心影认证角色库按当前空间同步：团队库包含同事已授权上传的共享人像，可切换“最新上传优先 / 最早上传优先”。共享库提供独立批量管理模式，可多选或全选当前筛选结果；只有心影明确显示删除入口的角色才可勾选，永久删除前会再次展示空间、数量和名称并要求确认。普通模式下仍可点击角色加入上方统一素材面板并调整 APP 创作编号；心影若强制重排 V 角色，提交器会按稳定素材 ID 回读并改写提示词引用。
- 新虚拟人像的本地合规确认、角色库上传和审核状态同步；普通参考图也提供“授权为虚拟人像”入口。名称自动取文件名，性别/年龄/人种默认“其他”，应用范围默认国内版。用户明确勾选并记住与心影一致的合规声明后，后续单击会在卡片内依次显示“授权中 / 已授权”，同一参考图不会重复建任务；心影表单在屏幕外自动完成，不再覆盖 APP 工作区。
- SQLite 异步任务台账：排队、提交、生成、完成、失败、需要登录、需要人工处理和取消；桌面端可展开查看参数、参考图与事件记录。
- APP 在点击生成前持久化预期对话位置；提交阶段异常退出时转为人工检查，恢复后优先配对既有对话，避免重复付费提交。
- 结果库可同步当前心影项目所有会话中的已生成视频，支持多选、全选、批量下载、批量标记/取消标记。播放器提供当前视频下载和左右切换；关闭后会自动滚回并高亮最后查看的卡片。
- 原片下载默认定位到系统“下载”目录，并以项目名、生成时间和批次序号命名；不再暴露内部任务 ID，也不会静默覆盖同名文件。
- 日间/夜间主题可一键切换并自动记忆。项目卡片、顶栏和首页在 1120px 最小窗口下有独立布局验收，不再出现状态文字压住按钮或人物横向溢出。
- 工作台按页面频率刷新并缓存心影登录状态；结果视频在悬停或打开时才加载，总览主视觉由 3.16 MB 优化到约 148 KB，减少冷启动与后台网络开销。
- Playwright 通过 Electron 本地 CDP 通道操作心影的可见页面元素。
- 主界面启用 Electron 渲染沙箱；`xinying.cmd` 为 Codex 提供无 npm 日志前缀的稳定 JSON 输出。
- Seedance 导演任务清单把定稿提示词、电脑素材路径、最终顺序、人像授权标记和生成条数放在同一份 JSON 中。Codex 可先无扣费预检，再自动提交人物审核；审核通过后，APP 会在原位置换成心影虚拟人像，并按清单一次排队 1–20 条生成任务。
- APP 内置“Codex扩展”页面：把 `xinying-pro-generate` Skill 和指向当前安装版APP的本机 CLI 启动器安装到 Codex。无需源码或 Node.js；APP升级后可在同一页面更新 Skill。若已存在同名个人 Skill，确认后会先保留到 Codex 专用备份目录，不会静默覆盖，也不会让备份被 Codex 重复识别。
- Codex 默认只监控到本批次全部任务被心影接受并进入“生成中”，随即把自动提交视为完整成功并结束；结果完成、同步和下载由用户另行要求，不会让原生成对话长期卡在检查中。

## 本地开发

要求：Windows 10/11 或 macOS、Node.js 24.15 或更新的受支持 LTS 版本、可访问心影与飞书。普通安装版用户不需要自行安装 Node.js。

```powershell
npm install
npm run dev
```

首次运行：

1. 在「设置 → 连接与 API」连接本人的心影官方账号；AI 导演另需配置自己的模型 API。
2. 按官方授权页面要求完成本人登录。只有确实需要本人操作时再使用「原网页模式」。
3. 点击顶部「项目与对话」同步并选择目标项目，工作台和 AI 导演共用该生成目标。
4. 选择或创建所需 MCP 对话。历史可用于查看和复用；无法核实的旧 MCP 绑定不会被伪装成有效绑定。
5. 在共享素材库上传图片、视频或音频，或直接向项目添加素材；二者都会保存为可跨项目复用的共享母版。使用分类或搜索定位后，点击卡片加入当前项目。
6. 共享虚拟人像位于同一素材库的“虚拟人像”分类；点击后立即出现在上方参考素材中。图片角色使用 `@图N`，视频角色使用 `@视频N`，所有类型均可自由混排和拖动。提示词可写 `@图1`、`@图一` 或“参考图三”；APP 会在提交时统一识别并换算为心影的实际编号。
7. 核对模型、参数与参考素材后点击生成。明确的生成操作直接提交，可能产生官方费用，不再重复弹出费用确认；审核、删除、脚本等独立权限边界不变。

应用数据默认保存在：

```text
%APPDATA%\xinying-director
```

测试或多环境运行可设置 `XINYING_DATA_DIR` 指向独立目录。

## Codex / CLI

普通使用者不需要克隆源码：安装并启动心影Pro，在“Codex扩展”页面点击“安装到 Codex”，然后新建 Codex 任务或重启 Codex。之后完成 Seedance 提示词后可直接说“用心影Pro生成 3 条”；Skill 会使用当前电脑的素材、心影Pro登录会话和项目目录执行。每位同事仍需使用自己的飞书账号登录心影。

心影Pro更新后，如果内置 Skill 有新版，“Codex扩展”页面会显示“可更新”。点击更新即可原子替换受管版本；未受管的同名 Skill 会先备份到 `$CODEX_HOME/skill-backups`。

以下命令主要供源码开发与诊断使用。源码环境先构建：

```powershell
npm run build
.\xinying.cmd doctor
```

常用示例：

```powershell
.\xinying.cmd platform sync
.\xinying.cmd platform catalog
.\xinying.cmd platform open <catalog-project-id>
.\xinying.cmd platform create --workspace-id <workspace-id> --name "汽车广告" --customer "其他测试" --creation-type "其他" --confirm
.\xinying.cmd project create --name "汽车广告" --mode reference-to-video --model "Seedance 2.5 全能参考" --platform-url "https://blueaivideo.com/avpAgent?projectId=…&sessionId=…"
.\xinying.cmd project create --name "4K参考片" --mode reference-to-video --model "Seedance 2.0 全能参考" --resolution 4k
.\xinying.cmd refs add <project-id> --file "C:\assets\car.png" "C:\assets\street.png"
.\xinying.cmd refs reorder <project-id> --ids <ref-2>,<ref-1>
.\xinying.cmd library add --file "C:\assets\car.png" "C:\assets\motion.mp4" "C:\assets\music.mp3"
.\xinying.cmd library list
.\xinying.cmd library project-add <shared-media-id> --project-id <project-id>
.\xinying.cmd library project-remove <shared-media-id> --project-id <project-id>
.\xinying.cmd job preview <project-id>
.\xinying.cmd job submit <project-id> --confirm
.\xinying.cmd job submit <project-id> --count 3 --confirm
.\xinying.cmd job status <job-id>
.\xinying.cmd job events <job-id>
.\xinying.cmd job resume <job-id> --confirm
.\xinying.cmd job download <job-id> --output "C:\outputs\result.mp4"
.\xinying.cmd portrait update <portrait-id> --name "角色A" --gender "其他" --age-group "其他" --ethnicity "其他" --scope domestic
.\xinying.cmd portrait platform-sync --project-id <project-id>
.\xinying.cmd portrait platform-list --workspace-id <workspace-id>
.\xinying.cmd portrait platform-delete --project-id <project-id> --ids <portrait-id-1>,<portrait-id-2> --confirm
.\xinying.cmd portrait authorize-reference <reference-id> --project-id <project-id> --confirm
.\xinying.cmd project update <project-id> --portrait-ids <platform-portrait-id-1>,<platform-portrait-id-2>
.\xinying.cmd project update <project-id> --portrait-ids <portrait-1>,<portrait-2> --material-order reference:<ref-1>,portrait:<portrait-1>,portrait:<portrait-2>,reference:<ref-2>
.\xinying.cmd results sync --project-id <project-id>
.\xinying.cmd results list --project-id <project-id> --compact
.\xinying.cmd results mark --ids <result-id-1>,<result-id-2> --value true
.\xinying.cmd results batch-download --ids <result-id-1>,<result-id-2> --output-dir "C:\outputs"
.\xinying.cmd director validate --manifest "C:\shots\07\.xinying-run.json"
.\xinying.cmd director prepare --manifest "C:\shots\07\.xinying-run.json"
.\xinying.cmd director authorize --manifest "C:\shots\07\.xinying-run.json" --confirm
.\xinying.cmd director resolve --manifest "C:\shots\07\.xinying-run.json"
.\xinying.cmd director submit --manifest "C:\shots\07\.xinying-run.json" --confirm
.\xinying.cmd media cache --file "C:\shots\07\character.png" "C:\shots\07\motion.mp4"
.\xinying.cmd director run --manifest "C:\shots\07\.xinying-run.json" --confirm
```

`director prepare` 只配置本地项目并输出最终编号预检，不会提交或扣费。清单中 `authorizeAsPortrait: true` 的图片/视频必须先通过 `director authorize` 完成人像审核，再由 `director resolve` 同步角色库并原位替换；`director submit` 会拒绝跳过这道门禁。`count` 默认为 1、上限为 20，清单数组顺序就是 APP 的最终素材顺序。

Codex 自动执行优先使用 `director run`：它在一个进程内完成 prepare、人物授权等待、原位替换、按数量提交，并在全部任务显示“生成中”后立即返回，不再反复输出完整项目、提示词和任务快照。`media cache` 会按文件 SHA-256 复用已确认的人物检查结果；已确认含人的文件不能在后续清单中降级为普通素材。`platform sync` 默认复用十分钟内的目录缓存，确需访问心影网页时使用 `--force`。CLI 的项目、目录、任务与导演命令默认返回精简 JSON，诊断时可加 `--full`。

新项目的分辨率默认是 `auto`：提交时沿用心影当前模型页面已经选中的分辨率。当前能力为：Seedance 2.5 支持 `480p / 720p / 1080p`、时长 4–30 秒、最多 30 图 / 10 视频 / 10 音频且合计 50 项；Seedance 2.0 支持 `480p / 720p / 1080p / 4k`、时长 4–15 秒、最多 9 图 / 3 视频 / 3 音频且合计 15 项。4K 只会在 Seedance 2.0 下显示和通过校验。

`xinying.cmd` 不经过 npm 的日志包装，标准输出只有 CLI JSON，适合 Codex 直接解析。CLI 写入与桌面 APP 共用的 SQLite 队列；`platform sync/open/create`、`portrait platform-sync/platform-delete`、`results sync` 和 `director run` 会通过仅监听本机的 APP 控制通道调用当前已登录页面，因此桌面 APP 必须保持运行。新建心影项目、生成、审核、取消和删除等外部写操作要求 `--confirm`；成功、帮助和用法错误均输出可解析 JSON。

## 验证和构建

```powershell
npm run typecheck
npm test
npm run build
npm run verify:cli
npm run icons
npm run pack:win
# macOS 或 GitHub Actions 的 Mac runner：
npm run pack:mac
```

安装包默认输出到 `release/`。Windows 使用 NSIS 安装包；macOS 同时生成通用架构的 DMG 和 ZIP，可原生运行在 Intel 与 Apple Silicon Mac 上。未配置商业签名证书时，Windows 可能显示未知发布者，macOS 可能被 Gatekeeper 阻止。

## GitHub 发布与应用内更新

`.github/workflows/release.yml` 在 `main` 推送后验证并构建 Windows 和 macOS 安装包。正式版本严格使用 `package.json` 的三段版本号及同名更新说明，不使用运行序号。所有验证通过后才公开 GitHub Release，上传 Windows 更新清单／NSIS，以及 macOS 更新清单／DMG／ZIP；同一 Mac Universal 包分别在 Intel 和 Apple Silicon 上执行验证。证书与公证以实际配置为准，ad-hoc 签名不等于 Apple 公证。

APP 顶部提供“检查更新”按钮：发现新版后可下载，完成后点击“重启安装”。公开 GitHub Releases 可供同事匿名更新；私有仓库不能把 GitHub Token 硬编码进客户端，应改用公开的二进制发布仓库或公司更新服务器。

macOS 自动更新必须使用 Developer ID 签名。为 GitHub 仓库配置以下 Actions Secrets 后，electron-builder 会在 Mac runner 上自动签名并提交 Apple 公证：

- `MAC_CSC_LINK`：Developer ID Application 证书导出的 `.p12`（可用 Base64 内容或受保护链接）。
- `MAC_CSC_KEY_PASSWORD`：该 `.p12` 的密码。
- `APPLE_ID`、`APPLE_APP_SPECIFIC_PASSWORD`、`APPLE_TEAM_ID`：Apple 公证凭据。

不要把证书、密码、GitHub Token、心影/飞书登录数据提交到仓库。每位同事首次使用仍需自行飞书扫码登录。

## 人工接管

以下情况不会自动绕过，任务会暂停：

- 飞书扫码或登录失效
- 验证码、安全验证、实名验证
- 虚拟人像审核被平台拒绝、表单字段变化或已记住的合规确认不可验证
- 付费确认
- 心影页面改版导致定位不明确

进入“原网页模式”处理后，在任务队列点击“恢复”；CLI 使用 `job resume <id> --confirm`。详见 [使用手册](docs/USER_GUIDE.md)、[适配器维护说明](docs/ADAPTER_MAINTENANCE.md)、[安全说明](docs/SECURITY.md) 和 [交付验收记录](docs/VERIFICATION.md)。
