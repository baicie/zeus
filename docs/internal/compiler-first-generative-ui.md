# Zeus 研发路线｜从编译型 UI 到 Terminal 中的 Generative UI

2026-12-04 · 跨仓设计 · 首轮实施对象为 ds41-f

**第一项交付是 Terminal AI 面板里的“服务器资源”卡片。** 用户连接 SSH 主机后打开卡片，能看到来自当前主机的内存、磁盘和采集时间。点击刷新，原卡片更新；切换主机，旧请求即使晚到也不能改写新主机的读数。这个场景同时检验声明式协议、Signal 局部更新、React 嵌入和宿主工具边界。使用它无需模型账号。

本轮设计覆盖 R28–R35，当前实施止于 R28 的代码复用核查、R29 的十二种组件和 R30 的首个真实桌面功能。本文负责跨仓边界、先后顺序及签收。组件字段、方法签名、错误和回放输入归 zeus-ui 的详细设计维护。

## 一、架构和投入

传统应用继续使用 TSX、组件、Router 和 SSR。Rust 编译器将组件编译为模板与精确 DOM 绑定，Native 和 WASM 共用 IR。生成式界面由宿主送入 A2UI 消息，在一组随包预编译的可信组件中选择布局和数据绑定。开发者写的组件与运行时收到的声明式消息在组件工厂处汇合。首个 Terminal 切片无需在 WebView 里编译模型输出。

```mermaid
flowchart TD
  TSX[开发者编写的 TSX] --> C[Rust 编译器 · Native / WASM]
  C --> A[传统应用和编译好的组件工厂]
  H[Terminal 工具结果 / AI Ops 报告] --> P[宿主投影为 A2UI 结构与数据]
  P --> V[zeus-ui 协议适配与目录校验]
  V --> S[按 surfaceId 保存组件定义与数据]
  S --> B[按组件 ID 与数据路径更新绑定]
  A --> R[Zeus DOM 与 Web Components]
  B --> R
  R --> U[用户点击]
  U --> X[宿主检查意图并执行已有工具]
  X --> H
```

| 负责人                       | 拥有的决定                                                  | 首轮具体工作                                                              |
| ---------------------------- | ----------------------------------------------------------- | ------------------------------------------------------------------------- |
| Zeus Core                    | Signal、Owner、DOM、SSR、Rust/WASM、Web Components、工具链  | 提供已有公共原语与编译产物。出现可复现的框架缺陷时在所属模块修复          |
| zeus-ui                      | Headless、组件、AI 消息呈现、目录、A2UI 适配和 Surface      | 增加一个可打包的 `@zeus-web/genui`，根入口提供控制器，`./wc` 提供按需注册 |
| zeus-ecosystem               | Playground、Admin、AI Workbench、AI Host 参考实现、应用示例 | 保持现有应用交付。后续 Studio 接入 Playground 时将它纳入 UI 候选包消费者  |
| Terminal / AI Ops / 东方巡检 | 目标会话、业务实体、采集、权限、工具执行与取消              | 宿主把已有结果投影成视图，根据用户意图发起允许的操作，再送回真实结果      |

