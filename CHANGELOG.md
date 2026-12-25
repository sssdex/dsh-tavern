# Changelog

本文件记录 `@local/dsh-tavern` 的显著变更。格式参考 [Keep a Changelog](https://keepachangelog.com/zh-CN/1.1.0/)，
版本号遵循 [语义化版本](https://semver.org/lang/zh-CN/)。每次发版前把 `[Unreleased]` 中的条目归入新版本号并写日期；
发布步骤与版本号选择规则见 `RELEASE.md`。

## [Unreleased]

### Added
- Phase A 工程护栏：`package.json` 增加 `build:client` / `check:client` / `check:preset` / `test` / `verify` 脚本；
  `scripts/build-client.mjs` 提供可导入的内存渲染与只读 `--check` freshness 校验；新增 bundle、状态存储、会话编排测试。
- Phase B 模块化：新增 `lib/state-store.mjs`（状态默认值/清洗/备份恢复）与 `lib/session-ops-service.mjs`
  （M2 `run/retry/cancel/status/messages` 与分支记忆编排）；入口保留 `defaultState` 等公开导出。
- Phase C 客户端可维护性：`src/client/main.js` 从 5040 行拆为入口 + `src/client/parts/*.js` 作用域片段，
  构建期 `@include` 展开并拒绝缺失、越界、循环引用。
- Phase C 并发护栏：新增 `lib/keyed-mutex.mjs`；同一来源会话的 M2 操作、同一 operation 的 retry/cancel/status、
  同一会话的记忆写与卡片写路径按资源排队，不持全局锁。
- Phase C 可移植性：新增 `lib/portability.mjs`，工作区默认路径、DSH 数据根、年龄处理受保护卡前缀、AI 生图硬拦截名单
  可由插件 config 或环境变量覆盖，未配置时保持本机原默认值；`scripts/check-preset.mjs` 的 profile 依赖位置也可用
  `DSH_TAVERN_PROFILE_PACKAGE` / `DSH_HOME` 定位。
- Phase C 发布纪律：新增本 CHANGELOG、`RELEASE.md` 与 `pnpm run check:changelog`。

### Changed
- **BREAKING（HTTP 错误合同）**：所有失败响应统一为非 2xx HTTP 状态 +
  `{ "ok": false, "error": { "code", "message", "details"? } }`。M2 的 fork 失败/发送失败/取消失败改为 502，
  不可重试的操作状态改为 409，结构化上下文移入 `error.details`；不再用 HTTP 200 + `ok:false` 表达失败。
  客户端 `tavernFetch` 与消息操作界面已适配，旧的 `alreadyAccepted` 成功信息仍为 200 `ok:true`。
- `index.js` 入口从 1944 行降到 1615 行（含 Phase C 并发接线）；状态持久化与 M2 编排细节不再出现在入口闭包。
- 客户端 bundle 构建固定 vendor 指纹；include 展开与错误处理适配使 `lib/client.js` 重新生成。

### Fixed
- `state.json` 损坏时静默回退默认值、下一次保存用损坏主文件覆盖有效 `.bak` 的问题：
  现在告警带路径、从有效备份恢复、损坏主文件不参与备份轮转，备份复制失败只告警不阻断保存。
- 重复点击 retry 在同一子会话重复发送 prompt 的竞态；M2 操作状态与卡片写盘的跨 `await` 读改写竞态。
- vendor 被替换或补丁锚点失效时的模糊报错：现在固定 SHA-256 指纹并给出期望/实际哈希与锚点位置。

## [1.1.0] - 2026-12-25

### Added
- DSH Go（手机版）原生适配：`package.json` 增加 `dshGo` 清单（输入框「酒馆」胶囊 + 原生角色卡面板）；`lib/go-panel.mjs` 在原生面板列出角色卡，点一张把 `加载 <角色名>` 填入输入框，不自动发送。`engines.dsh` 放宽到 `>=0.3.0-rc.2 <0.4.0-0`，覆盖 DSH Go 当前基线 `0.3.0-rc.2`。
- `tavern-play` 整合 spell-writer：`lib/spell-writer.mjs` + `prompts/spell-writer.txt`，仅在 `tavern-play` 活跃时以独立系统段（order 5160）注入 ENI Lite Writer 稿；切换预设时撤回。提示词文件按 AGPL-3.0-only 分发，见 `prompts/spell-writer.UPSTREAM.md`。
- 防撤回（默认开启）：`lib/anti-withdraw.mjs` 在 `llm/stream` 外包一层；模型已流出非空白正文且未调用工具，流却以内容审核失败收尾时，改写为正常 `stop` 让宿主落盘该回复；不重试、不续写，其它错误原样上抛。配置 `antiWithdraw: false` 可关闭。

## [1.0.0] - 2026-12-25

### Added
- 初始基线：自包含酒馆统一插件——右侧栏角色卡面板、`tavern-play` / `tavern-prep` / `tavern-adult` 预设、
  年龄无害化、角色卡版本与 AI 照片、角色卡多开场对话管理、回话排版与场景背景、模型接力、M1 上下文装配、
  M2 消息级操作/每分支记忆/检索，以及对应 Node 内置测试与本地 tarball。
