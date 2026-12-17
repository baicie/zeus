# Zeus 真实模型驱动 GenUI 资源诊断设计

版本：2026-12-07（UTC+8）\
状态：设计交付，供 DS 实施\
范围：`terminal`、`zeus-ui`，复用已发布的 `zeus` Core 运行时和既有 AI transport\
前置版本：Core `0.2.0-rc.11`，UI `0.2.0-rc.12`，Terminal 已固定消费 UI `rc.12` 制品

## 1. 目标和当前事实

### 1.1 目标

把 Terminal AI Dock 当前的“本地工具结果 · 服务器资源”卡片推进为第一个真实模型驱动的 GenUI 纵向切片：

```text
用户自然语言
  -> Rust AI transport
  -> 模型选择 inspect_server_resource
  -> Terminal 宿主绑定当前 SSH owner
  -> 现有 Inspector probe
  -> 结构化 ResourceSnapshot
  -> 宿主生成已校验的 GenUI surface
  -> native WebView 渲染
  -> 用户刷新
  -> 同一 owner 的第二次真实 probe
```

模型只选择受控工具。主机、session、权限、命令、超时和 surface 生命周期由宿主控制。首个切片由宿主根据真实 snapshot 生成资源卡 surface，模型可生成解释性文本，但不能直接注入任意 A2UI、HTML、JavaScript 或 SSH 命令。

### 1.2 已观察的仓库事实

| 位置                                                                        | 当前能力                                                                                 | 本设计的复用方式                                         |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------- |
| `terminal/packages/frontend/src/features/ai/ai-ipc.ts`                      | Rust `ai_generate`、`ai_cancel`、流式事件和 request id                                   | 保持密钥不进入 WebView，沿用审批、超时和取消             |
| `terminal/src-tauri/src/ai/prompt.rs`                                       | 已有 `inspect_server_resource` 的零参数 tool 定义                                        | 增加严格参数校验，不新增第二个 tool schema               |
| `terminal/src-tauri/src/ai/transport.rs`                                    | 已能解析非流式和 SSE tool call，并发回 `toolCall`                                        | 保持 provider transport，只把不合法参数判为拒绝          |
| `terminal/packages/frontend/src/features/ai/ai-runner-tool.ts`              | 已有两阶段 tool turn，第一阶段选择工具，第二阶段带入 tool result                         | 扩展返回结构化 snapshot 和 trace，不使用 detached async  |
| `terminal/packages/frontend/src/features/ai/ai-runtime-deps.ts`             | 已有可选 `runResourceTool`                                                               | 将真实 Inspector executor 注入此依赖                     |
| `terminal/packages/frontend/src/features/genui/resource-card-controller.ts` | 已有 GenUI controller、surface、owner、probe 和 dispose                                  | 让 live model tool turn 复用该 controller                |
| `terminal/packages/frontend/src/features/genui/inspector-owner.ts`          | 已有 host/session/generation/request 隔离、single-flight 和 cancel                       | 不新增 owner store，只补充 surface 和 correlation 绑定   |
| `terminal/packages/frontend/src/features/inspector/inspector-probe.ts`      | 已有平台检测、固定命令、真实 SSH exec、取消和 provenance                                 | 工具只调用 `runInspectorProbe`，不执行任意模型命令       |
| `zeus-ui/packages/genui/src/controller.ts`                                  | 已有 `createSurface`、`mount`、`applyMessage`、`updateData`、`dispatchAction`、`dispose` | 继续使用官方 schema、catalog、limits 和稳定 component id |
| `zeus-ui/packages/genui/src/schema/`                                        | 已有固定 A2UI schema、Ajv standalone 和 catalog 校验                                     | 模型输出不绕过该校验链                                   |

### 1.3 当前尚未证明的能力

- 现有资源卡显示的是 `Local tool result`，不经过 LLM。
- 真实 provider tool call、真实 SSH probe、native surface commit 和 refresh 尚未由一个 correlation trace 贯穿证明。
- `ai-runner-tool.ts` 已有 tool turn，但仍以文本 `tool_result` 为主要接口，尚未把结构化 `ResourceSnapshot` 绑定到 GenUI surface。
- 真实模型凭据和真实 endpoint 只能在受保护环境运行。没有授权时，live 资格保持 `NOT_RUN`。

## 2. 发布策略调整后的边界

### 2.1 已放宽的要求

RC12 起，跨仓发布以不可变制品配对为准：

- Core 与 UI 不要求提交 SHA 逐字相同。
- Core 与 UI 不要求必须同一个 patch 版本。当前 Core 是 `rc.11`，UI 是 `rc.12`。
- UI 发布由 release tree、lockfile digest、tarball `sha256`、npm `dist.integrity` 和 provenance 绑定。
- Terminal 固定消费实际发布的 UI tarball，不要求重新建立 Core/UI 提交级 pairing。
- 旧式 pairing amendment、完整 Evidence Bundle 和与 Demo 无关的生产治理不再阻断普通 Demo 交付。

### 2.2 仍保留的最小约束

放宽的是跨仓提交对齐，以下约束仍然有效：