建议投入按 Compiler/Runtime/性能 30%、GenUI 30%、UI 与跨框架组件 20%、开发体验与应用集成 15%、CI/CD 维护 5% 配置。这个比例用于取舍研发任务。若资源只够一个切片，优先把 Terminal 的实际读数呈现出来。Demo 沿用已有 main push 交付链路。[三仓候选交付](https://github.com/baicie/zeus-ecosystem/blob/740069bc7b6a371bf84bf1c7525e5c93c0075f4e/docs/deployment/cross-repository-demo-delivery.md)

## 二、R28 已有资产与实际缺口

Core 基线为 `99cfdd4f`。PR #430 已合入三项 Vue 3.5.47 watcher 修复，并修复阻断依赖审计的 cross-spawn 版本。该提交的 main CI 已通过。UI 正式 peer 仍为 Core `0.2.0-rc.8`，首个切片只需其已公开的原语。若将来定位到新的 Core 缺陷，再用同一最小例子验证源码及实际消费包。[响应式复核](../adr/reactivity-upstream-sync-2026-12.md) · [合并记录](https://github.com/baicie/zeus/pull/430) · [main CI](https://github.com/baicie/zeus/actions/runs/47283652404)

| 核查项            | 可直接复用                                                                                                                                    | GenUI 必须补上的部分                                                                   |
| ----------------- | --------------------------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------- |
| 响应式 Store      | Core 六个公共原语，经 UI 的 `zeus-compat` 导入。AI Core 的 `createAiStore` 已有事件顺序、快照和 selector 订阅                                 | Surface 自己保存定义表、JSON 数据和活跃路径索引。业务消息流和渲染状态各有所有者        |
| AI 消息与工具结果 | UI 的 `ai-core/src/domain/types.ts` 已有 MessagePart、ToolInvocation、structured 与 artifact 引用。Agent Console 能呈现工具、审批、诊断和产物 | 宿主从已知类型或产物引用中选择投影器。普通文本继续走原有文字视图                       |
| 动态挂载          | Core 的 `render` 返回 disposer，keyed 列表保留实例，WC Runtime 的 `createRendererHost` 已有 mount/update/dispose 语义                         | 给每个活跃组件保存真实 DOM、绑定与 disposer。沿用 UI 的公开导入规则                    |
| 组件注册          | 各包 WC loader 注册标签，`ai-primitives` 已有消息 renderer 注册，UI registry 保存组件元数据                                                   | 运行时用本地 `(catalogId, component)` 查找已编译工厂及对应 schema                      |
| 跨框架            | AI WC 支持对象 property，AI React/Vue 已有消费适配，AI Adapters 支持 SSE/WS                                                                   | Terminal React 持有一个 WC ref；现有会话直接提供数据。各宿主复用同一 controller 和工厂 |
| 生命周期          | `createRoot` 建立独立 scope，`onCleanup` 和 WC disconnect 已有语义                                                                            | 创建实例时保存 disposer，卸载、换绑定和销毁时逐个释放。异步探测的取消归宿主            |

源码入口见 [Signal](https://github.com/baicie/zeus/blob/99cfdd4f/packages/core/signal/src/primitives.ts)、[DOM](https://github.com/baicie/zeus/blob/99cfdd4f/packages/core/runtime-dom/src/render.ts)、[WC Runtime](https://github.com/baicie/zeus/blob/99cfdd4f/packages/web-c/web-c-runtime/src/renderer.ts)、[Compiler pipeline](../architecture/compiler/pipeline.md)、[UI AI Store](https://github.com/baicie/zeus-ui/blob/dd9d1646/packages/ai-core/src/store/store.ts) 和 [UI 消息 renderer](https://github.com/baicie/zeus-ui/blob/dd9d1646/packages/ai-primitives/src/content.ts)。

截至本次核查，UI 远端 main 为 `dd9d1646`，GenUI 实现分支为 `256cc515`。UI 详细设计、组件契约、实施手册与 Inspector 回放位于该 checkout 的 `docs/design/genui-*`。`packages/genui` 和 `#/genui` 已在本地实现分支出现，但尚未进入 UI main。ecosystem 基线为 `740069bc`。Terminal 的正式 main 为 `f0bdfb04`，GenUI 资源卡位于独立 clean worktree `7b440b0a`，尚未进入 Terminal main。

## 三、R29 协议、渲染与浏览器签收

**首版承诺 A2UI 1.0 的明确子集。** 与 UI 详细设计共用官方快照 `07cedd29`。进入 controller 的输入是完整 JSON envelope，由宿主按顺序提供。每个 envelope 有一个操作键。宿主的请求 ID、代次或 AI 事件的 seq 属于宿主上下文。目录 ID 只在本地查表。[固定版本协议](https://github.com/a2ui-project/a2ui/blob/07cedd297cea06a0c0a6ce29469e222b893884c9/specification/v1_0/docs/a2ui_protocol.md) · [官方 JSON Schema](https://a2ui.org/specification/v1.0/schemas/)

| 入站操作           | 提交后可观察的行为                                                                                                   |
| ------------------ | -------------------------------------------------------------------------------------------------------------------- |
| `createSurface`    | 创建唯一 Surface，可接收内联 dataModel/components。根节点尚未到达时可先挂载容器，之后补齐                            |
| `updateComponents` | 按 ID 完整替换消息列出的定义。同父重排保留实例，换组件类型仅替换该实例。未列出的定义仍可被引用                       |
| `updateDataModel`  | 用绝对 JSON Pointer 定位。根替换、父对象替换和显式 null 删除按 UI 契约处理。缺失值进入等待态，后到数据可使该字段恢复 |
| `deleteSurface`    | 释放该 Surface，其他 Surface 继续工作。旧 ID 的迟到数据返回可定位错误                                                |

`createGenUiController({onAction, onDiagnostic})` 提供六个操作。**createSurface、mount、applyMessage、updateData、dispatchAction、dispose** 的参数及返回值以 UI 设计第 4 节为准。对外元素名为 `zw-genui-surface`，唯一对象 property 是稳定的 `binding = {controller, surfaceId}`。浏览器显式注册，Node 导入保持可用。宿主通过 controller 的 `onAction` 接收一次意图；动作名从实际活跃组件定义取得。React 重挂时，旧 mount 的清理函数只释放自己的代次。

每条消息先校验 envelope、字段和涉及的组件图，在候选定义中检查重复 ID、双父和环，再一次 `batch` 提交。指针按段解码，更新 `/cpu` 不应通知 `/cpuTemp`。为值有变化的叶子更新相应 Signal；输入过程中保留 DOM 对象、选区和 IME 组合态。首次遇到未知组件展示局部占位；无效替换保留上一版有效界面；已提交后某个工厂抛错，只清理该实例并报告诊断。回放、数据刷新、重新连接均不触发用户 Action。

| 目录               | 首版协议名与显示能力                                                        | 组件实现选择                                                                                              |
| ------------------ | --------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| A2UI Basic（7 项） | Text、Row、Column、Card、Button、TextField（Input）、ChoicePicker（Select） | 稳定文本节点和布局容器，复用现有 Card、Button、Input、Select 的公开 WC 与事件                             |
| Zeus 扩展（5 项）  | Markdown、Table、Metric、LineChart、LogViewer                               | 安全 Markdown、DataGrid、数值与单位、单序列趋势线、有界日志。表格按行键区分身份，日志更新尊重用户上滚位置 |

Tabs、Badge、Checkbox、BarChart、CodeBlock、Diff、Finding 和 Timeline 留给明确使用它们的场景。RPC、动态子模板、跨 Surface 寻址和自定义函数收到时返回带路径的 unsupported 诊断。组件库的细分实现依据 UI 的 `docs/design/genui-catalog-contract.md`，其中包括可直接送入 renderer 的样例。

## 四、R30 首次真实桌面验证

在现有 AI Dock 结果滚动区增加入口“查看服务器资源”。有活动 SSH 会话时，用户点击才触发一次只读 Inspector 探测。旁边的文本结果、审批以及复制功能保留其现有入口。会话来自活动 tab 对应的后端 ID，模型配置和终端文本选区均为可选。Terminal 持有凭据、主机身份及工具调用。GenUI 接收展示数据并发出声明过的 `refresh_inspector` 意图。[结果区](https://github.com/baicie/terminal/blob/f0bdfb04/packages/frontend/src/layout/ai-dock-view.tsx) · [探测入口](https://github.com/baicie/terminal/blob/f0bdfb04/packages/frontend/src/features/inspector/inspector-probe.ts)

| 用户动作 / 状态  | 宿主职责                                                                               | 页面上如何判断正确                                                         |
| ---------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- |
| 未连接、首次打开 | 未连接时显示连接提示；已连接时绑定 host、backend session 和本次代次，开始一次 probe    | 前者没有 IPC，后者出现当前主机和采集中状态                                 |
| 探测完成         | 将 `ProbeResult` 投影为 `/readings` 和 `/status`，沿用字节单位、百分比、采集时间和 TTL | 内存占比由已用/总量算出，分母无效或未采集显示 N/A；真实零显示 0            |
| 请求刷新         | 核对当前 binding、源组件、动作名和 in-flight 状态，将同次请求合并                      | 卡片实例保持；一次允许的点击只启动一次探测；即使读数相同，采集时间也应更新 |
| 失败、超时或过期 | 失败保留当前主机上次成功值及时间，展示原因。TTL 到期标记过期                           | 首次失败时可重试，陈旧数值带时间和状态                                     |
| 换目标或关闭     | 先作废代次，再取消并清理订阅和 WC。按本次实际 Terminal SHA 使用对应的取消语义          | A 的迟到成功或失败均不能出现在 B；关闭结果区后原 SSH 终端仍可使用          |

主线桥以 `cancelLast` 取消最后一次 exec，探测的两个阶段须共用同一请求所有者。转交给新主机前结束旧请求；若集成时 Terminal 已合入按 requestId 取消的桥，则以实际签名定向取消。本次设计沿用固定的 Inspector 读取，模型文本和组件属性均不能向 IPC 指定命令或目标。[主线 IPC 桥](https://github.com/baicie/terminal/blob/f0bdfb04/packages/frontend/src/features/inspector/tauri-inspector-exec.ts)

**实施与签收顺序**

| 顺序                | 实现位置与依赖                                                                                          | ds41-f 交回的结果                                                                                                                |
| ------------------- | ------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------- |
| 1. 浏览器首张卡片   | UI 新增包，在已有 `examples/ai-showcase` 注册 `#/genui`。使用 `docs/design/genui-inspector-replay.json` | 页面可打开、编辑和刷新。标明示例数据；无关指标从 50% 变为 63% 时，备注的 DOM、焦点和选区保持，真实零和缺失值可区分               |
| 2. 十二项与故障恢复 | 同一入口增加目录样例并实现绑定、释放和降级                                                              | 浏览器逐项展示。覆盖同父重排、非法图、局部恢复、重复消息、切换挂载及双次 dispose；恢复后点一次按钮只发一次动作                   |
| 3. React/Tauri 接入 | 在固定 UI SHA 打包，用相对制品路径和 Terminal 锁文件消费同份归档，确认只有一份 Signal 运行时            | 已连接的受控 SSH 目标返回真实读数，初次和刷新的时间可核对；错误、切换会话与关闭均符合上表                                        |
| 4. 三平台签收       | 复用 Terminal 现有 GUI runner 或真实原生窗口                                                            | 分别记录 macOS/WKWebView、Windows/WebView2、Linux/WebKitGTK 的实际结果、Terminal/UI SHA、远端 OS、截图或 run。缺失平台保留待验证 |

下列命令在对应切片实现后使用。UI 先在仓根执行 `pnpm build --exact @zeus-web/genui`、`pnpm --filter @zeus-web/example-ai-showcase dev`；浏览器打开 `http://127.0.0.1:5190/#/genui`。Terminal 从干净 checkout 执行 `pnpm install --frozen-lockfile`、`pnpm typecheck`、`pnpm build:frontend` 和 `pnpm dev`。未来 Core 改动沿用 `pnpm check` 与 `pnpm check:structure`。详细文件入口、操作样例及每平台复验方法见 UI 的 `docs/design/genui-implementation-handoff.md`。

Docker 容器列表、进程/日志诊断是后续 Terminal 场景。先取得有类型的宿主工具输出，再用 Table/LogViewer 按容器 ID、进程身份或日志游标呈现；有副作用的动作由既有宿主授权和执行。文件/Git Diff 随实际消费需求排期。

## 五、R31–R35 的启动条件

| 阶段                       | 何时开始                                                    | 第一个可验证的产出                                                                                                                                                                                  |
| -------------------------- | ----------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| R31 · AI Ops 与东方巡检    | 拿到已授权的脱敏报告、原始采集引用、单位和补证入口          | 同一报告的归档 HTML 与只读 Surface 可对照。调查中的 Finding 在宿主授权后另可触发补证                                                                                                                |
| R32 · 性能与跨框架         | Terminal 或巡检中能重现卡顿、身份丢失、日志跳动或资源未释放 | 固定一份真实录制、机器、WebView 和数据窗口，复测首个可用界面、patch 耗时、改写节点及重复销毁后的存活订阅。定位到 Core 才改 Core                                                                     |
| R33 · GenUI Studio         | 有真实消息序列需要在开发机上复现                            | Playground 内用 Protocol Editor、Data Model Editor、Catalog 和 Live Preview 打开同一会话。Patch Timeline 定位首次偏差，Action Inspector 展示意图，Session Replay 从空 controller 重放并隔离真实动作 |
| R34 · 动态 TSX 与 MCP Apps | 可信目录确实表达不了一类业务界面                            | TSX 使用已有 WASM 与独立 Sandbox；MCP Apps UI 资源在隔离 iframe 中加载，由宿主管理能力和消息桥。先验卸载与权限撤回。[MCP Apps 官方说明](https://apps.extensions.modelcontextprotocol.io/api/)       |
| R35 · 稳定版本             | 至少一个真实消费者能用固定依赖安装、升级和复现首个完整场景  | 稳定公开 API、包导出、示例与兼容范围，通过既有正式版本流程交给消费者                                                                                                                                |

R32 的传统 UI 比较使用等价的 React、Vue、Solid、Svelte 操作；GenUI 比较使用同一份协议流和组件规模；最终以 Terminal 和 AI Ops 的用户操作判断改进。记录输入规模及采样方法，先有可复核的测量，再对外作性能结论。Studio 接入 UI 时复用现有 Demo 依赖传播，候选构建须包含 Playground 实际消费的包。

### R31 的两个业务入口

东方巡检有可核对的生产者。Bonree 的 `packages/skills/agents/dongfang3/skills/apm-inspection-ai/scripts/` 在快照 `60f4a19f` 中包含 `renderer.py`、`reporting/view_model.py`、`reporting/templates.py` 和 `inquiry.py`。现有流程由封存事实和可选的已校验分析构建 `ReportViewModel`，写出 `reports/{render_id}/report-view.json`，再以自带的 Mustache 子集生成 `problem.html`、`detail.html`。战略中另列的 Jinja2 报告链路，其生产者和报告样本尚待确认；接入时保留该宿主原有静态输出。

1. **已封存报告。** 首个 Planner 是纯投影。输入为一份脱敏的已封存视图及允许展示的证据索引，输出为组件定义、窗口信息和证据引用。按字段选取面向用户的内容，宿主持有内部分析、大表及原始日志。先以 Card、Metric、Table 展示一项 Finding，点击证据后由宿主按 ID 读取允许访问的事实。验收时在两个 HTML 与 Surface 间核对同一问题的级别、窗口、指标单位、覆盖缺口和来源。
2. **封存前调查。** 用户点击“补充时序证据”时，Surface 告知宿主哪条 Finding 和哪项能力被选择。宿主绑定受信身份、run、request ID 和 expected revision，调用现有 `inquire`。对重复点击复用请求；范围、预算和封存状态沿用原检查。只有取得结果并重读事实后才写相应数据路径。用已登记的 `metrics.timeseries` 或 `trace.detail` 起步，验证返回空、请求过期、已封存、重复请求时的用户提示；同一 Finding 的其他卡片和当前阅读位置保持稳定。
3. **交互宿主。** 本地 `ops-1` 的 `apps/ops-web` 有 React 19、`incident-collect.tsx` 和 `evidence-viewer.tsx`。东方巡检 Skill 与该应用的会话、身份和后端路由之间尚待核对。先在确定的报告消费者中离线展示脱敏样本，再接受控在线读取。大型指标和 span 由宿主按时间窗口或游标投影，只把数据引用和必要解释交给模型。

### R31 代码草案 · 同一份封存报告的只读投影

东方巡检的 `ai_mode_render` 已经产出 `report-view.json`。未来的报告宿主先确认调用者有权读取该工件，再用下列纯函数构造首屏数据。首次挂载另用固定目录定义把四个 Text 节点绑定到 `/report/window`、`/report/priority`、`/report/title` 和 `/report/counts`。例中字段取自已核对的 `ReportViewModel`；`public_counts_text` 是生产者为读者生成的文案。这个投影只解决封存后展示，表格分页与封存前补证各有独立的宿主入口。

```python
def sealed_summary_message(surface_id: str, view: dict) -> dict:
    fields = {
        "title": "problem_title",
        "window": "window",
        "priority": "priority",
        "counts": "public_counts_text",
    }
    summary = {}
    for target, source in fields.items():
        value = view.get(source)
        if not isinstance(value, str):
            raise ValueError(f"报告缺少有效的文本字段 {source}")
        summary[target] = value

    return {
        "version": "1.0",
        "updateDataModel": {
            "surfaceId": surface_id,
            "path": "/report",
            "value": summary,
        },
    }
```

可单独验证这个投影：往输入加入 `internal` 和大段原始日志，出站 `value` 应仍恰好只有上述四个键；把 `window` 换成数组，宿主应收到字段错误并保留上次有效摘要。接入真实样本后，再将窗口和公开计数逐一与同源 HTML 核对。这些断言属于 R31，R29 的实现可独立交付。

## 六、交给 ds41-f 的起点

从 zeus-ui 的 `docs/design/genui-mvp-ds41f-implementation.md`、`genui-catalog-contract.md`、`genui-implementation-handoff.md` 和同目录回放文件开始。浏览器 Renderer 和示例卡片已经在 `256cc515`，Terminal 资源卡已经在 `7b440b0a` 的独立工作树。下一步要做的是修复本复审列出的 P1/P2、把两个分支送审并重新生成候选，再用真实平台证据签收。三平台原生结果和真实 LLM 闭环仍属待验证。

详细设计的代码和 ADR 随实现责任放在 zeus-ui 的 `docs/design/`。主设计 §4.1 演示整条图更新的提交点；`genui-binding-code-draft.md` 和 `genui-terminal-code-draft.md` 分别说明控件生命周期和异步探测的所有者；`adr/genui-mvp-decisions.md` 记录选项、取舍、代价与复核条件。Core 的引擎决策继续以 [ADR-001](../adr/ADR-001-reactivity-engine.md) 为准。

## 七、阶段 0 复审结果（2026-12-04）

本节是对上一批次实现的代码复审，不把任务说明中的完成度估算当作事实。复审只读了四个仓库、现有分支、提交、工作流和测试入口，没有修改 Terminal 的在途工作树，也没有发布 npm、创建 Tag、更新 pairing 或部署。

### 7.1 候选身份和真实状态

| 对象               | 当前事实                                                                                                                                     | 判定                                                  |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------- |
| Zeus Core          | `main@99cfdd4f` 与 `origin/main` 一致。`CI`、`Compiler Native Matrix`、`Component Host Bench`、`Docs`、`Release Canary` 均成功               | `VERIFIED`，只覆盖 Core 主线                          |
| 响应式同步         | PR #430 已合入。Vue 3.5.47 的 `once` 防重入、多源 numeric `deep` 和空多源 `immediate` 有回归测试。没有迁移 Vue 3.6 RC                        | `VERIFIED`，继续沿用 ADR-001 owner/cleanup/batch 契约 |
| Zeus UI GenUI      | `feat/genui-mvp@256cc515` 比 `origin/main@dd9d1646` 多 3 个提交，含 `@zeus-web/genui`、12 项目录、浏览器页面和 4 项包测试。该分支没有远端 PR | `IMPLEMENTED`，尚未进入 UI main                       |
| UI 包检查          | `tsc`、GenUI build 通过。精确命令 `pnpm exec vitest run --project unit-jsdom packages/genui/__tests__/resource-card.spec.ts` 为 4/4 通过     | `VERIFIED`，证据绑定本地分支和当前安装环境            |
| UI 浏览器验收      | `genui-resource.spec.ts` 在 Chromium、Firefox、WebKit 共 15/15 通过                                                                          | `VERIFIED`，不能外推为 Tauri 原生 WebView             |
| Terminal GenUI     | clean worktree `terminal-genui-wc@7b440b0a` 比 `origin/main@f0bdfb04` 多 10 个提交，没有远端 PR。主 Terminal 工作树另有大量未提交在途改动    | `IMPLEMENTED`，不能直接合并或清理主工作树             |
| Terminal 定向测试  | 5 个测试文件、47 个测试通过。macOS WKWebView `e2e-04` 为 6/6 case，但最终 verdict 为 `PARTIAL`，有 2 项未运行                                | `PARTIAL`                                             |
| Ecosystem Demo     | `main@740069bc` 与 `origin/main` 一致，现有 Demo 部署和回读成功                                                                              | `VERIFIED`，未消费本地 UI/Terminal GenUI 候选         |
| Windows/Linux 原生 | 当前候选没有 WebView2 或 WebKitGTK 真实运行证据                                                                                              | `NOT_RUN`                                             |
| 真实 LLM 闭环      | 没有获授权的模型端点和脱敏 trace                                                                                                             | `NOT_RUN`                                             |
| npm/正式配对       | `@zeus-web/genui` 尚未发布。rc.8 amendment 要保留，rc.9 pairing 的发布与接受字段仍为空                                                       | `BLOCKED`，不进入本轮 Demo 设计门禁                   |

因此，任务说明中的“整体 92%”只能作为历史估算，不能写入验收结论。当前可核对的是分项状态和证据绑定关系。

### 7.2 上批次实现的必须修正项

以下问题会影响首个 Terminal 资源卡的可靠性。ds41-f 实施时先处理 P1，再处理 P2。没有修正前，浏览器 15/15 只能证明浏览器切片，不能证明桌面闭环。

| 优先级 | 代码位置                                                                    | 问题                                                                                        | 修正设计                                                                                                                      | 验收                                                                |
| ------ | --------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------- |
| P1     | UI `packages/genui/src/surface.ts` 的 `mountSurface`                        | `reconcile` 中途抛错时只移除 host，没有释放已经创建的 `ComponentInstance` 和路径订阅        | `catch` 中调用统一的 `unmountSurface(surface)`，再清空本次 host。清理每个 instance，即使一个 disposer 抛错也继续释放其余实例  | 注入一个“注册监听器后抛错”的工厂，确认没有残留节点、订阅和旧 action |
| P1     | Terminal `packages/frontend/src/features/inspector/tauri-inspector-exec.ts` | `invoke('session_exec')` reject 时没有清理活动 exec 身份，连续失败会累积并污染 `cancelLast` | `exec` 用 `try/finally` 删除本次 `execId`，只有仍是 `lastExecId` 时才清空。取消按精确 id，不把模块级 last-only 当作唯一所有权 | reject 10,000 次后活动集合为空。两个并发 exec 分别取消时互不影响    |
| P1     | Terminal `packages/frontend/src/features/genui/ServerResourcePanel.tsx`     | `createSurface` 失败后外层 section 仍存在，用户看到空卡片，没有错误或重试                   | 卡片状态增加 `createError`。创建失败时 dispose controller、显示稳定本地化错误和 Retry/Close，记录脱敏诊断                     | mock 创建失败、协议版本错误和未知目录，均有可见错误，页面不崩溃     |
| P2     | Terminal `ServerResourcePanel` / `inspector-owner`                          | `readActive` 捕获卡片初始 host/session，不能实时确认 active tab                             | 宿主注入真实 `readActive(): InspectorTarget \| null`。切 tab、断连、重连时增加 generation 并先取消旧 owner                    | A 读取中切到 B，A 的迟到结果和下一次 refresh 都不能执行或发布       |
| P2     | Terminal `server-inspector-view.tsx`                                        | 结果只校验 `hostId`，没有校验 ProbeResult 的 `sessionId`                                    | 同时校验 `hostId` 与 `sessionId`，不匹配进入可见错误或丢弃并保留上次合法结果                                                  | 同 host 不同 session 的伪造回包不能进入 ready                       |
| P2     | Terminal `inspector-owner.ts`                                               | action timestamp 只有字符串类型检查，没有 ISO、时间窗和重放约束                             | 解析 ISO 时间，拒绝未来时间和超出有限窗口的旧 action，并校验 surface、组件和当前 generation                                   | 重放旧 DOM action 不会触发新的 SSH probe                            |

### 7.3 复审后的实施顺序

1. **先修复资源释放和错误可见性。** UI 修复 `mountSurface` 的异常清理。Terminal 修复 exec reject cleanup 和 Surface 创建失败状态。每个修复都补 focused regression test。
2. **再固定宿主身份。** 将 `hostId + sessionId + generation + requestId` 作为一次 probe 的完整所有权。所有成功、失败、取消回调在提交点再次检查四元组。
3. **再做浏览器到桌面候选闭包。** UI main 合入后重新打包 `@zeus-web/genui` 及 10 个传递依赖。Terminal 使用同一批 tarball 和 lockfile，不能把 `vendor` tarball 叫作 npm 发布包。
4. **最后重新签收平台。** 先重跑浏览器 15/15，再跑 macOS WKWebView。Windows WebView2 和 Linux WebKitGTK 没有执行环境时保持 `NOT_RUN`，不能用浏览器 WebKit 替代。
5. **真实模型闭环单独验收。** 只有拿到合法端点和授权凭据后才运行 live LLM。record/replay 可做回归，不能代替模型真实 tool call。

### 7.4 真实 LLM 闭环的边界设计

当前 Terminal 的 `ai_generate` 仍是普通文本动作，`session_exec` 是通用 shell 入口。上一批实现没有真实 tool calling、GenUI JSON Schema 输出或专用 GenUI IPC，因此不能把确定性的 Inspector 资源卡称为“LLM 闭环”。实现时必须增加宿主能力层，禁止把模型输出直接拼接为 shell 命令。

```text
用户意图
  → Agent Harness / ModelDriver
  → 受限工具调用 inspect_server_resources
  → Host Adapter 从当前活动 session 读取目标
  → 现有 Inspector Probe / SSH
  → 类型化 ProbeResult
  → 确定性投影为 A2UI dataModel
  → schema 校验与 Surface applyMessage
  → Web Component Renderer
```

建议的最小宿主接口如下。模型只能选择固定工具名，目标、命令、session 和权限由宿主填充。

```ts
type HostCapability = 'inspect_server_resources'

interface GenUiHostAdapter {
  capabilities(): readonly HostCapability[]
  activeTarget(): { hostId: string; sessionId: string } | null
  inspectServerResources(target: {
    hostId: string
    sessionId: string
    requestId: string
    signal: AbortSignal
  }): Promise<ProbeResult>
  publishDiagnostic(diagnostic: SafeDiagnostic): void
}

async function handleToolCall(
  call: { name: string; arguments: unknown },
  host: GenUiHostAdapter,
  signal: AbortSignal,
): Promise<ProbeResult> {
  if (call.name !== 'inspect_server_resources') {
    throw new Error('unsupported tool')
  }
  const target = host.activeTarget()
  if (!target || !host.capabilities().includes('inspect_server_resources')) {
    throw new Error('active inspection target unavailable')
  }
  return host.inspectServerResources({
    ...target,
    requestId: crypto.randomUUID(),
    signal,
  })
}
```

ProbeResult 不默认回传给外部模型。模型获得的是允许展示的摘要和已注册目录能力，真实读数由宿主按白名单字段写入 Surface。A2UI 输出必须限制版本、catalog、组件数、嵌套深度、数据大小、绝对路径和 action 名，校验失败时保留上一版合法 Surface 并发出安全诊断。

取消需要同时覆盖模型请求、工具规划请求、Inspector exec 和 Surface 更新四层身份。每层都绑定 `requestId + hostId + sessionId + generation`，任一层失效后，迟到结果在最终提交点被丢弃。真实验收分开记录 S01 用户请求、S02 模型工具选择、S03 SSH 读数、S04 合法 A2UI、S05 刷新、S06 取消、S07 错误降级和 S08 并发隔离。没有合法模型端点时保留 `NOT_RUN`，不能用回放替代 S01–S04。

### 7.5 共享运行时的关键代码草案

GenUI 仍由 UI 包拥有协议、目录和 Surface，Core 只提供公开响应式原语。下面的代码表达错误处理和资源所有权，具体命名以现有实现为准。

```ts
type ProbeTarget = {
  hostId: string
  sessionId: string
  generation: number
  requestId: string
}

async function runProbe(target: ProbeTarget): Promise<void> {
  const owner = activeProbe.get(target.requestId)
  if (!owner || !sameTarget(owner.target, target)) return
  try {
    const result = await inspectorProbe(target.sessionId, target.requestId)
    const current = activeProbe.get(target.requestId)
    if (!current || !sameTarget(current.target, target)) return
    publishProbeResult(result)
  } catch (error) {
    const current = activeProbe.get(target.requestId)
    if (current && sameTarget(current.target, target)) {
      publishProbeError(toSafeDiagnostic(error))
    }
  } finally {
    activeProbe.delete(target.requestId)
  }
}
```

```ts
function createSurfaceOrShowError(): void {
  const created = controller.createSurface(surfacePayload)
  if (!created.ok) {
    controller.dispose()
    setCardState({ kind: 'error', message: localizeGenUiError(created.error) })
    return
  }
  const mounted = controller.mount(created.value, hostElement)
  if (!mounted.ok) {
    controller.dispose()
    setCardState({ kind: 'error', message: localizeGenUiError(mounted.error) })
    return
  }
  setCardState({
    kind: 'ready',
    surfaceId: created.value,
    dispose: mounted.value,
  })
}
```

代码约束如下。

- `createSurface`、`mount`、`applyMessage` 和 `updateData` 必须返回 `Result`，失败不能留下空白 UI。
- `dispose` 必须幂等，清除组件 root、路径 Signal、DOM listener、IPC listener、timer 和 request owner。
- Surface 的合法模型更新使用一次 `batch`。数据更新不重新创建整张树。
- action 只能从当前存活组件定义读取，宿主重新检查 target 和权限后才执行既有工具。
- 任何模型内容都按文本或经过本地 schema 的结构化数据处理，不执行 HTML、JS、URL 模块或任意命令。

### 7.6 ADR 收敛

| ADR           | 决定                                                                                            | 复核条件                                                                      |
| ------------- | ----------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| ADR-GENUI-001 | 协议适配、Surface、目录和 WC 入口属于 `@zeus-web/genui`，Core 不引入 AI 业务依赖                | 依赖图检查没有 Core → UI/Agent 反向依赖                                       |
| ADR-GENUI-002 | 每个 Surface/request 独立拥有 root、DOM、timer、IPC cancel handle。旧 generation 的结果不能提交 | A/B 并发、切换、取消和迟到结果测试全部通过                                    |
| ADR-GENUI-003 | schema、目录、工厂和消息故障必须可见降级，保留最后合法界面或显示可重试错误，禁止静默空白        | create/update/unknown/oversize/invalid graph 五类输入均有可见诊断             |
| ADR-GENUI-004 | 浏览器、WKWebView、WebView2、WebKitGTK 分开记录证据。case 数量不等于平台 PASS                   | 每条证据包含 source SHA、binary SHA、平台、fixture、spec、artifact 和 verdict |
| ADR-GENUI-005 | Core 响应式只做固定上游 commit 的最小行为移植，保留 Zeus owner、cleanup、batch 和公共原语契约   | 新补丁先有失败测试，通过 signal、runtime-interop 和 packed consumer 检查      |

### 7.7 签收台账

| 需求                        | 状态          | 现有证据或完成条件                             |
| --------------------------- | ------------- | ---------------------------------------------- |
| Core Vue 响应式同步         | `VERIFIED`    | `99cfdd4f`、PR #430、Core CI run `47283652404` |
| GenUI 协议和 12 项目录      | `IMPLEMENTED` | UI `f41bc79`，需 main PR 和 fresh checks       |
| 浏览器 Surface 与焦点保持   | `VERIFIED`    | UI `256cc515`，包测试 4/4、浏览器 15/15        |
| Terminal 资源卡             | `PARTIAL`     | macOS 原生资源读数已运行，P1 清理和错误态待修  |
| Windows WebView2            | `NOT_RUN`     | 需要真实 runner 或设备                         |
| Linux WebKitGTK             | `NOT_RUN`     | 需要真实图形环境                               |
| 真实 LLM → SSH → GenUI      | `NOT_RUN`     | 需要授权模型端点和脱敏 trace                   |
| npm 发布、正式 pairing、Tag | `DEFERRED`    | 需要用户明确发布授权，沿用既有流程             |
| GenUI DevTools              | `NOT_STARTED` | R31 以后再做，不阻断首个资源卡浏览器切片       |

本轮审查结论是“Core 已验证，GenUI 浏览器切片已实现，桌面闭环部分验证，跨平台和真实模型尚未验证”。ds41-f 应按上表的 P1 → P2 顺序实施并回交证据，不能用历史脏工作树、旧分支测试或“6/6 case”替代最终平台 verdict。

### 7.8 本轮复审修复回写（2026-12-04）

本节只回写本轮修复的代码状态，不把实现自测当作平台签收。对象为 UI
`feat/genui-mvp@1f9298b` 与 Terminal `codex/genui-wc@bc43a115`（验收运行
`5c81afa0`，候选闭包固定 UI `1f9298b`）。§7.1 和 §7.7 保留的是复审当时
快照；表中的 `IMPLEMENTED`/`PARTIAL` 与本节结果并存时，以本节的分项状态为准。

| 复审项                      | 结果       | 证据                                                                          |
| --------------------------- | ---------- | ----------------------------------------------------------------------------- |
| P1 UI 挂载中途抛错资源释放  | `FIXED`    | `mountSurface` 失败走统一 unmount；新增工厂抛错回归，旧 action 不再派发       |
| P1 IPC reject 遗留活动 exec | `FIXED`    | `try/finally` 回收；25 次 reject 后集合为空；并发 exec 精确取消互不干扰       |
| P1 Surface 创建失败空白卡片 | `FIXED`    | 本地化错误与 Retry 可见；controller 被 dispose                                |
| P2 旧 host/session 身份     | `FIXED`    | 宿主注入实时 `readActiveSshTarget`，A 切到 B 后不能再次刷新或发布             |
| P2 Inspector 只校验 hostId  | `FIXED`    | 同 host、不同 session 的伪造回包显示错误，不渲染读数                          |
| P2 action 时间戳重放        | `FIXED`    | ISO 解析、30 秒窗口、5 秒时钟偏差及 generation 复核；旧 DOM action 不触发 SSH |
| UI 包测试                   | `VERIFIED` | `5/5`                                                                         |
| UI 浏览器矩阵               | `VERIFIED` | Chromium/Firefox/WebKit `15/15`，修复后 UI SHA 复跑                           |
| Terminal 定向测试           | `VERIFIED` | 7 个文件、`45/45`                                                             |
| Terminal 构建               | `VERIFIED` | `pnpm typecheck`、`pnpm build:frontend`                                       |
| macOS WKWebView 资源卡      | `PARTIAL`  | clean `5c81afa0` 上 `6/6`、`failures: []`；2 条既有声明缺口                   |
| Windows WebView2            | `NOT_RUN`  | 本机无桌面宿主，未触发 CI                                                     |
| Linux WebKitGTK             | `NOT_RUN`  | 本机无图形环境，未触发 CI                                                     |
| 真实 LLM 闭环               | `NOT_RUN`  | 无授权端点与脱敏 trace                                                        |

本次 macOS 真实 sshd 回读为 `Collected`、采集时间 `2026/12/4 21:12:01`、
1 分钟负载 `5.48`、磁盘 `/` `5%`。终端与 UI 分支仍未 push、没有远端 PR，
也没有 npm 发布或 Tag；这些状态不因本节回写而改变。

### 7.9 第二轮复审修复回写（2026-12-05）

本节接在上轮复审之后，基线为 UI `feat/genui-mvp@58fc7db` 与 Terminal
`codex/genui-wc@70004cf4`。Terminal 的候选闭包已固定到
`vendor/genui/ui-58fc7db...`，验收运行 `source.dirty=false`。

| 复审项                                    | 结果       | 证据                                                                                                                                                        |
| ----------------------------------------- | ---------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- |
| P1 官方 A2UI Schema 离线校验              | `FIXED`    | 固定 `07cedd297c...` 快照、`common_types.json`、Basic `catalog.json` 及 Apache-2.0 LICENSE；构建期生成 4 个 Ajv standalone validator，WebView 不编译 schema |
| P1 模型输入规模限制                       | `FIXED`    | `GENUI_LIMITS` 限制消息字节、JSON 节点/深度、组件数、图深度、children、options、表格行列、日志条数/行字节和图表点数                                         |
| P2 Metric.unit 绑定                       | `FIXED`    | `bindings.spec.ts`：`%` → `GiB`                                                                                                                             |
| P2 LineChart.label 绑定                   | `FIXED`    | `bindings.spec.ts`：标题从路径初始化和更新                                                                                                                  |
| P2 TextField ready 竞态                   | `FIXED`    | 绑定代次阻止旧 `componentOnReady` 注册 composition listener                                                                                                 |
| P2 Inspector 全局取消                     | `FIXED`    | 每个 Inspector 使用请求级 exec owner；精确取消自己的 id，旧 transport 才回退 `cancelLast`                                                                   |
| `pnpm --filter @zeus-web/genui test` 入口 | `FIXED`    | 改为从仓库根使用 Vitest project 配置，17/17 直接通过                                                                                                        |
| UI 包测试                                 | `VERIFIED` | 3 个文件、`17/17`                                                                                                                                           |
| UI 浏览器矩阵                             | `VERIFIED` | Chromium/Firefox/WebKit `15/15`；UI `58fc7db` 构建产物可打包                                                                                                |
| Terminal 定向测试                         | `VERIFIED` | 9 个文件、`73/73`，含新增请求级取消测试                                                                                                                     |
| macOS WKWebView 资源卡                    | `PARTIAL`  | clean `70004cf4` 上 `6/6`、`failures: []`；2 条既有声明缺口                                                                                                 |
| Windows WebView2                          | `NOT_RUN`  | 本机无桌面宿主，未触发 CI                                                                                                                                   |
| Linux WebKitGTK                           | `NOT_RUN`  | 本机无图形环境，未触发 CI                                                                                                                                   |
| 真实 LLM 闭环                             | `NOT_RUN`  | 无授权端点与脱敏 trace                                                                                                                                      |
| 真实桌面双主机切换/重连                   | `NOT_RUN`  | 本轮 macOS GUI 运行只有 1 个 sshd；owner/session generation 由单测覆盖，不外推为原生双主机验收                                                              |

本次 macOS 真实 sshd 回读为 `Collected`、采集时间 `2026/12/5 16:24:40`、
1 分钟负载 `4.67`、磁盘 `/` `5%`；屏幕证据见 Terminal
`e2e/gui/artifacts/e2e-04/screens/e2e-04-1796459080374.png`。这些修复仍只在
本地分支，没有远端 PR、npm 发布或 Tag。
