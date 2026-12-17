# Terminal 对话式 AI 侧栏

设计交接 · 2026-12-09 · Terminal 的桌面 AI 侧栏。宿主兼容性与交互样稿已在 macOS Tauri 窗口验证。DS 负责将对话投影接入既有模型、采集及审批路径。

用户在使用终端时，可以在右侧问一句话，展开助手调用的工具，读到可复制的结果，并引用这次采样继续追问。一次提问对应一条用户消息和一条助手消息。工具详情、过程卡和最终报告都归在这条助手消息下。普通文字回答可以只有一句。

终端光标后的命令建议另有一份评审稿，包含与右栏「起草命令」的分工、五项 ADR 和接受建议的接口草案。[终端输入预测设计](./terminal-input-prediction.md)

模型能力发现、思考等级、Agent Harness、工具步骤、A2UI 过程投影和最终报告的完整设计见[Terminal Agent Harness 与模型能力设计](./terminal-agent-harness-capabilities.md)。

## 在 Terminal 里试用

打开样稿工作树构建的 `src-tauri/target/debug/bundle/macos/Termius.app`。在一个终端标签页按 **⌘K → 打开 AI 助手**。英文界面的命令为 **Open the AI assistant**。若当前在连接列表，可以先从命令面板选择「新建本地终端」。

1. 在右栏点「查看资源」。输入框固定在底部，读数在助手消息的 A2UI 过程卡中原位更新。
2. 展开「工具调用」，查看工具名、参数、目标、耗时和返回摘要。完成后，同一条回答里有只读报告。「复制」可导出 Markdown、纯文本，或仅复制回答。
3. 点「追问」，确认输入框上方所引用的采样，再发送「刚才还剩多少磁盘空间？」。「重新采集」会新增一轮；再次采集后可问「和上次比呢？」。顶部「报告」可回读各轮结果。
4. 「更多操作 → 现有工具」进入 Terminal 原有的 AI 内容；「返回对话」回到该标签页的历史。打开片段面板会替换这个槽位。关闭右栏后可继续在左侧终端输入。

终端画布、标签页、命令面板、布局、主题和 GenUI 渲染器均来自 Terminal。样稿读数和回复来自标明「本地回放 · demo-linux」的示例。左侧是实际终端，右侧样例的「主机」字段始终标注其来源。

![macOS Terminal 的本地终端与原有右栏。右侧显示同一轮的工具详情、报告和输入框](./preview.png)

![相同侧栏在 800 px 的深色工作台中使用 Terminal 原生覆盖布局](./narrow-dark.png)

### 运行与源码

样稿在 Terminal 的本地分支 `codex/terminal-ai-dock-prototype`。提交 `fba43a012f5d` 基于 `dbc677a4` 加入右栏交互，`ac6d71b613a8` 将首次启动的工作台和终端配色设为亮色。已有配置优先使用保存的外观。文末宿主兼容性记录对应前一个提交。使用仓库指定的 Node 24.16.x 和 pnpm 10.34.x，从这个工作树根目录启动已构建的样稿。

亮色提交已用 macOS Tauri 测试构建和隔离配置复核。首次打开「设置 → 外观」选中亮色。分别保存深色、跟随系统并重启后，应用恢复各自选择。另一个空白配置从命令面板新建本地终端，画布背景为 `#ffffff`。打开 AI 助手并显示回放报告后，右栏实测 300 px，左侧 xterm 节点身份保持一致。

```sh
open src-tauri/target/debug/bundle/macos/Termius.app
```

需要修改样稿时，运行开发窗口或重新构建应用。

```sh
pnpm exec tauri dev --config src-tauri/tauri.dock-preview.conf.json
pnpm exec tauri build --debug --bundles app --config src-tauri/tauri.dock-preview.conf.json
```

`src-tauri/tauri.dock-preview.conf.json` 选择 Vite 的 `dock-preview` 模式及专用应用标识 `com.baicie.termius.dock-preview`。`packages/frontend/src/layout/ai-dock-entry.tsx` 在这个模式加载 `features/ai/dock-preview/panel.tsx`。本地会话回放在 `replay.ts`，工具和回答在 `message.tsx`，实际的 `createGenUiController` 挂载与释放在 `sample-card.tsx`。普通构建继续走原有 `AiDock`。