- 包版本和 tarball digest 必须可读回，不能覆盖同名版本。
- Terminal lockfile 和 vendor inventory 必须固定实际消费的制品。
- GenUI 消息必须经过官方 schema、catalog 和规模限制。
- 模型不能指定 host、session、命令、URL、权限或密钥。
- owner、generation、request id、surface id 和 revision 必须隔离。
- `cancel` 是 best-effort，旧结果必须在提交点被丢弃。
- 普通代码部署和 Demo 发布不能删除持久化数据或绕过既有安全检查。
- 真实模型、真实 SSH 和 native UI 的证据必须与 deterministic replay 分开记录。

本设计不修改 Core 发布契约，不新增发布平台，不要求重新发布 Core 或 UI 才能开始实现。

## 3. 范围和非目标

### 3.1 本阶段范围

1. 一个真实模型选择一个固定零参数资源工具。
2. 工具读取当前活动 Terminal tab 对应的 SSH session。
3. 复用现有 Inspector probe，生成真实 `ResourceSnapshot`。
4. 宿主把 snapshot 写入现有资源卡 surface。
5. 模型第二阶段收到脱敏、有限的工具结果并生成简短解释文本。
6. Refresh、切换 host、同 tab 重连、关闭 surface 都使用已有生命周期隔离。
7. 形成 deterministic、live provider、live SSH、native GUI 分层证据。

### 3.2 非目标

- 不允许模型执行任意 shell、文件写入、Docker 操作或进程终止。
- 不让模型选择其他 host 或横向发现主机。
- 不把 API key 读入 JavaScript。
- 不重新设计 A2UI schema、GenUI renderer、Inspector probe 或 Agent Harness。
- 不在 Core 中加入 AI provider、SSH 或 Terminal 业务逻辑。
- 不把所有模型文本都解析成任意组件树。
- 不因为本功能而升级 Core、UI 或 Terminal 版本。
- 不重新启用精确 Core/UI commit 对齐门禁。

## 4. 详细架构

### 4.1 跨仓边界

```text
zeus
  compiler / runtime / reactive engine / package release
       │ published immutable Core runtime artifacts
       ▼
zeus-ui
  A2UI schema / catalog / surface / binding / renderer
       │ UI rc.12 artifacts
       ▼
terminal
  Rust AI transport / vault / provider approval
  active tab + SSH session / Inspector probe
  owner lifecycle / GenUI surface adapter / native GUI
```

`zeus-ui` 只接受结构化消息和宿主传入的数据。`terminal` 负责模型调用、权限绑定、SSH probe 和 surface 生命周期。Core 不感知这些业务。

### 4.2 运行时对象

```text
LiveModelRun
  requestId
  correlationId
  owner = hostId + tabId + backendSessionId + generation
  surfaceId
  revision
  provider/model metadata

ResourceToolResult
  owner identity
  snapshot
  provenance
  toolCallId
  collectedAt

SurfaceCommit
  correlationId
  surfaceId
  revision
  schema/catalog validation result
  snapshotDigest
```

每个对象都需要携带来源。模型返回的自然语言不承担数据真实性，数值只来自 `ResourceSnapshot`。

### 4.3 两阶段模型流程

#### 第一阶段：工具选择

1. 用户在 AI Dock 输入“查看当前服务器资源”。
2. 现有 context review 和 approval 检查通过。
3. `AiRunner.start` 生成唯一 `requestId`，同时生成 `correlationId`。
4. Rust transport 发送固定 `inspect_server_resource` tool schema。
5. provider 返回 tool call。
6. Rust 只接受工具名称和空对象参数。其他名称或非空参数进入拒绝路径。
7. 前端 `generateWithToolTurn` 调用宿主注入的 `runResourceTool`。

#### Tool 执行

1. executor 读取当前活动 target。
2. executor 将 `hostId`、`sessionId`、`generation` 和 `requestId` 绑定到 owner。
3. executor 调用 `runInspectorProbe(tauriInspectorExec, ...)`。
4. `session_exec` 走独立 exec channel，不污染交互 terminal 的 output ACK。
5. probe 返回真实 snapshot、命令 provenance、平台和采集时间。
6. executor 在 surface 仍属于同一 owner 时提交数据，否则丢弃结果。

#### 第二阶段：模型解释

1. executor 将经过限制和脱敏的 snapshot 序列化为 `tool_result`。
2. Rust transport 在第二个 provider request 中继续持有 API key，WebView 只发送 `toolResult`。
3. 模型只能输出文本解释或固定的 `resource_summary` intent。
4. 文本显示在现有 AI Dock，结构化数值仍来自宿主 snapshot。
5. 第二阶段返回后关闭或完成当前 `LiveModelRun`，不清除已经提交的 surface。

### 4.4 Surface 策略

首版采用宿主拥有的固定资源卡模板：

- 模型决定是否调用资源工具。
- 宿主决定使用 `createServerResourceSurface`。
- `projectProbeResult` 将 snapshot 投影到既有 data model。
- `createGenUiController` 继续负责 schema、catalog、binding、action 和 dispose。
- 模型不能直接提交 `updateComponents`。

