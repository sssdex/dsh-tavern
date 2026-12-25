# 版本与发布纪律

本文件约束 `@local/dsh-tavern` 的版本号、CHANGELOG 与发布动作；`pnpm run check:changelog` 是其中的可执行闸门。

## 版本号（SemVer）

- **MAJOR**：破坏性变更。例如统一错误合同后，仍依赖 HTTP 200 + `{ok:false}` 的旧调用方会失效（本次 Phase C 已记入 `[Unreleased]`，尚未定版）。
- **MINOR**：向后兼容的新能力或新接口（M1/M2 这类新模块、新路由、可选配置项）。
- **PATCH**：向后兼容的缺陷修复与不改变外部行为的内部重构（状态恢复、并发护栏、客户端拆分等）。
- 版本号只写在 `package.json` 与 `CHANGELOG.md`；`lib/client.js` 生成产物必须与源码重建一致，随源码变更一起提交。
- 插件包声明 `private: true`，本地 tarball 仅作分发介质；不因内部整改自动发 npm。

## 每次改动的纪律

1. 在 `CHANGELOG.md` 的 `## [Unreleased]` 下按 Added / Changed / Fixed 记一条面向使用者的变更；破坏性变更加粗标注 **BREAKING**。
2. 一次提交只做一件逻辑上的事：功能、修复、重构分开；不把大功能与大规模重命名混在一个巨额提交里。
3. 提交前跑 `pnpm run verify`（check:preset → check:changelog → check:client → test）。改过 `src/client/` 或 `vendor/` 时先跑 `pnpm run build:client` 并提交更新后的 `lib/client.js`。
4. 改动 `vendor/render.client.js` 或 `vendor/scene.client.js` 时：先核对 `scripts/build-client.mjs` 的锚点与 `VENDOR_FINGERPRINTS`，再同步更新指纹；构建会以期望/实际 SHA-256 报错，禁止绕过。

## 定版与发布清单（需要明确发布指令才执行）

1. 按 SemVer 选定新版本号，更新 `package.json` 的 `version`。
2. 把 `CHANGELOG.md` 的 `[Unreleased]` 改名为 `[X.Y.Z] - YYYY-MM-DD`，在其上方新开空的 `[Unreleased]` 段落。
3. 运行 `pnpm run verify` 并确认全绿；必要时运行 `pnpm run build:client` 确认产物新鲜。
4. 如需本地安装包，运行 `pnpm pack` 生成 `dist/` 下的 tarball（`dist/` 被 git 忽略，不提交）。
5. 用小步提交记录源码、测试、CHANGELOG 与版本号；打 `vX.Y.Z` tag；只有用户明确要求才推送远端或更新 profile 中的安装。
6. 发布后回填 CHANGELOG 记录；若有已知缺口（例如未做真实 DSH GUI 验证）在发布说明里如实写明。
