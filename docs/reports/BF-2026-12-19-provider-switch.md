# BF-2026-12-19：供应商、额度通道与 Claude 设置

- 范围：官方/API 连接切换、模型供应商归属、Claude 增强滚动、供应商独立代理。
- 基线：`72946b8de`（main，工作区干净）。
- 上游：已拉取稳定版 `v2.9.13`（2026-12-16），按功能移植相关修复，保留 RoseCode 定制与版本号。上游与本仓库早期同名 tag 冲突，未覆盖本地 tag。
- [V] 直连模型 UI 元数据没有 `codex_plus_group_id` / `codex_plus_group`，注入层只能归入未识别组。
- [V] RoseCode Claude 样式将工作区 body 的 `overflow: auto` 覆盖成 `hidden`，长设置页底部被裁。
- [V] 直连代理保存对 `direct` 调用 URL 代理校验，拒绝保存“不使用代理”。
- [V] 模型菜单新增供应商与额度通道区，各家模型按保存的列表独立展示。选择供应商后刷新本机配置、身份查询和模型查询，再在原生列表选模型，不将其它供应商的裸模型名混入当前传输。
- [V] 混合模式选官方时，首次创建带来源标记的官方通道，之后复用；原 API 配置保持独立。切换复用现有事务、配置回填及失败回滚，并与管理器共用进程内切换锁。
- [V] 官方通道优先使用同账号最新登录凭据，重绑来源账号时重新解析；同 ID 用户供应商冲突时报错。纯官方配置清除 API / 网关根级地址及旧目录指针，显式模型窗口、元数据与外部目录仍按原规则处理。
- [V] 当前供应商以外的模型或名称变更也会刷新目录；模式中的官方/API 通道变化会刷新连接来源身份。
- [V] 修复代理 `direct` 标记的后端校验；编辑器明确区分系统代理、独立代理、不使用代理。迟到的加载响应不会覆盖用户刚编辑的代理草稿。
- [V] Claude 工作区恢复滚动；同时移植上游 `v2.9.14-beta.1` 中下拉框滚动条/亚像素高度振荡的收敛保护，并计入菜单边框高度。
- [V] 新增内部 `/relay-profile/select` 路由不向第三方拓展白名单开放；已发布类名、常量未改名。生成产物通过 `node scripts/assemble-renderer-inject.mjs` 重新组装。

## 验证

- [V] `npm run check` 通过。
- [V] 前端全量 `npm test`：2009 项通过、2 项跳过、0 失败，日志 `target/provider-ui-tests.log`。
- [V] `cargo test -p codex-plus-core --lib -- provider_selection:: relay_proxy:: model_catalog::model_fetch_tests:: routes::provider_catalog_tests:: relay_config::managed_catalog_predicate_tests::`：34 项通过。
- [V] `cargo test -p codex-plus-core --test all -- provider_selection:: relay_config_safety:: pure_api_provider_auth:: provider_switch_isolation:: relay_switch:: native_api_quota_gate:: model_catalog_paths:: relay_config:: model_catalog::`：330 项通过。
- [V] 新用例覆盖官方/API 往返、独立模型归属、旧网关根地址清理、登录凭据轮换与重绑、通道 ID 冲突、不合法输入不改文件、原生目录迁移、代理模式隔离、切换失败不刷新成功状态、重复扫描保留菜单状态、键盘操作以及下拉重测收敛。
- [V] `npm run vite:build` 通过，保留既有 chunk 体积警告。
- [V] `cargo build --release -p codex-plus-manager --bin rosecode` 通过；已替换并启动固定实例 `F:\RoseCode\RoseCode.exe`，安装文件与 `target/release/rosecode.exe` 的 SHA256 相同：`9FEA04FAB5916DADFECA8D746AA1F1045CE43A37349C61278437A026DF5E9B02`。
- [V] 新版原生管理器界面：Claude 增强页可以滚动到页面底部；启动模式下拉完整显示“3p 模式”“完整功能模式”。供应商代理下拉完整显示三种模式，选择“单独代理”显示地址框，选择“不使用代理（直连）”隐藏地址框并显示所选模式。检查使用未保存空白草稿，退出时已丢弃，原有两家供应商未修改；未启动独立 ClaudeMom。
- [V] 注入产物重新组装并通过 `node --check`；`git diff --check` 通过。

## 环境与风险

- 本机默认 MSVC 14.38 缺少 sherpa-onnx 预编译库所需符号。使用仓库已有的 `target/local-msvc/crt-x64/Contents/VC/Tools/MSVC/14.44.35207/lib/x64/libcpmt.lib` 作为 `RUSTFLAGS=-C link-arg=...`，未安装依赖、未修改清单。
- F 盘空间不足曾中断 lib 测试，已将六个 `target/debug/incremental/codex_plus_core-*` 缓存目录可恢复地移动至 `E:\RoseCode-build-cache\provider-fix-20261219`；后续验证关闭增量编译。移动的后缀为 `2q09qj6jqvfkd`、`02idj3po3eznc`、`2jtjkp9yqrmjc`、`0etgtz21mhp2v`、`0njxn5bkqjel4`、`0r5uh81vasxx1`。恢复时停止编译，将对应目录移回原 incremental 目录即可，不覆盖同名目录。
- [V] `node scripts/prune-local-builds.mjs --apply` 已执行，仅保留固定 `dist/local-build`，没有需清理的历史构建；脚本的 macOS `ps` 参数在 Windows 会输出不支持提示。
- 官方模型预览读取本机官方缓存，具体可用性以切换后当前登录账号的原生目录为准；缓存缺失时明确显示原生加载提示。
- [T] 未向真实上游发送收费请求，真实账号额度与实际计费需用户在 Codex 内实测。自动回归使用临时目录与合成凭据；未进行真实 Codex 模型菜单操作验收。
- 审查：已自行检查来源隔离、凭据更新、冲突与回滚、拓展路由契约、缓存刷新和失败分支；无独立审查记录。
- Git 快照：本报告随供应商切换修复提交至 `main`，具体 hash 见交付消息。源码回滚使用 `git revert <交付 hash>` 后重新构建。旧二进制备份在 `target/local-msvc/RoseCode-before-provider-switch.exe.bak`；需要回滚程序时先退出固定 RoseCode 实例，再将该备份复制回 `F:\RoseCode\RoseCode.exe` 并启动。