后续如果需要模型生成组件布局，必须增加独立的 `ResourceIntent` schema，并先做白名单映射，再调用 `applyMessage`。不得把模型原始 JSON 直接传入 renderer。

## 5. TypeScript 关键代码草案

以下代码是 DS 的实现锚点。名称必须映射现有文件，不能复制出第二套 runner、owner 或 surface controller。

### 5.1 身份和 snapshot 类型

```ts
export type Owner = Readonly<{
  hostId: string
  tabId: string
  backendSessionId: string
  generation: number
}>

export type RequestIdentity = Owner &
  Readonly<{
    requestId: string
    correlationId: string
    surfaceId: string
    revision: number
  }>

export type ResourceSnapshot = Readonly<{
  hostId: string
  sessionId: string
  platform: 'linux' | 'macos' | 'windows'
  observedAt: number
  metrics: Readonly<{
    memoryUsedBytes: number | null
    memoryTotalBytes: number | null
    diskUsedBytes: number | null
    diskTotalBytes: number | null
    cpuPercent: number | null
    load1: number | null
    uptimeSeconds: number | null
  }>
  source: readonly string[]
  metricSources: Readonly<Record<string, string>>
}>

export type ResourceToolResult =
  | {
      ok: true
      toolCallId: string
      identity: RequestIdentity
      snapshot: ResourceSnapshot
      snapshotDigest: string
    }
  | {
      ok: false
      toolCallId: string
      requestId: string
      code:
        | 'cancelled'
        | 'stale-owner'
        | 'disconnected'
        | 'timeout'
        | 'probe-failed'
      retryable: boolean
    }
```

`sessionId` 是现有 probe 返回的后台 session 身份。`tabId` 和 `backendSessionId` 从 Terminal 宿主状态读取，不能由模型提供。若当前代码没有独立 `tabId`，先复用现有 terminal tab identity 类型，不在工具层另造一个字符串来源。

### 5.2 接受条件

```ts
export type OwnerState = Readonly<{
  owner: Owner
  activeRequestId: string | null
  surfaceId: string
  revision: number
  surfaceAlive: boolean
}>

export function sameOwner(a: Owner, b: Owner): boolean {
  return (
    a.hostId === b.hostId &&
    a.tabId === b.tabId &&
    a.backendSessionId === b.backendSessionId &&
    a.generation === b.generation
  )
}

export function accepts(identity: RequestIdentity, state: OwnerState): boolean {
  return (
    state.surfaceAlive &&
    sameOwner(identity, state.owner) &&
    identity.surfaceId === state.surfaceId &&
    identity.requestId === state.activeRequestId &&
    identity.revision >= state.revision
  )
}
```

切换 host、断开、重连和 dispose 的顺序必须是：

```ts
function invalidateBeforeCancel(state: MutableOwnerState): void {
  const oldRequest = state.activeRequestId
  state.owner = { ...state.owner, generation: state.owner.generation + 1 }
  state.activeRequestId = null
  if (oldRequest !== null) void inspectorBridge.cancel?.(oldRequest)
}
```

先失效再取消。`AbortController` 只能减少工作，不能承担身份安全。

### 5.3 资源工具 executor

```ts
export interface LiveResourceToolDeps {
  readActiveOwner(): Owner | null
  readSurface(surfaceId: string): {
    alive: boolean
    revision: number
  } | null
  nextRequestId(): string
  nextCorrelationId(): string
  probe: (input: {
    hostId: string
    sessionId: string
    requestId: string
    signal: AbortSignal
  }) => Promise<
    | {
        ok: true
        result: ProbeResult
      }
    | {
        ok: false
        reason: string
      }
  >
  emitTrace(event: LiveGenUiTraceEvent): void
}

export function createLiveResourceTool(
  deps: LiveResourceToolDeps,
): AiRuntimeDeps['runResourceTool'] {
  return async ({ toolCallId, requestId }) => {
    const owner = deps.readActiveOwner()
    if (!owner) {
      return { ok: false, reason: 'No active SSH session.' }
    }

    const correlationId = deps.nextCorrelationId()
    const surfaceId = `terminal-resource-${owner.backendSessionId}`
    const revision = deps.readSurface(surfaceId)?.revision ?? 0
    const identity: RequestIdentity = {
      ...owner,
      requestId,
      correlationId,
      surfaceId,
      revision: revision + 1,
    }
    const controller = new AbortController()

    deps.emitTrace({
      type: 'tool.bound_owner',
      correlationId,
      requestId,
      toolCallId,
      owner,
    })

    const probe = await deps.probe({
      hostId: owner.hostId,
      sessionId: owner.backendSessionId,
      requestId,
      signal: controller.signal,
    })

    if (!probe.ok) {
      deps.emitTrace({
        type: 'ssh.probe.failed',
        correlationId,
        requestId,
        reason: probe.reason,
      })
      return { ok: false, reason: probe.reason }
    }

    const current = deps.readActiveOwner()
    const surface = deps.readSurface(surfaceId)
    const accepted =
      current !== null &&
      sameOwner(identity, current) &&
      surface?.alive === true &&
      identity.revision >= (surface.revision ?? 0)

    if (!accepted) {
      deps.emitTrace({
        type: 'result.dropped',
        correlationId,
        requestId,
        reason: 'stale-owner',
      })
      return { ok: false, reason: 'The active SSH session changed.' }
    }

    const snapshot = probe.result
    const snapshotDigest = await digestSnapshot(snapshot)
    deps.emitTrace({
      type: 'ssh.probe.result',
      correlationId,
      requestId,
      snapshotDigest,
      observedAt: snapshot.observedAt,
    })

    return {
      ok: true,
      text: serializeBoundedToolResult(snapshot),
      snapshot,
      identity,
      snapshotDigest,
    }
  }
}
```

