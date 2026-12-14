# 前端宿主功能审计

审计对象是当前运行的 `26.1120.6357.0` 前端。日志里的 `missing` 表示前端读取了一个不存在的宿主能力。表格结合了浏览器记录、实际调用点及桌面宿主实现，按用户操作能否受影响给出处置。每条日志仍可在 `__codexFrontendAudit.snapshot()` 的 `events` 中查到，范围外的探测也会保留在 `ignoredIssues` 中。调用失败继续出现在 `issues` 中。

| 功能或接口 | 处置依据 |
| --- | --- |
| `clientCoordination`、`queryCache` | 接入官方渲染器的广播。已读状态由现有持久化存储同步。双标签页实测已读、归档、排队消息变更和查询刷新。排队测试覆盖变更广播，实际运行中的消息提交需单独复测。 |
| `persisted-atom-update` | 新版发送 `recordUpdate` 来合并某个草稿或记录。原桥接把更新包装存成了整个值，草稿刷新后丢失。已接入合并、删除、条件更新和容量限制，并恢复旧存储中仍可读取的最后一次更新。浏览器已验证刷新恢复草稿。 |
| `threadReadState`、`savedCustomSections` | 保留官方前端的本地存储路径。已读同步及分区创建、刷新和移除均已在浏览器验证。按账号及执行主机订阅的新路径涉及旧数据迁移，暂缓接入。 |
| `executionHosts`、`windowAppServerEvents` | 当前只有本地 CLI。前端已有本地主机解析，事件订阅缺省即 `all`。 |
| `localThreadCatalog` | 当前侧栏使用 CLI 的 `useStateDbOnly` 列表。直接启动同一版本 CLI 复测时，默认列表首批 20 行只有 9 个不同会话，数据库列表首批 20 行有 20 个不同会话。侧栏继续使用已有的数据库路径。 |
| `commandKeybindings` | 已接入网页内快捷键。首次读取现有桌面键位，网页修改保存在当前浏览器。使用官方命令表和键位规则，支持修改、重新分配、清除和重置。系统级快捷键由操作系统和桌面壳处理。 |
| `managedWorktrees`、`localEnvironments` | 已修复本地聊天归档和取消归档。新版在发送 CLI 请求前会登记桌面工作树清理，缺少服务会阻断操作。网页使用 CLI 持久化归档状态并保留工作树。完整工作树管理和环境配置需要独立适配。 |
| `repositoryOrigins.read` | 前端传来的空根目录会导致整批仓库查询返回 400。浏览器复测空路径与有效仓库混合的请求，服务返回有效仓库。 |
| `bundledPluginPreferences`、`pluginIncentives` | 分别控制桌面内置插件偏好及活动激励。已配置 MCP 工具的发现与调用走 CLI 路径。 |
| `applicationMenu`、`ideOnboarding`、`notificationPermissionsSupported`、`pageWindows`、`spotlight`、`systemPermissions`、`tabDragPreview`、`windowNavigation`、`windowsShell` | 桌面原生菜单、窗口、权限与拖动预览。转为预期探测，网页现有路由和后端通知仍走各自入口。 |
| `hostedThreadFiles`、`tppLocalExecutor` | 云环境文件与执行环境发现，需云环境标识及访问上下文。转为预期探测。 |
| `histogramCollector`、`performanceTelemetry`、`tracing` | 桌面性能采集和追踪。转为预期探测。 |

后续回归优先比较同一浏览器操作前后的 `events`，从 `host-access`、`host-handler`、HTTP 或 CLI 中找最先失败的一步。成功回退的功能可以继续运行，空缺字段仍在日志里计数。

首页基线包含 30 个可见缺失探测和 38 个预期缺失探测。实测覆盖首页、已读菜单、草稿恢复、分区操作、归档和撤销归档、仓库识别及跨标签页广播。归档和撤销归档均由官方菜单触发，并在日志中确认 CLI 返回成功。临时会话已清理。

## 12 月 6 日会话页的 38 项缺失探测

这批 38 项中，3 项已接入，13 项保留现有实现或官方回退，22 项按当前网页版范围明确不接入。结论基于渲染器调用点、桌面宿主协议及已覆盖的浏览器操作。网关和存储设置页在浏览器中实测会回到常规设置，Agent 设置页可打开。

已审查的缺失探测进入 `ignoredIssues` 并带有 `reason`，原始事件仍在 `events` 中。首次见到的缺失以及实际调用错误继续进入 `issues`。审计结论用于当前前端版本。后续若网页正式开放某个受影响的操作，按对应入口和宿主协议重新验证。