## 与现有工作台的契约

```text
MainLayoutContent · /terminal
├── TerminalByUrl → TerminalWorkbench → 活动标签页的 xterm 和 PTY
└── RightPanel · useRightPanelStore 的唯一右栏
    ├── ai → AiDockEntry → 对话 / 当前标签页的报告 / 原有 AI 工具
    └── sftp、inspector、snippets 各自使用同一个槽位
```

| 产品条件                      | 接入约定                                                                                                                                                                                               |
| ----------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 窗口宽度或终端字体变化        | 读取现有 `usePanelLayout` 决策。`column` 和 `overlay` 都使用 `DOCK_WIDTH = 300`。预算依据 shell 实测宽度、终端字符宽度、左栏和活动列数。覆盖态复用外层的关闭按钮。移动端和非终端路由沿用现有显示策略。 |
| 打开、关闭、切换占用者        | 维持 `setRightPanel('ai')` 入口。命令面板可用时把焦点交给对话输入。关闭后焦点回到当前可见的活动终端。切换占用者时优先让新面板接收焦点。侧栏挂卸载不动工作台或 PTY。                                    |
| 两个区域同时接收键盘          | 输入框内 Enter 发送、Shift+Enter 换行，组合输入期间 Enter 由输入法处理。复制按钮与选区只作用于当前轮。工具菜单及复制降级弹窗使用宿主已有控件。                                                         |
| 切 tab、同 tab 重连、转到设置 | 草稿及历史按终端标签页归属，采样按 owner 和连接代次归属。切走时取消活动请求。重开同一标签可读历史，退出、重连、晚到响应的处理见下文。                                                                  |
| 深浅主题和语言                | 使用 Terminal 的背景、文字、边框、焦点和浮层令牌，跟随现有 i18n。卡片继承所在消息的主题。例示主机与实际标签名分开显示。                                                                                |

## 现状与改动位置