现有 `ToolExecutionResult` 目前只定义 `text`。DS 应采取兼容扩展：保留 `text` 供第二次模型调用，增加可选 `snapshot`、`identity` 和 `trace` 字段。不要让第二阶段模型返回的文本覆盖 snapshot 数值。

### 5.4 Tool turn 与 surface 提交

```ts
export interface ToolTurnHandlers {
  apply(event: AiBackendEvent): void
  start(): void
  live(): boolean
  fail(failure: AiFailure): void
  commitResourceSurface(result: ResourceToolResult): void
}

export async function generateWithLiveResourceTool(
  request: GenerateInput,
  generate: Generate,
  runTool: LiveResourceTool,
  handlers: ToolTurnHandlers,
): Promise<ToolTurnResult> {
  let secondPass: Promise<void> | undefined
  let delegated = false

  const outcome = await generate(request, event => {
    if (event.type !== 'toolCall') {
      handlers.apply(event)
      return
    }
    if (event.name !== RESOURCE_TOOL_NAME) return
    delegated = true

    secondPass = runTool({
      toolCallId: event.id,
      requestId: request.requestId,
    }).then(async result => {
      if (!handlers.live()) return
      if (!result.ok) {
        handlers.fail({
          kind: 'bad-response',
          message: result.reason,
        })
        return
      }

      handlers.commitResourceSurface(result)
      handlers.start()
      const answer = await generate(
        {
          ...request,
          toolResult: result.text,
        },
        handlers.apply,
      )
      if (!answer.sent && answer.failure) handlers.fail(answer.failure)
    })

    void secondPass.catch(error => {
      if (handlers.live()) {
        handlers.fail({
          kind: 'bad-response',
          message: error instanceof Error ? error.message : String(error),
        })
      }
    })
  })

  if (secondPass) await secondPass
  return { delegated, outcome }
}
```

这里必须保留现有实现中“第二阶段 promise 被 await”的修复。`commitResourceSurface` 只接受已经验证 owner 的 snapshot。

### 5.5 Surface 提交

```ts
function commitResourceSurface(
  controller: GenUiController,
  surfaceId: string,
  result: ResourceToolResult & { ok: true },
  labels: ResourceLabels,
): Result<void> {
  const projected = projectProbeResult(result.snapshot, labels)
  const data = controller.updateData(surfaceId, '/readings', projected.readings)
  if (!data.ok) return data

  const status = controller.updateData(surfaceId, '/status', {
    ...projected.status,
    source: labels.source + ': live SSH probe',
    correlationId: result.identity.correlationId,
    snapshotDigest: result.snapshotDigest,
  })
  if (!status.ok) return status

  return succeed(undefined)
}
```

`correlationId` 和 digest 可以写入 trace 或调试属性，不应显示完整的敏感主机信息。surface 的用户可见内容仍由 labels 和 snapshot 决定。

### 5.6 结构化 intent 的后续扩展

如果后续允许模型选择布局，先定义宿主侧 schema：

```ts
type ResourceIntent = {
  kind: 'resource_summary'
  title?: string
  visibleMetrics: readonly ('memory' | 'disk' | 'load' | 'uptime')[]
  showRefresh: boolean
}

function mapIntentToSurface(intent: unknown): Result<ResourceSurfacePlan> {
  const parsed = parseResourceIntent(intent)
  if (!parsed.ok) return parsed
  return succeed({
    components: parsed.value.visibleMetrics,
    showRefresh: parsed.value.showRefresh,
    title: parsed.value.title ?? 'Server resources',
  })
}
```

不允许 `component`、`html`、`script`、`url` 或任意 JSON Pointer 进入该 intent。映射后仍使用 `createServerResourceSurface` 和 controller 的既有校验。

## 6. Rust 关键代码草案

### 6.1 严格验证 tool call 参数

当前 `transport::tool_call` 和 `streamed_tool_call` 已识别固定工具名，但模型传入的参数仍需在 host 侧明确拒绝。建议把解析结果改成带参数校验的类型：

