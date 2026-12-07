# 纯 MCP：真正生图的正式回执与后续只读核对

日期：2026-12-02。版本保持 1.0.0。使用仍在运行的 `preparation-concurrency` 体验版自身 OAuth，和最新 `conversation-scope` 包内真实本地 MCP。没有替换或重启用户窗口，没有读取／复制正式版、Codex、CLI 或浏览器凭据，没有切换原官方项目／会话，没有推送或发布。

## 为什么新增这一项

此前单图片场景 `2258479` 是单张参考图→视频，不是图片输出。混合、有序双条和历史重编也都是视频，因此不能用它们证明生图提交已实连。

本次明确是 `image-generation`：纯文本、不含人、不带参考素材，红色立方体与蓝色球体的几何静物。不是用户方案，也不修改任何用户开关来让它通过。

## 一次提交，禁止重放

- 专用本地草稿：`d8b3184b-a7c4-4258-aac2-2e0ca85df42a`。
- 固定 requestId：`pure-mcp-app-own-image-output-20261202-01`。
- 本地任务：`236fc068-1e58-48e8-a4e5-b1cd0865fa2f`。
- **正式任务号：2262850**；真实返回 `heart-generating`／running。
- 模型：官方当前图像生成目录中的 `GPT Image 2 稳定版`，variant `gpt-image-2:txt2img`。
- 规格：16:9、2K、单张。参数来源是保留的真实模型投影，提交前由运行服务再对当前模型和原始 CREATE 契约完整校验；不匹配则停止，不替换成默认值。
- 联网 false、智能均衡 false 与该图片模型已核实传递依据一致。自动图片审核的本地请求保持 true；本次没有输入图片，不把这一回执当成人像审核支持证明。

只调用了一次本地 MCP `generate`。独占目录 `test-results/pure-mcp-app-live-20261202-image-output` 保存 intent、manifest、dispatch、原 MCP 结果、诊断和报告；目录已存在即停止，不能为了补报告再次运行。

运行脚本 `scripts/verify-pure-mcp-live-generation.mjs` 新增独立 `image-output` scenario，原 `image`、`mixed` 和 `order-batch` 的独占路径与固定编号不变。

## 实际发送核对与耗时

生成 MCP 返回约 **351 ms**；客户端分段为预检 **189 ms**、素材准备 **3 ms**、提交与回执 **139 ms**。本例无本地文件、无需上传，不可把它与包含图片／人像视频上传的耗时直接比较；也不包含排队、渲染或图片质量验证。

后续仅调用公开 `jobs.status` 读取同一原任务，不查询远端任务、不轮询生成、不重新创建。只读证据位于运行包上一级 `pure-mcp-live-readiness-1796213650225.json`，确认：

- 持久发送记录是 accepted，精确原任务号一致。
- 实际 body 为图片模型、16:9、2K、`image_generation_numbers:1`；原提示词逐字一致。
- 不含 image／video／audio 参考槽、duration／generateAudio／output_format 视频参数。
- 重新计算原 `{project,session,body}` SHA-256 与持久 requestDigest 一致。
- 原官方项目／会话未变；没有输出原 body、contextRef、prompt、媒体地址或凭据。

原场景报告的 `ownAppOAuthAndRuntime:true` 是共享探针字段；本例证明 App 自有 OAuth 真实提交，Runtime 仅已安装／可用，**并未通过这条无素材请求验证 Runtime 上传**。其余已有图片／视频／音频上传证据仍各自有效，不能混为一项测试。

## 同轮官方能力只读调查

在同一原绑定下，使用 App 公开能力查询，补查先前九项以外的八项官方声明：`mix_artwork_list`、`mix_artwork_dir_list`、`candidate_list`、`candidate_get_by_ids`、`artwork_save`、`artwork_dir_create`、`mproject_list`、`mproject_detail`。证据 `pure-mcp-live-readiness-1796213340368.json`。

这些接口均来自当前实时目录；没有因为名称相似就当作收藏接口，没有执行任何业务写入。当前公开请求字段中未找到可确认的收藏写入或完整官网会话映射；部分响应投影仍未知，不能因此断言官方没有这些能力，也不能把 `filter_avp_session_id` 过滤字段当作完整会话目录。

图像模型目录的另一次只读证据为 `pure-mcp-live-readiness-1796213479585.json`。读取模型时没有更改用户所选模型、草稿或项目。

## 仍然未完成

本次新增一条真实受理证据，使既有专用 App 自有授权验收从五条视频回执增加到五条视频＋一条生图回执。不是最终最新服务的原生 GUI 实连，也不是参考图生图、自动人像审核、真实 AI＋完整 Seedance20 创作、全部入口故障恢复或 macOS 实机验收。

最新 `conversation-scope` 包未重新制作；本轮只改了仓库验收脚本和文档，产品源码／编译内容不变，既有包指纹和 6,385 通过／7 原有跳过的应用回归仍对应上轮产品源码。尚未得到新的保存退出确认，未切换用户实例。整体目标继续进行。