| 接口 | 结论 | 依据 |
| --- | --- | --- |
| `executionHosts` | 现有路径可用 | `getDefaultHost()` 供启动选择执行主机，网页已有本地管理器和固定本地主机。 |
| `windowAppServerEvents` | 使用前端缺省值 | 缺省为 `all`，覆盖网页全部 CLI 事件的订阅路径。 |
| `threadReadState` | 保留现有同步 | 已读和未读均已实测。官方新服务涉及账号、主机作用域、订阅和旧状态迁移，可作为跨设备同步另行升级。 |
| `savedCustomSections` | 保留现有存储 | 创建、刷新保留及移除均已实测。服务一旦声明，前端会切换到账号数据迁移路径。 |
| `localThreadCatalog` | 保留 CLI 数据库列表 | 当前侧栏用 `useStateDbOnly`，独立 CLI 复测该模式正常。 |
| `startup` | 保留缺省路径 | 核对 `reach`、`whenReady` 和 Sentry 调用点，当前缺失影响宿主启动阶段上报。 |
| `fastModeEstimates` | 保留前端缺省值 | 缺省下仍提供 Fast 选择，估算提示的指标为 `null`。 |
| `statsig` | 保留前端配置路径 | 宿主服务向前端同步稳定标识和实验状态。引入会改变官方实验分流，网页当前使用已有功能基线。 |
| `statsigEvaluations` | 保留 CLI 配置路径 | 该服务读取实验分配和默认特性覆盖。基础 CLI 配置独立读取。 |
| `projectFolderConsent` | 网页权限模型覆盖 | 该入口订阅桌面文件夹授权弹窗。网页路径授权由登录及现有后端权限策略决定。 |
| `websitePreviews` | 不接入外链卡片 | 这项仅给外链生成标题、摘要和缩略图。现有外链可打开，文件预览走独立路径。后端替会话抓取任意目标 URL 会引入一条新的外网及内网访问通路，网页目前没有卡片取数策略。 |
| `chronicle` | 网页范围外 | 接口读取桌面电脑活动历史和历史开关。 |
| `primaryRuntime` | 网页范围外 | 管理桌面运行时安装、依赖工具和内置构件版本。网页登录和运行使用本机 CLI 的独立路径。 |
| `pagesRealtime` | 网页范围外 | 负责实时文档会话和检查点下载，依赖其独立的编辑服务。 |
| `accessInputs.publishChatGptRequestProfile` | 网页范围外 | 发布 ChatGPT 账号请求身份信息，网页使用 CLI 提供的登录和账号数据。 |
| `daybreakPreferences` | 网页范围外 | 读写官方 API 密钥账号的专项访问计划。网页模型能力沿用 CLI 返回结果。 |
| `pluginIncentives` | 网页范围外 | 读取官方插件促销活动、活动身份和回执。 |
| `cumberbatch` | 网页范围外 | 在模型和实验开关满足时启用预测聊天，并依赖登录后的策略检查。 |
| `workModeAccess` | 网页范围外 | 发布账号 Work 模式访问权限，依赖官方账号和工作区策略。 |
| `composerHandoff` | 网页范围外 | 接收并确认桌面窗口交接的编辑器草稿。当前网页已有独立的草稿恢复。 |
| `contentTabs` | 保留前端回退 | `reveal` 未实现时渲染器会走本地的内容标签打开流程。附属窗口定位属于桌面行为。 |
| `appServerLifecycle` | 不接入桌面网关配置页 | 网关保存会用 `config/batchWrite` 写入配置，随后重启 CLI，并在原页面检查账号。该服务的存在还参与提供商登录能力判断，单独暴露重载会开启未适配的流程。网页可通过现有配置和侧栏重载应用提供商设置。 |
| `configSettingsWriteConfirmations` | 不接入桌面确认通道 | 该服务只接收桌面宿主发起、带 `key` 的等待确认。网页没有生产这类请求的后端入口。已有前端确认使用自己的回调，普通配置读写通过 CLI 的 `config/read` 和 `config/batchWrite`。 |
| `managedWorktrees` | 不接入桌面工作树管理器 | 该服务同时负责存储设置、会话归属、失败恢复和删除。网页归档及撤销归档已走 CLI，并保留现有工作树。仅模拟归属或清理会让前端据此处理实际磁盘目录。 |
| `threadMetadataGeneration` | 不接入额外模型生成 | 该服务会将对话材料送去生成标题、描述和摘要。现有名称和手工改名使用 CLI。网页不增加独立的后台模型请求。 |
| `threadTurnSummaries` | 不接入桌面回合摘要 | 前端只有在额外摘要生成器可用时才订阅并写这类摘要。会话正文和历史仍从 CLI 读取。接口对应的是额外摘要存储。 |
| `bundledPluginPreferences` | 不接入桌面内置插件偏好 | 开关控制桌面 App 自动安装其内置插件。网页没有对应安装流程，已配置的 MCP 工具由 CLI 加载。 |
| `ambientSuggestions` | 不接入 ChatGPT 推荐 | 新服务获取推荐、记录交互并判断账号访问资格，需要直接对接 ChatGPT。已有本地推荐缓存读取仍走独立请求。 |
| `lsp` | 不接入语言服务器管理 | 跳转定义、查找引用依赖按项目启动语言服务器、同步打开的文档和管理进程。当前网页文件查看和保存不依赖这套服务。 |
| `github` | 不接入 GitHub 账号集成 | 这条调用链依赖桌面 Git worker 查询账号和仓库，并返回相关操作进度。网页已有的本地 Git 操作走独立桥接，账号和仓库选择属于独立功能。 |
| `commentAttachments` | 草稿批注已接入 | 两个标签页通过实际渲染器 RPC 验证订阅、编辑及转移和删除后的同步。 |
| `modelReviewComments` | 模型审阅批注已接入 | 两个标签页验证了批注追加、去重和订阅。两个批注服务的状态随桥接进程存续，实时更新限同一浏览器。 |
| `workspaceFiles.saveText` | 编辑器保存已接入 | 使用实际渲染器 RPC 保存临时文件，验证 UTF-8 BOM、CRLF 与旧版本写入冲突。 |
| `nativeApplications` | 网页范围外 | 探测桌面应用列表、应用图标和系统应用标识。网页下载及后端资源管理器有独立入口。 |
| `nodeReplExecutions` | 网页范围外 | `killForTurn` 用于终止桌面宿主启动的 REPL 作业。普通会话停止走现有 CLI 通路。 |
| `pageCompanionTasks` | 保留前端回退 | 前端缺省时用持久化记录维护关联，会话解除关联也走同一条记录更新路径。 |
| `artifactPageHandoffs` | 保留前端回退 | Office 文件部分有持久化记录回退，交接到 Pages 的完整流程依赖独立服务。 |
| `latex` | 不接入 LaTeX 项目编辑环境 | 专用编辑器除文件更新流外还调用桌面编译器，并管理项目主文件。网页的普通文件查看、保存和下载使用独立接口。 |