```rust
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct ResourceToolCall {
    pub id: String,
}

pub fn resource_tool_call(payload: &serde_json::Value) -> Result<Option<ResourceToolCall>, AiFailure> {
    let Some(calls) = payload
        .get("choices")
        .and_then(|v| v.get(0))
        .and_then(|v| v.get("message"))
        .and_then(|v| v.get("tool_calls"))
        .and_then(serde_json::Value::as_array)
    else {
        return Ok(None)
    }

    let Some(call) = calls.first() else {
        return Ok(None)
    }
    let name = call
        .get("function")
        .and_then(|v| v.get("name"))
        .and_then(serde_json::Value::as_str)
        .unwrap_or_default()
    if name != RESOURCE_TOOL_NAME {
        return Err(AiFailure::new(AiFailureKind::BadResponse))
    }

    let arguments = call
        .get("function")
        .and_then(|v| v.get("arguments"))
        .and_then(serde_json::Value::as_str)
        .unwrap_or("{}")
    let parsed: serde_json::Value = serde_json::from_str(arguments)
        .map_err(|_| AiFailure::new(AiFailureKind::BadResponse))?
    if parsed != serde_json::json!({}) {
        return Err(AiFailure::new(AiFailureKind::BadResponse))
    }

    Ok(Some(ResourceToolCall {
        id: call
            .get("id")
            .and_then(serde_json::Value::as_str)
            .unwrap_or_default()
            .to_string(),
    }))
}
```

流式 tool call 在收集完整 delta 后使用同一校验函数。不能只检查名称，不能把未知工具当普通文本继续执行，也不能把模型参数转成 shell 命令。

### 6.2 Rust 事件信封

Rust 继续只负责 provider 网络和密钥边界。若需要关联 trace，增加脱敏事件字段，不把 snapshot 作为 secret 返回：

```rust
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct AiTraceContext {
    pub request_id: String,
    pub correlation_id: String,
    pub tool_call_id: Option<String>,
    pub model_id: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(tag = "type", rename_all = "camelCase")]
pub enum AiTraceEvent {
    ProviderToolCall { ctx: AiTraceContext, name: String },
    ProviderCompleted { ctx: AiTraceContext },
    ProviderFailed { ctx: AiTraceContext, kind: AiFailureKind },
}
```

`api_key`、endpoint、完整 prompt、SSH 地址和原始 provider body 不能进入 trace。完整 snapshot 由前端工具和 Inspector 侧受控保存，证据文件只保存 digest 和必要的脱敏字段。

### 6.3 现有 Rust transport 不应改动的部分

- `CancelFlag` 和 `ai_cancel` 仍按 request id 工作。
- API key 仍由 Rust vault 读取。
- endpoint 仍由 profile 重读和 policy 校验。
- `tool_result` 仍作为第二阶段输入，不能成为前端任意追加 provider message 的入口。
- SSE `[DONE]`、超时、`Incomplete` 和 response size limit 保持现有语义。

## 7. 生命周期和状态机

### 7.1 Live model run 状态

```text
idle
  -> approved
  -> requesting-tool
  -> tool-running
  -> surface-committed
  -> requesting-answer
  -> complete

任一阶段 -> cancelling -> cancelled
任一阶段 -> failed
host/session/generation 变化 -> stale -> drop result
```

`surface-committed` 不表示模型回答已经完成。模型第二阶段失败时，已经成功取得的资源卡可以保留并显示“说明生成失败”。

### 7.2 Host/session 切换

1. 读取活动 target。
2. 同步递增 owner generation。
3. 将旧 request 标记失效。
4. best-effort 调用 Inspector cancel 和 AI cancel。
5. 新 surface 使用新 `sessionId` 和新 `surfaceId`。
6. 所有 probe、tool result、model chunk 和 `finally` 在提交前检查 identity。

旧结果只能进入 `result.dropped` trace，不能更新新 surface 的 data model。

### 7.3 Refresh

- 同一 owner 只有一个 in-flight probe。
- 重复点击返回同一个 pending promise。
- refresh action 必须带当前 surface id、source component id、空 context 和新鲜 timestamp。
- 失败时保留上一个成功 snapshot，状态切换为 error/stale。
- 新 snapshot 提交时只更新绑定路径，保留 DOM 节点、焦点和用户输入。

### 7.4 Dispose

关闭 AI Dock、切换 host、卸载 React card 和 controller dispose 都必须：

- 标记 surface dead。
- 递增 generation。
- 清除 owner 的 active request。
- 取消自己的 AI run 和 probe。
- 清理 timeout、interval、event listener 和 GenUI controller。
- 不取消其他 tab 或其他 surface 的请求。

## 8. 安全模型

### 8.1 Provider 和 key

沿用 `src-tauri/src/ai` 的 Rust 边界。WebView 只接收 public profile、stream event、failure 和 tool result。禁止新增读取 secret 的 IPC。真实 endpoint 必须继续走既有 endpoint allowlist、approval snapshot、profile re-read 和 timeout。

### 8.2 Tool 权限

| 输入           | 来源                     | 模型可控           |
| -------------- | ------------------------ | ------------------ |
| tool name      | Rust 固定 registry       | 只能选择已注册名称 |
| tool arguments | provider                 | 必须为空对象       |
| hostId         | 当前活动 tab             | 否                 |
| sessionId      | Terminal session store   | 否                 |
| command        | Inspector probe registry | 否                 |
| timeout        | host policy              | 否                 |
| surfaceId      | host controller          | 否                 |
| API key        | Rust vault               | 否                 |

### 8.3 不可信内容