依据 Terminal [main@dbc677a4](https://github.com/baicie/terminal/tree/dbc677a4aef1fe0c86922095b5c1e0a1f954d6fc)、[Zeus UI@75404a07](https://github.com/baicie/zeus-ui/tree/75404a070dd8bf1f1396b43667d7441562ce6d87) 及 [上一阶段设计](../live-genui-next-phase-2026-12-08.md)。Terminal #237 已合入。该基线已经订阅 backend session 的变更，`RightPanel` 也已经稳定化活动会话读取回调。接入对话时应保留这两处行为。

| 入口                                                                       | 当前行为                                               | DS 改动                                                                                              |
| -------------------------------------------------------------------------- | ------------------------------------------------------ | ---------------------------------------------------------------------------------------------------- |
| `packages/frontend/src/layout/ai-dock-view.tsx`、`ai-dock-review-area.tsx` | 操作选择、资源入口、本地诊断和当前回答从上到下并列     | 在 `RightPanel` 的 `ai` 分支管理会话视图。正文呈现消息列表，底部常驻输入。模型与上下文放在输入框附近 |
| `features/ai/ai-runner.ts`、`ai-runner-tool.ts`                            | 一个活动运行，含首轮、固定资源工具、解释轮及取消       | 继续拥有活动执行。将可展示的事件送到所属轮次。会话记录可容纳多个已结束运行                           |
| `features/genui/live-trace.ts`、`live-resource.ts`                         | trace 至多 200 个事件。一个活动 surface 和一个最新结果 | 在产生事件的同一处传递类型化通知。成功采样经 owner 检查后复制一份只读数据给报告                      |
| `features/genui/server-resource.ts`、`diagnostic-surface.ts`               | 已有可信组件模板及从采样数据生成展示字段的函数         | 同一模板支持进行中和历史报告两种模式。报告模板省去刷新、执行等动作                                   |
| `src-tauri/src/ai/prompt.rs`、`ai/mod.rs`、`transport.rs`                  | 五种固定动作，发送本轮文本及可选的有界工具结果         | 新增通用对话动作和有界多轮输入。沿用凭据、目标验证、严格工具检查和取消                               |
| `layout/ai-dock-result.tsx`                                                | 复制当前 `run.text`，命令草稿可存片段                  | 文本回答保留复制。诊断报告提供 Markdown、纯文本。命令草稿仍走原有保存入口                            |

上表的 `features/`、`layout/` 均相对于 Terminal 的 `packages/frontend/src/`。Core 与 UI 公共 API 可以直接沿用。进程和日志继续由用户从本地主机工具入口主动采集，现有模型工具表只提供 `inspect_server_resource({})`。

**为什么现在看起来像表单。** `AiDock` 把 `runner.current()` 镜像为一个 React 状态，资源入口和当前输出各占一块。下一次运行替换这个状态。`AiDockResult` 把 `run.text` 放入独立滚动的 `<pre>`。Rust 又只装配本轮文本和可选的工具结果。接入对话时，旧回答需要稳定的归属，每次调用要落到对应消息，下一次模型请求也要能带上选定的历史。[当前 Dock](https://github.com/baicie/terminal/blob/dbc677a4aef1fe0c86922095b5c1e0a1f954d6fc/packages/frontend/src/layout/ai-dock-view.tsx) · [输出组件](https://github.com/baicie/terminal/blob/dbc677a4aef1fe0c86922095b5c1e0a1f954d6fc/packages/frontend/src/layout/ai-dock-result.tsx) · [模型消息组装](https://github.com/baicie/terminal/blob/dbc677a4aef1fe0c86922095b5c1e0a1f954d6fc/src-tauri/src/ai/prompt.rs)

**DS 可以直接用的界面件。** Terminal 前端已经钉住 rc.12 的 `@zeus-web/ai-core`、`ai-primitives` 与 `genui`。以 `Message`、`ContentPart` 和 `ToolInvocation` 投影消息、证据引用和工具执行。已有 `createTimelineController` 可处理贴底与回读，`getTimelineParts`、`getMessageParts`、`getToolInvocationParts` 可为 React 宿主提供焦点、复制、详情展开和无障碍属性。React 侧绑定返回的中立事件，执行继续由同一个 `AiRunner` 持有。终端的 owner、采样 revision 和审批属于宿主。[Terminal 已消费的制品](https://github.com/baicie/terminal/blob/dbc677a4aef1fe0c86922095b5c1e0a1f954d6fc/packages/frontend/package.json) · [消息类型](https://github.com/baicie/zeus-ui/blob/75404a070dd8bf1f1396b43667d7441562ce6d87/packages/ai-core/src/domain/types.ts) · [时间线与复制](https://github.com/baicie/zeus-ui/blob/75404a070dd8bf1f1396b43667d7441562ce6d87/packages/ai-primitives/src/conversation.ts) · [工具详情](https://github.com/baicie/zeus-ui/blob/75404a070dd8bf1f1396b43667d7441562ce6d87/packages/ai-primitives/src/agent.ts)

**两处现有文案需要一起对齐。** `cmdPalette.openAiDockDesc` 现在写「针对选中文本提问」，正式接入时改为「在当前终端中对话」，并同步三种语言。`components/activity-rail/index.tsx` 用 `rightPanel !== 'none'` 点亮标成 SFTP 的按钮；打开 AI 后辅助功能会读出「SFTP，已按下」。保留该按钮现有的右栏开合语义，把运行时提示和无障碍名称写成实际动作，例如关栏时「打开 SFTP」、AI 已打开时「关闭 AI 助手」。两项均在 DS 的第一个切片核验。[命令面板文案](https://github.com/baicie/terminal/blob/dbc677a4aef1fe0c86922095b5c1e0a1f954d6fc/packages/frontend/src/locales/cn/cmdPalette.ts) · [活动栏按钮](https://github.com/baicie/terminal/blob/dbc677a4aef1fe0c86922095b5c1e0a1f954d6fc/packages/frontend/src/components/activity-rail/index.tsx)

## 一轮对话的产品行为

| 时点             | 用户看到的内容                                                                                                           | 可执行的操作                                                                 |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------- |
| 刚打开           | 当前会话、主机名、消息列表和底部输入。空态提供「检查主机资源」等少量可发送示例                                           | 写自然语言。可附加已选终端文本，或移除待发送上下文                           |
| 发送后           | 固定用户原话，在其下建立助手消息。收到文本增量即可原地显示                                                               | 停止。滚动回读旧回答。用户主动向上滚动时保留阅读位置                         |
| 模型请求工具     | 显示「读取服务器资源」和状态。展开可看工具名、空参数、主机显示名、时间和结果摘要。SSH 采样和卡片渲染是该调用下的宿主步骤 | 查看、折叠。调用次数只计算模型实际请求的工具                                 |
| 采样成功         | 助手消息内出现 A2UI 过程卡。只显示已采到的值，缺失字段显示「未采集」                                                     | 可在解释生成时检查过程。局部更新保留展开状态、焦点和 DOM 身份                |
| 解释结束         | 助手给结论、支撑它的读数和采集时间。最终报告引用本轮已冻结的快照。工具详情默认收起，用户已手动展开的详情保持展开         | 复制报告、复制回答、引用本轮追问或重新采集                                   |
| 纯文本追问       | 如「刚才还剩多少空间」，显示所引用的采样时间。若证据不足，应明确缺少什么数据                                             | 继续追问或重新采集。只有实际启动采集时才显示新工具调用                       |
| 停止、失败或重连 | 在对应助手消息内标出「已停止」「采集失败」或「连接已变更」。已获结果可见，尚未验证的结论不晋升为完成报告                 | 保留草稿和可复制的部分文本。重试创建新轮次并引用原问题。重连前的快照保持只读 |

**首版会话规则。** 默认以当前窗口、标签页和 SSH 连接代次隔离。关闭侧栏中止活动请求，重新打开可读同一次应用运行内的历史。切换标签页显示各自历史，重连后旧轮次标注原连接并停止接收事件。清空会话只处理本地对话。默认内存保留，退出应用清除。建议每会话保留最近 50 个已结束轮次，达到上限从最旧轮次释放快照和渲染器，活动轮和当前引用直到解引用才释放。

**300 px 内的内容排布。** 顶栏提供会话菜单和关闭；下一行在对话与报告间切换，并显示当前标签。正文是唯一可滚动的消息列表，底部输入常驻。工具详情在所属回答下展开，窄栏中的长工具名可断行，按钮可换行。正在贴底时跟随流式文本，用户向上回读后保留阅读位置。状态播报以阶段为单位。按 Tab 可操作工具详情、复制、停止和重试。

**发送时的可见上下文。** 默认为当前问题和同连接内可移除的历史摘要。输入框下方显示模型目的地，有历史时显示「带入前 N 轮」。点开可以看本次实际发送的内容。终端选区、引用的报告和当前主机的只读采样分别作为可移除附件。常规提问由一次「发送」确认已展示的目的地和范围。从终端引入新内容时沿用现有预览与编辑。样稿的报告引用与移除可以操作，真实模型配置及审批交由 Terminal 接入。

## 核心 ADR

| 决策                        | 采用的方案及原因                                                                                                             | 代价和取舍                                                                                        |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------- |
| ADR-00 · 侧栏归属           | 对话占用现有 `RightPanel` 的 `ai` 分支，继续由 `usePanelLayout` 决定分栏或覆盖。`TerminalByUrl` 是同层兄弟。                 | 用户可以一边看终端一边问答。对话、报告和菜单需适配 300 px 的空间，采样与历史按活动终端隔离。      |
| ADR-01 · 会话与执行         | 以 `turnId` 作为用户消息、助手输出、工具步骤和报告的共同归属。`AiRunner` 继续负责一个活动请求                                | 需要将增量按运行身份路由。直接反复渲染 `runner.current()` 会覆盖前一轮                            |
| ADR-02 · 工具详情           | 同一处产生结构化的可见事件和技术 trace。展示工具名、许可范围、开始/结束、耗时、返回摘要。内部推理无展示字段                  | 当前 trace 是有界调试缓冲区。新增订阅或显式回调可避免轮询、漏帧和旧事件串入历史                   |
| ADR-03 · A2UI 双用途        | 过程使用一个活动 controller。报告持有不可变快照，需要展示时用相同投影创建独立、只读的 surface                                | 过程、报告和不同轮次各有 surface ID。折叠/卸载时释放 DOM，重新展开从快照恢复，不再次采样          |
| ADR-04 · 多轮与授权         | 通过预览后冻结的上下文传递有限历史。通用对话允许无工具回答。当前连接已获只读资源授权时才允许一次既有资源工具                 | Rust 需要识别新的 `chat` 请求并核验其上下文。切换模型目的地、发送范围或 SSH 连接都使相应批准失效  |
| ADR-05 · 报告导出           | 使用同一个报告值渲染 UI、生成纯文本和 Markdown。保留证据时间、单位、未知值及引用来源                                         | 不从 DOM 抓全文。复制失败提供可选中的文本并显示失败状态。历史报告可重画、可复制，不会随新采样变化 |
| ADR-06 · React 与 Zeus 分工 | React 管理 Terminal 会话壳和现有审批入口。Zeus 现有的消息、工具与时间线组件提供展示语义，GenUI controller 管理卡片内部的 DOM | 宿主只新增从运行事件到会话消息的投影。历史报告可按需挂载，沿用当前固定制品                        |

## 接口与生命周期草案

下面是 Terminal 应用内的草案。现有 `ResourceOwner`、`AiFailure`、`LiveTraceEvent`、`ProbeResult`、`DiagnosticSnapshot` 和 Zeus `GenUiController` 可直接导入。

```ts
import type { ToolInvocation } from '@zeus-web/ai-core'

type TurnStatus =
  | 'pending'
  | 'awaiting-approval'
  | 'reading'
  | 'answering'
  | 'done'
  | 'stopped'
  | 'failed'
type ToolStep = {
  invocation: ToolInvocation
  startedAt: number
  finishedAt?: number
  events: ReadonlyArray<{
    kind: 'owner' | 'probe-start' | 'sample' | 'render'
    at: number
  }>
}
type ResourceEvidence = {
  digest: string
  revision: number
  owner: Readonly<ResourceOwner>
  sample: Readonly<ProbeResult>
}
type Turn = {
  id: string
  runId: string
  owner: Readonly<ResourceOwner> | null
  userText: string
  answer: string
  status: TurnStatus
  steps: ToolStep[]
  references: string[]
  report?: Readonly<{
    answer: string
    evidence: ResourceEvidence
    hostLabel: string
  }>
  failure?: AiFailure
  stopReason?: 'user-stop' | 'connection-changed' | 'dock-closed'
}
```

1. 发送时建立一个 `turnId`，锁定运行 ID、批准范围及 owner。运行中只更新该轮。一条工具请求以 `(runId, toolCallId)` 去重。首轮请求、SSH 开始、采样返回、渲染成功和解释返回分别对应不同的可见状态。
2. 在现有 owner/revision 校验成功处产生证据。`surface.commit.schemaValid` 报告提交回调结果。卡片成功挂载并接受同一 revision 的数据后才记录「卡片已渲染」。折叠时可以先记「已取得读数」。组件失败时显示有界文本读数并保留渲染错误。步骤耗时用同一单调时钟的开始/结束之差，墙钟记录采样时间。
3. 报告从本轮已接受的快照深复制出字段，在完成时封存。正文引用的值和单位与快照一致。若模型给出的数值无法由采样支撑，优先保留宿主生成的数据区。模型解释与测量值清楚分开。尚无解释或没有成功采样时只提供部分结果。
4. 历史报告不走 `registerLiveSurface`。现有实现只登记一个活动 surface，重复登记会清理前一个。报告使用消息内独立实例，拥有自己的卸载函数，报告 ID 例如 `report-<turnId>-<revision>`。相同数据同时出现在两个位置时创建两个 DOM 宿主。

**折叠详情时保护正在采集的请求。** 现有工具先调用 `readSurface(surfaceId)`，找不到活动注册就返回 `surface-unavailable`。DS 在允许资源工具的轮次发出首轮模型请求前，先以 `autoRefresh: false` 挂载并登记活动宿主。沿用 `liveSurfaceId(owner)`，用 `turnId/runId` 记录它属于哪轮。等待工具及解释期间，折叠卡片或切去「报告」只改变呈现，保留这只活动宿主。等待挂载的轮次可停止，挂载失败显示重试。收起已完成轮次即可释放它的视图，重新展开从冻结快照恢复。若一次采样因 owner 失效被拒，丢弃该结果。仅在宿主已接受读数而展示失败时提供文本降级。当前样稿使用内存采样，可在卸载渲染实例后由快照重建；真实采样需要遵循上述活动宿主的生命周期。[资源工具前置条件](https://github.com/baicie/terminal/blob/dbc677a4aef1fe0c86922095b5c1e0a1f954d6fc/packages/frontend/src/features/genui/resource-tool.ts) · [现有注册与卸载](https://github.com/baicie/terminal/blob/dbc677a4aef1fe0c86922095b5c1e0a1f954d6fc/packages/frontend/src/features/genui/LiveResourcePanel.tsx)

```ts
// 主机提供不可变副本。卸载按钮、切换视图均可重复触发释放函数。
function mountReport(
  container: HTMLElement,
  report: ResourceEvidence,
  turnId: string,
) {
  const controller = createGenUiController()
  const surfaceId = `report-${turnId}-${report.revision}`
  const created = controller.createSurface(
    readonlyResourceSurface(surfaceId, report.sample),
  )
  const mounted = created.ok ? controller.mount(surfaceId, container) : created
  if (!mounted.ok) {
    controller.dispose()
    renderTextEvidence(container, report.sample, mounted.error)
    return () => container.replaceChildren()
  }
  let closed = false
  return () => {
    if (closed) return
    closed = true
    mounted.value()
    controller.dispose()
  }
}
```

`readonlyResourceSurface` 和 `renderTextEvidence` 为拟加的宿主投影。只读模板从已有资源字段生成，去掉动作节点。过程卡沿用已有的 `updateData` 和 owner 校验。复制按钮读取报告值，剪贴板写入成功后显示「已复制」。新采样另开一轮，复用历史数据的追问则保留原始时间和 digest。

**读数的口径。** 当前 `InspectorMetrics` 有磁盘和内存的 used/total，CPU 和负载均可为 null。显示百分比时复用现有格式化函数，保留零，缺值显示「未采集」。样稿的数据表给出了根分区可用空间。接入真实平台时，若只有 total 和 used，差值应标明「推算未用量」，回答普通用户实际可写的空间须有可用量字段或说明该值尚未采集。跨采样比较按同主机、同连接及同一字段口径选取两个快照，列出两个采样时间。过 TTL 的历史报告仍可读，时间戳取原始 observedAt。[Inspector 数据类型](https://github.com/baicie/terminal/blob/dbc677a4aef1fe0c86922095b5c1e0a1f954d6fc/packages/frontend/src/features/inspector/server-inspector.ts)

**走通事件的最小改动。** 在发起本轮时将下列闭包传给 runner 的展示订阅。runner 保留唯一的网络和取消入口。闭包使用本轮的 `runId` 对应已有的 `requestId`，映射由运行开始处一次建立。下列 `ConversationProjection` 为待实现的消息索引。其 `replaceEvidence` 只通知有变化的那一轮。

```ts
function acceptSample(
  thread: ConversationProjection,
  atStart: { turnId: string; runId: string; firstRequestId: string },
  identity: RequestIdentity,
  sample: ProbeResult,
) {
  const turn = thread.activeTurn()
  if (
    !turn?.owner ||
    turn.id !== atStart.turnId ||
    turn.runId !== atStart.runId
  )
    return
  if (
    identity.requestId !== atStart.firstRequestId ||
    !sameOwner(identity.owner, turn.owner)
  )
    return
  if (
    identity.surfaceId !== thread.activeSurfaceId ||
    identity.revision <= thread.lastAcceptedRevision
  )
    return
  // 同步推进 revision 与证据。重复或迟到事件无需重新绘制。
  thread.replaceEvidence(turn.id, {
    digest: identity.snapshotDigest,
    revision: identity.revision,
    owner: { ...identity.owner },
    sample: structuredClone(sample),
  })
}
```

该示意用于首次模型采样。在运行开始时按本轮绑定的 surface 重置 revision 基线，允许首个有效 revision。用户发起的「重新采集」建立新的 turn 和 request 绑定。关闭侧栏、同 tab 重连或切换主机，先使发送资格失效，再走现有取消，最后用 runId 比对释放。文字增量与取消、失败的终态也绑定同一 runId。已结束轮次只接受界面操作，如展开或复制。

## 正式接入多轮请求

现有 Rust `build_messages_with_tool_result` 只收到本轮文本和可选工具结果。只在 React 列出旧气泡不足以让模型理解「刚才」。建议首版让 `chat` 将以下结构序列化为一个确定的 UTF-8 字符串，放入现有 `ApprovedContext.text`。前端预览、哈希批准、IPC 和 Rust 重验针对完全相同的字节。解析通过后才装配模型消息。

```ts
type ChatInputV1 = {
  v: 1
  question: string
  history: ReadonlyArray<{ user: string; assistant: string }>
  evidence: ReadonlyArray<{
    reportTurnId: string
    snapshotDigest: string
    observedAt: string
    readings: string[]
  }>
  selectedText?: string
  resourceScope: 'text-only' | 'current-connection-readonly'
}
```

- 建议默认带入同一会话最多四个已结束问答对，历史和引用合计最多 8 KiB UTF-8，超限按整轮从旧到新移除。当前问题、用户显式引用及选区优先。必选项仍超限时提示缩短并保留草稿。完整已批准的 `context.text` 沿用现有 64 KiB 上限。显示本次引用来源，用户可移除选区、引用或历史。
- 普通问答按需引用一份快照，比较可引用两份。宿主生成 `readings`，并在发送前展示报告及采样时间。移除引用后同时去掉本轮历史里同一来源的读数。若旧问答无法无损剥离这些读数，从本次发送中排除对应整轮。
- Rust 以固定字段和字节预算解析，拒绝未知角色。system 指令、工具名单、目标连接和实际命令由宿主决定。历史 assistant 文本仅为上下文。工具输出仅包含经过批准和投影的有界结果。凭据保留在现有 vault。原始 SSH 输出、整屏终端文本和整份 trace 不自动进入模型请求。
- 未附加 SSH 只读范围时，`chat` 可解释已有报告和回答一般问题。需要新数据时呈现「读取当前主机」的明确操作。用户主动开启只读范围后，首轮可提供现有零参数工具。解释轮始终关闭工具。DS 同时更新 Rust action/phase 校验、前端 capability、摘要预览和两端契约测试，现有其他动作按原有规则处理。
- 宿主从已批准的结构中读取 scope 并比对运行开始时的连接。`question`、历史消息和卡片数据都是内容。首轮合法文本完成即结束本轮。若收到工具请求，先完整验证单个调用，再发起采样。解释轮沿用有界工具结果及现有 4 KiB 上限。切换 profile、修改待发内容或切换 backend session 后重新计算批准摘要。
- `correlationId` 用于追踪。提交条件使用 `turnId/runId` 和活动 owner。迟到文本、迟到工具结果和旧 timer 均按运行身份丢弃。连接失效后可查看旧报告，新请求在新连接上重新绑定。报告中的主机显示名、采样时间和来源在冻结后不可重写。

## DS 实施切片及通过条件

| 顺序 | 实施内容                                                                                           | 可以交付的结果                                                                                                      |
| ---- | -------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------- |
| 1    | 将样稿中的消息视图接进既有 `AiDock`，复用 runner、模型设置、上下文审批、手动诊断和命令面板入口     | 连发两轮，旧的用户消息和回答仍可读。工具以外的普通回答可流式输出并复制。草稿命令仍能存为片段                        |
| 2    | 在既有运行与工具事件入口接入按轮订阅，展示有状态的可展开时间线。首版新增 `chat` 及批准过的有界历史 | 用户追问能引用上一轮。新采样产生一次工具调用，文本追问为零次。停止/超时/失败/重试均有终态                           |
| 3    | 嵌入过程 surface，完成时生成报告值，接入只读报告和双格式复制                                       | 过程中指标原位显示。复制报告里的值、单位、时间与所看卡片相同。第三轮刷新后第一轮报告逐字不变                        |
| 4    | 在已有 GUI 用例扩展该路径，补 300 px、IME、无模型配置、重连、剪贴板拒绝和挂载错误                  | 实际 Terminal 中完成问答、工具检查、复制、追问。保留本地进程/日志入口，关闭时终端可交互。原生结果按实际运行平台记录 |

从 Terminal 仓库运行相关检查。新增的会话投影和剪贴板测试随所在目录一起执行。

```sh
pnpm --filter @terminal/frontend exec vitest run src/features/ai src/features/genui src/layout/ai-dock-view.test.tsx
pnpm typecheck
cargo test --manifest-path src-tauri/Cargo.toml --features ai ai::
pnpm dev
```

交互验收应分别记录普通文字追问、用户许可的真实只读工具、报告复制和断开/重连。运行真实模型时沿用已有 `e2e-13` 的隔离 profile 与凭据流程，模型无凭据时记录环境缺口。原型的工具计时、回复和读数属于本地回放，交接时单列为交互验证。

## 本次样稿验证

本轮在 macOS arm64 的真实 Tauri/WKWebView 中，从命令面板打开右侧 `ai` 槽位，并使用本地 PTY 输入验证。下表区分宿主真实行为与示例数据。

| 操作         | 实际观察                                                                                                                                                                                      |
| ------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 宽窄窗口     | 1440、1024 CSS px 时为 `column`，800 CSS px 时为 `overlay`。三种宽度下右栏外框均为 300 px，消息区无横向溢出，左侧为同一个 xterm 节点。数值为本机字体和面板组合的测量值。                      |
| 消息和卡片   | 「查看资源」使同一个 Zeus Metric DOM 节点更新到 68%。完成报告显示 26 GiB；引用报告追问得到同一值，追问的消息没有工具步骤。第二次采样的报告显示 25 GiB。停止后回放定时器没有产生完成报告。     |
| 复制和回读   | 两种格式通过 WKWebView 写入 macOS 剪贴板并读回，校验了采样时间、来源和可用量。第二次采样后，第一轮导出的 Markdown 仍逐字一致。                                                                |
| 产品槽位     | 在「更多操作」打开原 AI 工具并返回可以看到原对话。由命令面板改开片段再重开 AI，右栏始终只有一个实例，历史报告仍可读。                                                                         |
| 焦点和标签页 | 从命令面板打开后焦点在消息输入框。分栏和覆盖两种方式关闭后焦点均回到活动终端。分栏关闭后在同一个本地 PTY 输入并读取到新的命令输出。新建第二个真实本地标签页看到空对话，切回第一个可见原报告。 |
| 主题与覆盖层 | 在产品「设置 → 外观」保存深色主题后，800 px 窗口使用同一个深色侧栏，消息区无横向溢出，覆盖层仅一个可见的关闭按钮。                                                                            |
| 默认构建     | 普通 Vite 产物的 JS 中没有 `data-conversation-preview`、样稿消息入口或样稿动态导入。`dock-preview` 构建包含样稿模块。                                                                         |

右栏状态、会话及布局相关套件 6 个文件、73 项测试通过。Terminal 前端 `typecheck`、`lint` 和 `check:source-size` 通过。交付的普通 macOS 应用也已从 `⌘K` 打开，确认 `tauri://localhost/terminal` 的终端输入、右栏工具详情、报告和复制入口同时可访问。正式接线时，DS 在最新 Terminal 基线上用真实模型、多轮批准上下文和授权 SSH 重跑交互；Windows/Linux 原生侧栏、系统输入法中的候选词确认和剪贴板拒绝降级也需在相应环境实测。