## 其他已审查探测

这些处置理由按能力组记录，对应接口名单见 `src/frontend-audit.js`。禁用插件相关的结论随插件启停生效。

| 日志理由 | 处置依据 |
| --- | --- |
| `native-browser` | 依赖桌面内置浏览器的标签页、权限及进程。网页版使用系统浏览器打开外链，项目范围已排除内置浏览器。 |
| `desktop-audio` | 依赖桌面音频流、听写记录及系统级快捷键。当前网页只接标准聊天输入和附件通路，后端通知走独立实现。 |
| `desktop-shell` | 管理桌面安装、窗口、菜单、系统权限或桌面作业。按网页路由及现有后端桌面交互入口提供对应操作。 |
| `remote-connections` | 负责发现和连接 SSH、远程宿主及 WSL 执行环境。当前网页桥接只连接本机 CLI。 |
| `cloud-execution` | 查询云端执行环境、文件及预配能力，需要相应的环境身份和服务。网页当前的本地会话与文件路径独立。 |
| `desktop-telemetry` | 采集桌面宿主性能直方图和追踪。网页已有独立诊断。 |
| `copilot` | 旧版 Copilot 集成需要单独的宿主能力和登录，网页版的模型和提供商通过 CLI 配置。 |
| `automations-disabled` | 网页未接入桌面定时任务，现有插件禁用相关入口。 |
| `agent-import-disabled` | 网页未接入外部代理导入，现有插件禁用相关入口。 |

本轮共复测 5 个入口，包含首页、会话、Agent 设置、网关设置及存储设置。去重后观察到 60 个宿主缺失探测，全部带有理由。网关和存储入口回到常规设置。这些结果仅统计此次浏览器操作实际经过的路径。