## 2026-12-19 回归修复：Codex 模型／供应商菜单折叠与切换

- 问题：Codex 模型菜单的供应商区被折叠，窄窗口下切换按钮文字挤压；`/relay-profile/select` 成功回包没有 `status: "ok"`，前端把成功切换当成失败；已有空闲 thread 继续保留旧 app-server provider 快照。
- 改动：切换通道改为始终可见的全宽按钮，模型预览独立折叠并保留展开状态和滚动位置；修正路由回包契约；切换后下一条消息恢复空闲本地直连 thread，聚合模式沿用原有受管连接恢复流程，忙碌会话提示等待，不自动重发。
- 验证：[V] Chromium DOM 回归覆盖窄窗口、超长供应商名、滚动、官方/API 键盘往返、请求中 DOM 重建和失败重试，2 项通过；前端全量 2010 项通过、2 项跳过；Rust 相关 35 项通过；组装产物、`node --check`、`git diff --check` 通过。
- 剩余风险：[T] 未向真实上游发送收费请求，未使用真实账号在 Codex 内完成计费验证；真实额度与模型可用性以登录账号及供应商返回为准。
- Git 快照：待本轮提交后填写交付 commit；源码回滚使用 `git revert <交付 hash>` 后重新构建。

## 2026-12-19：官方模型直接选择与 v1.0.14 验证纠正

- 用户要求的入口为 Codex 桌面版「选择模型」列表。本轮在该区域加入独立的官方通道模型按钮；模型来自各通道的本机目录，不硬编码名称，也不混进 API 原生传输目录。
- 点击官方模型提交 `profileId/channel/model`，成功刷新设置及目录后，从当前 React fiber 重新读取原生选择回调。等待期间使用同一个 pending 锁；原生拒绝、切换失败和等待期间会话改变均有明确提示。原生行不被搬动或替换。
- **纠正上一节的验证范围**：v1.0.14 的 mock 测试只证明了 unsubscribe/resume 的调用顺序，没有证明真实连接已更换。后续本机 Codex CLI 0.131.0 + 合成上游复核发现，同名 `custom` 换地址后仍请求旧 `/api-a/v1/responses`；即使显式传入新的 provider 表也是如此。该版本取消订阅后仍保持已加载会话，不能凭 resume 回包里的 provider 名称认定切换成功。
- 本轮补齐新版 MessagePort 宿主 RPC 和旧请求客户端的新会话准备入口，显式携带所选连接。新会话首轮按创建消息身份校验；纯官方省略 `model_provider` 时使用原生 `openai` 默认值。内部连接快照仅含当前传输字段，不进公开目录、诊断或第三方拓展路由。
- 旧会话只有在 `thread/read` 确认 `notLoaded` 后才允许恢复；新版仍为 loaded 时拒绝本轮并提示新建会话，不自动重发、不归档会话、不重启 Codex。
- [V] `npm run check` 通过；前端全量测试 2023 项通过、2 项跳过；Chromium 真实 DOM 测试 25 项通过，覆盖列表/图标视图、窄窗口、官方模型点击与原生节点保持。
- [V] 新增 `direct-provider-switch-runtime.manual.ts`，执行真实本机 app-server 和本地 HTTP/SSE 合成上游：API A → API B（同名 provider 换地址）→ openai 身份模拟通道 → API A，新会话四条消息各只发送一次，路径与所选通道一致；旧会话发送在准备阶段被拒绝。未使用真实账号或真实收费服务。
- [V] Rust 当前传输字段隔离、公开目录与路由契约相关 lib 测试 5 项通过；供应商选择、切换隔离及纯 API 认证集成测试 30 项通过。
- [T] 本版尚未实现当前 Codex 已加载旧会话内无缝切换额度。官方模拟通道只验证 provider 和 URL 路由，不验证真实 OAuth 额度、模型权限或计费。
- 本机构建首次因 F 盘空间不足失败。为继续构建，将单个未运行的调试静态库 `target/debug/deps/codex_plus_manager_lib.lib` 可恢复地迁到 `E:/RoseCode-build-cache/official-model-menu-20261219/debug-codex_plus_manager_lib.lib`（1,709,363,960 字节）；需要调试缓存时，停止编译后移回原路径，不覆盖同名文件。
- [V] 前端 `vite:build` 与本机 release 构建通过；固定实例 `F:/RoseCode/RoseCode.exe` 已替换并启动，文件版本 `1.0.15`、窗口存在。安装文件与构建文件 SHA256 一致：`A1892E41D9B08B86CE1E90E6EF22AD830A31159D87A543F062AE22795A93E60A`。未停止 Codex，未启动独立 ClaudeMom。
- Git 快照：功能提交 `dc8813ac2`，发版提交 `b457c882e`，tag `v1.0.15`。GitHub Release assets run `50481770445`；发布状态以 GitHub 最终附件与 CI 结果为准。