Terminal 输出、tool result 和模型文本都被视为不可信数据。传给模型的内容使用现有 delimiter scrubber。写入 GenUI 前必须是 JSON 值，并通过官方 schema、catalog 和 `GENUI_LIMITS`。Markdown 或文本渲染不得允许远程 HTML、脚本、任意图片 URL 或事件属性。

## 9. 错误和降级行为

| 错误                  | 用户可见行为       | Surface 行为             | 证据状态                     |
| --------------------- | ------------------ | ------------------------ | ---------------------------- |
| 无 active SSH session | 提示先连接主机     | 不创建 surface           | `NOT_RUN`                    |
| provider 未配置       | 保留手动资源卡入口 | 不触发 live model        | `NOT_RUN`                    |
| tool 参数非空         | 显示模型响应不可用 | 不执行 probe             | `FAIL`                       |
| host/session 已切换   | 不显示旧结果覆盖   | 丢弃旧结果，保留新 owner | `PASS` 若新 owner 成功       |
| probe timeout         | 显示可重试错误     | 保留 last success        | `PARTIAL`                    |
| provider 第二阶段失败 | 保留真实资源卡     | 只缺少解释文本           | surface `PASS`，model `FAIL` |
| schema/intent 无效    | 显示明确诊断       | 保留最后合法 surface     | `FAIL`                       |
| surface 已 dispose    | 静默丢弃迟到结果   | 不触碰 DOM               | `PASS` 若无泄漏              |

不得把失败转成空字符串后报告成功。不得因为 provider 返回 200 就把没有有效 tool call 的响应视为 live GenUI 成功。

## 10. 测试和真实验收矩阵

### 10.1 单元测试

| 层                | 必须覆盖                                                          |
| ----------------- | ----------------------------------------------------------------- |
| Rust prompt       | tool 名称、空参数 schema、非空参数拒绝、未知 tool 拒绝            |
| Rust transport    | 非流式 tool call、SSE tool call、未知 tool、取消、超时            |
| `ai-runner-tool`  | 两阶段 await、tool 失败、第二阶段失败、重复 tool call、取消       |
| `ai-runner`       | run id、session changed、late event、surface commit 仅一次        |
| `inspector-owner` | host switch、same-tab reconnect、single-flight、dispose、迟到结果 |
| resource executor | active owner 注入、snapshot digest、stale drop、probe failure     |
| GenUI surface     | schema、catalog、data binding、refresh action、dispose            |
| trace reducer     | 缺事件、source mismatch、secret unavailable、NOT_RUN 不得 PASS    |

### 10.2 浏览器和 deterministic

- `zeus-ui` GenUI package tests 继续使用官方 schema 和 limits。
- ai-showcase 只验证 renderer、组件、binding 和 host-owned sample。
- 50% → 63% 只标记为 synthetic replay，不得写入 live evidence。
- 运行 `pnpm check`、GenUI tests、AI runner tests 和 showcase e2e。

### 10.3 真实模型和 SSH

受保护 workflow 或本地授权环境执行以下顺序：

1. 配置已有 model profile，不输出 key。
2. 打开一个真实 SSH host 和 active tab。
3. 输入自然语言资源请求并完成现有 approval。
4. trace 中出现 provider tool call，工具名称为 `inspect_server_resource`。
5. trace 中出现与 active owner 匹配的 SSH probe。
6. surface 显示真实 `observedAt` 和真实 metrics。
7. 点击 refresh，出现第二次真实 probe 和新 revision。
8. 切换到 B host，再让 A 的延迟结果到达，B 不被覆盖。
9. 关闭 card，terminal canvas 和 SSH tab 继续工作。

没有模型授权时，执行步骤 2、5、6、7、8 的 deterministic/live SSH 版本，L03 标记 `NOT_RUN`。

### 10.4 三平台

| 平台             | 必测项                                          | 证据                     |
| ---------------- | ----------------------------------------------- | ------------------------ |
| macOS WKWebView  | live provider、真实 SSH、refresh、切换、dispose | native trace、截图、JSON |
| Windows WebView2 | 同上，使用 Windows runner 的真实 WebView        | runner artifact          |
| Linux WebKitGTK  | 同上，验证 reconnect readiness 和 reset         | runner artifact          |

既有 RC12 资源卡证据证明三平台 `e2e-12` 可运行，但 macOS CI 曾出现一次切回后 `Refresh failed · disconnected`。该问题作为本阶段 lifecycle 回归项继续跟踪，不能被发布对齐放宽掩盖。

## 11. Evidence JSON 和 reducer

### 11.1 Trace 事件

```ts
type LiveGenUiTraceEvent =
  | {
      type: 'provider.tool_call'
      correlationId: string
      requestId: string
      toolCallId: string
      name: string
      at: string
    }
  | {
      type: 'tool.bound_owner'
      correlationId: string
      requestId: string
      toolCallId: string
      owner: Owner
    }
  | {
      type: 'ssh.probe.start' | 'ssh.probe.result' | 'ssh.probe.failed'
      correlationId: string
      requestId: string
      snapshotDigest?: string
      observedAt?: number
      reason?: string
    }
  | {
      type: 'surface.commit'
      correlationId: string
      surfaceId: string
      revision: number
      snapshotDigest: string
      schemaValid: true
    }
  | {
      type: 'action.refresh'
      correlationId: string
      surfaceId: string
      requestId: string
    }
  | {
      type: 'result.dropped' | 'dispose'
      correlationId: string
      requestId?: string
      reason?: string
    }
```

### 11.2 Evidence record

```ts
type LiveEvidence = Readonly<{
  schema: 'zeus.live-genui.evidence/v1'
  candidate: {
    coreVersion: string
    uiVersion: string
    uiTreeSha: string
    uiLockSha256: string
    terminalSourceSha: string
    artifactManifestDigest: string
  }
  source: 'deterministic' | 'live-model' | 'live-ssh' | 'native-gui'
  platform: 'macos' | 'windows' | 'linux' | 'node' | 'rust'
  runId: string
  correlationIds: readonly string[]
  verdict: 'PASS' | 'FAIL' | 'PARTIAL' | 'NOT_RUN'
  assertions: readonly {
    id: string
    required: boolean
    passed: boolean
    detail?: string
  }[]
  artifacts: readonly {
    name: string
    sha256: string
    retention?: string
  }[]
}>
```

### 11.3 Fail-closed 规则

```ts
function reduceLiveQualification(
  evidence: readonly LiveEvidence[],
  required: readonly string[],
): 'PASS' | 'FAIL' | 'NOT_RUN' {
  const byId = new Map(evidence.map(item => [item.runId, item]))
  for (const runId of required) {
    const item = byId.get(runId)
    if (!item) return 'NOT_RUN'
    if (item.verdict === 'NOT_RUN') return 'NOT_RUN'
    if (item.verdict === 'FAIL' || item.verdict === 'PARTIAL') return 'FAIL'
    if (item.correlationIds.length === 0) return 'FAIL'
    if (
      item.assertions.some(assertion => assertion.required && !assertion.passed)
    ) {
      return 'FAIL'
    }
    if (item.artifacts.some(artifact => artifact.sha256.length !== 64)) {
      return 'FAIL'
    }
  }
  return 'PASS'
}
```

`NOT_RUN`、缺 correlation、缺 artifact、source mismatch、secret unavailable、helper throw 和缺 required assertion 都不能自动变成 PASS。普通 Demo 发布可以不执行 live-model gate，但报告中要明确该 gate 未运行。

## 12. ADR

### ADR-LG-001：发布按不可变制品配对，不按跨仓提交 SHA 对齐

**Context**：Core `rc.11`、UI `rc.12` 可以独立发布。UI squash 会改变 commit identity，精确 SHA 对齐会阻断可用制品交付。\
**Decision**：以 release tree、lockfile digest、tarball SHA-256、npm SRI、provenance 和 Terminal inventory 配对。\
**Consequences**：可以独立迭代仓库，仍能复核实际消费物。每次 Terminal 更新必须重算 inventory。\
**Rejected**：强制 Core/UI 同版本、强制 UI main commit 出现在已发布 Core record、只比较 package version。

### ADR-LG-002：真实模型只拥有零参数只读资源工具

**Context**：模型如果提供主机、命令或权限，会把自然语言模型变成任意 SSH 执行入口。\
**Decision**：只注册 `inspect_server_resource`，参数必须为 `{}`，owner 和权限由 Terminal 宿主注入。\
**Consequences**：模型能完成资源诊断，但不能横向发现或改变服务器状态。\
**Rejected**：暴露 `run_shell`、由模型传 host/session、在前端执行 provider request。

### ADR-LG-003：首版 GenUI surface 由宿主根据 snapshot 生成

**Context**：A2UI renderer 已有 schema、catalog、limits 和稳定 binding。模型原始 JSON 仍是不可信输入。\
**Decision**：模型只触发工具和生成解释文本，资源卡由宿主的 `createServerResourceSurface` 和 `projectProbeResult` 生成。\
**Consequences**：真实数据和 UI 身份稳定，模型不能注入 HTML/JS。后续模型布局需要单独的 intent schema。\
**Rejected**：把模型 JSON 直接传给 `controller.applyMessage`，或让模型生成任意 component graph。

### ADR-LG-004：owner 身份由 host、tab、session、generation 分层组成

**Context**：tool、SSH probe、model stream 和 surface update 跨异步边界到达。\
**Decision**：每次切换和重连先递增 generation，再 best-effort cancel。提交点和 finally 均比较 request/surface/revision。\
**Consequences**：迟到结果可以安全丢弃，取消失败不会造成数据串写。\
**Rejected**：只比较 active host、只使用 AbortController、使用全局取消 flag。

### ADR-LG-005：API key 和 provider transport 留在 Rust

**Context**：WebView 不应看到 API key，模型 endpoint 需要 vault、policy、timeout 和响应体脱敏。\
**Decision**：沿用 `src-tauri/src/ai` 的 `ai_generate`、`ai_cancel`、profile re-read 和 Rust vault 读取。\
**Consequences**：前端只处理审批、事件、tool result 和 surface。\
**Rejected**：在 React 中 fetch provider、增加 `ai_read_secret`、把 endpoint/body 写入 evidence。

### ADR-LG-006：实时资格和 deterministic 证据分层

**Context**：固定 snapshot、replay 和浏览器测试不能证明真实 provider、真实 SSH 和 native WebView 的联合路径。\
**Decision**：证据明确区分 `deterministic`、`live-model`、`live-ssh` 和 `native-gui`，L03 必须有一个 correlation id。\
**Consequences**：没有授权 endpoint 时只能报告 `NOT_RUN`，不会制造假通过。\
**Rejected**：把三组独立测试拼成一个 live PASS。

### ADR-LG-007：功能闭环和发布资格解耦

**Context**：Demo 需要快速迭代，Core/UI exact alignment、旧 Evidence Bundle 和生产治理已经超出当前优先级。\
**Decision**：产品功能以现有 RC12 制品为基础独立开发。发布只保留制品完整性、基本 CI、依赖安全和不可变版本约束。\
**Consequences**：真实模型闭环可以在不重新发版的情况下先在 Terminal 分支验证，失败不会触发跨仓版本重做。\
**Rejected**：每个功能提交都重新切 Core/UI RC、生成完整历史证据包或等待长时间观察。

## 13. DS 实施任务

### Phase 0：新 worktree 和依赖确认

- [ ] 从 `terminal origin/main` 创建 `codex/live-genui-resource` 独立 worktree。不要操作现有含未提交验收产物的 Terminal 主工作树。
- [ ] 验证 vendor inventory 指向 UI `rc.12`，记录 Core `rc.11` 和 UI release tree/lock digest。
- [ ] 运行现有 AI、GenUI、Inspector 定向测试，建立基线。

验收：只出现目标分支和 worktree 变更，未触碰用户文件。

### Phase 1：Tool contract 和 Rust 校验

- [ ] 把 non-streaming 和 streaming tool call 收敛到统一的空参数校验。
- [ ] 增加未知工具、非空参数、malformed JSON、缺 id、重复 tool call 的测试。
- [ ] 保持 `CancelFlag`、endpoint policy、vault boundary 和 response limits。

验收：Rust AI tests、security gate 和现有 `ai-runner` tests 通过。

### Phase 2：宿主 executor 和资源 surface

- [ ] 在既有 `AiRuntimeDeps.runResourceTool` 注入 `runInspectorProbe`。
- [ ] 将 `ResourceToolResult` 扩展为 text + snapshot + identity，不复制 `InspectorOwner`。
- [ ] 让 tool 成功后提交现有 resource surface，第二次模型请求只负责解释。
- [ ] 加入 correlation trace 和 snapshot digest。

验收：真实 snapshot 可进入现有 GenUI card，surface commit 最多一次，第二阶段失败不删除已成功 surface。

### Phase 3：生命周期和安全

- [ ] 验证 host switch、same-tab reconnect、duplicate refresh、cancel、dispose 和迟到结果。
- [ ] 补齐 `finally` 的 identity compare-and-delete，避免旧 run 清理新 run。
- [ ] 验证 tool result、terminal output 和模型文本不会注入 HTML、JS 或任意 URL。

验收：所有 owner/lifecycle/security 定向测试通过，其他 tab 的请求不会被取消。

### Phase 4：真实闭环

- [ ] 使用已有 profile、vault 和受保护 endpoint 运行一次自然语言 → tool call → SSH probe → surface → refresh。
- [ ] 记录一个 correlation trace，脱敏保存 provider/model、candidate artifact digest 和 snapshot digest。
- [ ] 在 macOS、Windows、Linux runner 分别记录 `PASS`、`FAIL` 或 `NOT_RUN`。

验收：live 证据和 replay 证据分离。无授权时明确 `LIVE_MODEL_NOT_RUN`。

### Phase 5：正常产品迭代

- [ ] 先解决 reconnect 的用户可见波动和错误提示。
- [ ] 再把同一套 `ResourceSnapshot` 接到 AI Ops `ReportModel → UI Planner → GenUI`。
- [ ] 最后建设 GenUI Studio 的 protocol editor、data model editor、action inspector 和 replay。

验收：每一阶段都能在 Demo 中看到可用功能，不引入新的发布治理系统。

## 14. 完成定义

本阶段完成需要同时满足：

- 真实模型至少一次选择固定资源工具。
- 工具只读当前活动 SSH session，不能执行任意命令。
- 真实 probe 结果进入既有 GenUI surface。
- 刷新、切换、重连、取消和 dispose 不会串写或泄漏。
- API key 始终留在 Rust vault boundary。
- deterministic、live-model、live-ssh、native-gui 证据分开。
- 普通 Demo 发布不依赖 Core/UI 提交 SHA 对齐，也不要求旧式 Evidence Bundle。
- 失败、未授权和未运行状态均被明确报告，不通过修改 reducer 伪造成功。

## 15. 当前结论

RC12 的制品配对和三平台资源卡已经足够作为下一阶段开发基线。后续第一优先级是 Terminal 真实模型资源诊断，而不是继续做跨仓版本同步或旧式发布审计。Core 响应式引擎维持现状，只对明确的 Vue 上游行为修复做小步移植。AI Ops、GenUI Studio 和更多写操作等能力在真实资源诊断闭环稳定后再推进。
