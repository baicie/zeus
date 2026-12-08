# Zeus GenUI 真实模型闭环与下一阶段实施设计

版本：2026-12-08（UTC+8）  
状态：设计交付，供 DS 按任务实施  
适用仓库：`zeus`、`zeus-ui`、`terminal`  
目标阶段：Demo/Beta 研发迭代

## 1. 文档定位

本文件承接 `live-genui-resource-diagnosis-2026-12-07.md`，用于指导 PR #227 和 PR #228 合入后的工作。它定义下一阶段的实施边界、生命周期契约、真实模型原生闭环取证、ADR 和代码草案。

本文件不是新的生产发布门禁，也不重新引入 R26 的治理要求。48 小时观察、A2 历史 Bundle、正式 Evidence Bundle、完整灾难恢复资格、无关平台矩阵和 J4 历史资产退役继续属于后续阶段，不进入 Demo 研发关键路径。

代码草案中的名称需要映射到现有实现。DS 不应复制出第二套 AI runner、Inspector owner、GenUI controller 或发布系统。

## 2. 当前基线与结论

### 2.1 已完成事实

| 项目                 | 当前状态                                                                        |
| -------------------- | ------------------------------------------------------------------------------- |
| Terminal 主线        | `origin/main = 589e1654f3f6f749e0daa603e0f6bffaa6beae29`                        |
| PR #227              | 已合并，修复第二阶段工具、取消传播、刷新 revision、错误展示、结果大小和参数校验 |
| PR #228              | 已合并，补收合并后的边界问题                                                    |
| Core                 | `0.2.0-rc.11`                                                                   |
| UI                   | `0.2.0-rc.12`                                                                   |
| 前端                 | 403 files / 3527 tests 通过                                                     |
| Rust AI              | 61 passed，5 ignored                                                            |
| 三平台资源卡         | macOS、Windows WebView2、Linux WebKitGTK 的真实 SSH 资源卡通过                  |
| 真实 Provider        | 5/5 通过                                                                        |
| 真实模型到原生 GenUI | 仍为 `NOT_RUN`                                                                  |

三平台 `e2e-12` 证明真实 Tauri、真实 SSH、资源卡和刷新行为。它不等同于真实模型发起工具调用后进入原生 Surface 的联合闭环。

`50% → 63%` 只属于 `ai-showcase` 合成回放。任何后续报告都必须把它标记为 `synthetic`，不能和真实 SSH 读数合并。

### 2.2 后续目标

后续工作分成两条轨道。

**轨道 A** 补齐真实模型原生闭环的可复现取证。它不阻塞普通 Demo 发布。

**轨道 B** 在现有资源诊断基础上扩展只读进程和日志诊断，形成第二个用户可见的 GenUI 纵向切片。

轨道 A 和轨道 B 共享当前 owner、取消、Probe、GenUI controller 和证据格式。轨道 B 不等待所有平台的真实模型凭据，只要 macOS 的真实 SSH 纵向切片可运行即可开始。

## 3. 目标与非目标

### 3.1 本阶段目标

1. 在受保护的隔离 profile 中完成一次真实 Provider → 固定工具 → SSH Probe → GenUI Surface 的同一 `correlationId` 闭环。
2. 确认取消、关闭 Dock、切换 host、同 tab 重连和迟到结果不会串写。
3. 保持第二阶段模型请求不可调用工具，只接收宿主生成的有界结果。
4. 将资源卡的刷新路径和模型 Probe 统一纳入 revision、trace 和 owner 提交规则。
5. 为进程和日志诊断定义固定只读 Probe、数据上限、Surface 数据模型和降级行为。
6. 保持 Core、UI、Terminal 的正式发布契约和不可变制品语义。

### 3.2 非目标

- 不让模型执行任意 shell、文件写入、Docker 控制或进程终止。
- 不让模型提供 host、session、command、URL、timeout 或 API key。
- 不把模型输出直接传入 `applyMessage`。
- 不重写 A2UI schema、GenUI renderer、Inspector Probe 或 Tauri IPC。
- 不在 Core 引入 AI、SSH 或 Terminal 业务依赖。
- 不新建发布平台、审批平台或 Evidence Bundle 服务。
- 不为了补齐 live-model 证据而修改生产环境或读取未授权凭据。
- 不以 live-model `NOT_RUN` 阻塞普通 Demo 的代码迭代和部署。

## 4. 现有实现映射

```text
zeus
  compiler / runtime / signal / package release
       │ 不感知 AI、SSH、Terminal
       ▼
zeus-ui
  @zeus-web/genui schema、catalog、controller、surface、binding
       │ 接收宿主生成的合法数据
       ▼
terminal
  Rust vault + AI transport
  AiRunner + ToolTurn
  active tab + SSH session
  Inspector Probe + owner
  LiveResourcePanel + GenUI controller
```

### 4.1 关键现有入口

| 能力             | 复用入口                                                    | 约束                                 |
| ---------------- | ----------------------------------------------------------- | ------------------------------------ |
| AI 请求          | `src-tauri/src/ai/mod.rs`、`transport.rs`、前端 `ai-ipc.ts` | API key 留在 Rust                    |
| 两阶段 Tool Turn | `packages/frontend/src/features/ai/ai-runner-tool.ts`       | 首阶段允许一个工具，第二阶段禁用工具 |
| 活动 host        | `activeResourceTarget()`、`readActiveResourceOwner()`       | 在 Tool 执行时读取                   |
| SSH Probe        | `runInspectorProbe()`、`tauriInspectorExec`                 | 只接受固定 Probe kind                |
| 生命周期         | `inspector-owner.ts`、`live-resource.ts`                    | 不新增平行 owner store               |
| 资源 Surface     | `mountResourceCard()`、`createServerResourceSurface()`      | 固定组件身份和绑定路径               |
| GenUI            | `@zeus-web/genui` controller                                | 继续走 schema、catalog、limits       |
| 证据             | `live-trace.ts` 和 acceptance 文档                          | 只记录脱敏元数据                     |

## 5. 总体运行时设计

### 5.1 正常路径

```text
用户自然语言
    │
    ▼
AiRunner.start
    │ approval、profile、session 检查
    ▼
Rust ai_generate（首阶段 tools=true）
    │
    ├── 普通文本 → AI Dock 文本
    │
    └── inspect_server_resource({})
          │
          ▼
      LiveResourceTool
          │ 读取当前 owner
          ▼
      runInspectorProbe
          │ 真实 SSH + 固定命令
          ▼
      publishLiveResource
          │ owner + surface + revision 校验
          ▼
      GenUI resource surface
          │
          └── bounded tool_result → Rust ai_generate（第二阶段 tools=false）
                                      │
                                      ▼
                                  解释文本
```

模型只决定是否选择固定工具。主机、会话、命令、超时和 Surface 身份由宿主确定。

### 5.2 两阶段状态

```text
idle
  └─ start → running:first-pass
                  ├─ text → completed
                  ├─ tool_call → probing
                  │                 ├─ success → surface-committed
                  │                 │                └─ second-pass → completed
                  │                 ├─ cancelled → cancelled
                  │                 ├─ stale-owner → failed/stale
                  │                 └─ probe-error → failed
                  └─ provider-error → failed

任意非终态
  ├─ cancel → cancelling → cancelled
  ├─ host/session change → invalidated → stale result dropped
  └─ dispose → disposed，后续结果不得触碰 DOM
```

第二阶段出现 Tool Call 是协议错误。它不能再次触发 Probe，也不能被普通事件 reducer 静默忽略。

## 6. 身份和生命周期契约

### 6.1 身份层级

```ts
export type ResourceOwner = Readonly<{
  hostId: string
  tabId: string
  backendSessionId: string
  generation: number
}>

export type RequestIdentity = Readonly<{
  owner: ResourceOwner
  requestId: string
  correlationId: string
  surfaceId: string
  revision: number
  snapshotDigest: string
}>
```

`generation` 表示同一 tab 的重新连接或宿主切换。`requestId` 标识一次模型运行或 Probe。`surfaceId` 标识目标 Surface。`revision` 只允许单调递增。`correlationId` 用于跨 Provider、Tool、SSH 和 Surface 取证，不参与权限判断。

### 6.2 接受条件

```ts
export type LiveSurfaceState = Readonly<{
  owner: ResourceOwner
  surfaceId: string
  revision: number
  alive: boolean
  activeRequestId: string | null
}>

export function sameOwner(left: ResourceOwner, right: ResourceOwner): boolean {
  return (
    left.hostId === right.hostId &&
    left.tabId === right.tabId &&
    left.backendSessionId === right.backendSessionId &&
    left.generation === right.generation
  )
}

export function acceptsLiveCommit(
  identity: RequestIdentity,
  state: LiveSurfaceState,
): boolean {
  return (
    state.alive &&
    sameOwner(identity.owner, state.owner) &&
    identity.surfaceId === state.surfaceId &&
    identity.revision > state.revision &&
    (state.activeRequestId === null ||
      state.activeRequestId === identity.requestId)
  )
}
```

### 6.3 切换和取消顺序

必须先同步失效，再异步取消。

```ts
function invalidateBeforeCancel(state: MutableLiveState): void {
  const oldAiRequest = state.aiRequestId
  const oldProbeRequest = state.probeRequestId

  state.owner = {
    ...state.owner,
    generation: state.owner.generation + 1,
  }
  state.activeRequestId = null
  state.aiRequestId = null
  state.probeRequestId = null

  if (oldAiRequest) void state.ai.cancel(oldAiRequest).catch(() => undefined)
  if (oldProbeRequest) {
    void state.inspector.cancel?.(oldProbeRequest).catch(() => undefined)
  }
}
```

`AbortController` 只能减少工作量，不能承担安全身份判断。Probe 或模型取消失败时，迟到结果仍必须在提交点被丢弃。

### 6.4 `finally` 规则

所有异步路径必须使用 compare-and-delete。

```ts
try {
  await runProbe()
} finally {
  if (state.probeRequestId === requestId) {
    state.probeRequestId = null
  }
}
```

禁止无条件清空全局 `currentRequest`，否则新 host 的 Probe 可能被旧请求的 `finally` 清掉。

## 7. 真实模型原生闭环设计

### 7.1 Harness 目标

建立一个隔离且可重复的 macOS Harness。它需要使用已有 profile 和 Rust Vault，不新增生产 IPC，不把密钥写入仓库或证据。

```text
隔离 profile
    │
    ├─ Rust Vault 中的 model key
    ├─ 固定 endpoint / model
    └─ 测试 SSH session
          │
          ▼
      Tauri GUI
          │
          ▼
      provider → tool → SSH → surface → refresh
```

推荐执行方式如下。

1. 从干净 Terminal commit 创建独立 worktree。
2. 使用测试专用 profile id，写入已有 Vault 边界。
3. 启动固定 SSH fixture，记录脱敏 host fingerprint。
4. 启动 Tauri GUI，打开对应 tab。
5. 输入资源诊断自然语言并完成现有审批。
6. 保存 `correlationId`、`toolCallId`、`requestId`、`surfaceId` 和 `snapshotDigest`。
7. 点击 Refresh，确认 revision 增加且 `observedAt` 改变。
8. 取消一次进行中的 Probe，确认不发起第二阶段请求。
9. 切换 host 或重连同 tab，确认旧结果只产生 `result.dropped`。
10. 关闭 Dock，确认 Terminal canvas、SSH tab 和其他 owner 继续工作。

没有可用隔离 Vault key 时，结果保持 `NOT_RUN`。不得用 replay 或直接 Host Tool Probe 把它升级为 live-model PASS。

### 7.2 三个平台的范围

| 平台             | 当前证据                                         | 下一步                           |
| ---------------- | ------------------------------------------------ | -------------------------------- |
| macOS            | 真实 SSH 资源卡 PASS，真实模型原生闭环 `NOT_RUN` | 首先完成隔离 Vault Harness       |
| Windows WebView2 | 真实 SSH 资源卡 PASS，真实模型闭环未运行         | 复用同一 Harness，凭据可用后执行 |
| Linux WebKitGTK  | 真实 SSH 资源卡 PASS，真实模型闭环未运行         | 复用同一 Harness，凭据可用后执行 |

三平台 live-model 不是普通 Demo 的阻塞项。平台未运行时必须如实记录 `NOT_RUN`。

## 8. 工具契约与安全边界

### 8.1 工具输入

```ts
export interface ResourceToolInput {
  toolCallId: string
  requestId: string
  correlationId: string
  signal: AbortSignal
}

export type ResourceToolResult =
  | {
      ok: true
      text: string
      snapshot: ProbeResult
      identity: RequestIdentity
      snapshotDigest: string
    }
  | {
      ok: false
      code:
        | 'cancelled'
        | 'stale-owner'
        | 'disconnected'
        | 'timeout'
        | 'probe-failed'
        | 'surface-unavailable'
      reason: string
      retryable: boolean
    }
```

模型不能提供这些字段。它只能返回固定工具名称和 `{}` 参数。

### 8.2 资源工具代码草案

```ts
export function createLiveResourceTool(
  deps: LiveResourceToolDeps,
): ToolExecutor {
  return async input => {
    const owner = deps.readOwner()
    const target = deps.readTarget()
    if (!owner || !target) {
      return failure('disconnected', 'No active SSH session.', false)
    }

    const surfaceId = liveSurfaceId(owner)
    const surface = deps.readSurface(surfaceId)
    if (!surface?.alive) {
      return failure('surface-unavailable', 'Surface is unavailable.', true)
    }

    const probeRequestId = `tool:${input.requestId}`
    const identityBase: RequestIdentity = {
      owner,
      requestId: input.requestId,
      correlationId: input.correlationId,
      surfaceId,
      revision: surface.revision + 1,
      snapshotDigest: '',
    }

    deps.trace({
      type: 'tool.bound_owner',
      correlationId: input.correlationId,
      requestId: input.requestId,
      toolCallId: input.toolCallId,
      owner,
    })

    try {
      const outcome = await deps.probe(deps.exec, {
        hostId: owner.hostId,
        sessionId: owner.backendSessionId,
        requestId: probeRequestId,
        signal: input.signal,
      })

      if (!outcome.ok) {
        return failure(
          mapProbeFailure(outcome.reason),
          outcome.message,
          outcome.reason !== 'unsupported-platform',
        )
      }

      const digest = await deps.digest(outcome.result)
      const identity = { ...identityBase, snapshotDigest: digest }
      if (!deps.publish(identity, target, outcome.result, digest)) {
        return failure(
          'stale-owner',
          'The active SSH session changed before commit.',
          true,
        )
      }

      return {
        ok: true,
        text: serializeBoundedToolResultUtf8(outcome.result, target.hostLabel),
        snapshot: outcome.result,
        identity,
        snapshotDigest: digest,
      }
    } finally {
      deps.release(probeRequestId)
    }
  }
}
```

`deps.release` 只能释放与 `probeRequestId` 相等的当前请求。它不能无条件清除新请求。

### 8.3 UTF-8 有界结果

```ts
const MAX_TOOL_RESULT_BYTES = 4 * 1024
const TRUNCATION = '\n[truncated]'

export function serializeBoundedToolResultUtf8(
  result: ProbeResult,
  hostLabel: string,
): string {
  const full = serializeResourceLines(result, hostLabel)
  const bytes = new TextEncoder().encode(full)
  if (bytes.byteLength <= MAX_TOOL_RESULT_BYTES) return full

  const budget =
    MAX_TOOL_RESULT_BYTES - new TextEncoder().encode(TRUNCATION).byteLength
  let end = Math.max(0, budget)
  while (end > 0 && (bytes[end] & 0xc0) === 0x80) end -= 1
  return new TextDecoder().decode(bytes.slice(0, end)) + TRUNCATION
}
```

Rust 必须再次检查 `tool_result.len()`。前端限制不能作为唯一安全边界。

## 9. Tool Turn 设计

### 9.1 前端代码草案

```ts
export async function generateWithToolTurn(
  request: GenerateInput,
  generate: Generate,
  runTool: ToolExecutor,
  handlers: ToolTurnHandlers,
): Promise<ToolTurnResult> {
  let delegated = false
  let toolCallCount = 0
  let secondPass: Promise<void> | undefined

  const first = await generate(request, event => {
    if (event.type !== 'toolCall') {
      handlers.apply(event)
      return
    }

    toolCallCount += 1
    if (toolCallCount !== 1 || event.name !== RESOURCE_TOOL_NAME) {
      handlers.fail({
        kind: 'bad-response',
        message: 'The model returned an invalid resource tool call.',
      })
      return
    }

    delegated = true
    secondPass = runTool({
      toolCallId: event.id,
      requestId: request.requestId,
      correlationId: `live:${request.requestId}`,
      signal: handlers.signal,
    }).then(async result => {
      if (!handlers.live()) return
      if (!result.ok) {
        handlers.fail(toAiFailure(result))
        return
      }

      handlers.commitResourceSurface(result)
      handlers.start()

      const second = await generate(
        { ...request, toolResult: result.text },
        event => {
          if (event.type === 'toolCall') {
            handlers.fail({
              kind: 'bad-response',
              message: 'Tool calls are disabled during the explanation pass.',
            })
            return
          }
          handlers.apply(event)
        },
      )
      if (!second.sent && second.failure) handlers.fail(second.failure)
    })
  })

  if (secondPass) await secondPass
  return { delegated, outcome: first }
}
```

`handlers.live()` 必须排除 `cancelling`、`cancelled`、`disposed` 和 owner 已失效状态。取消发生后，第二阶段不得启动。

### 9.2 Rust 阶段约束草案

```rust
#[derive(Clone, Copy, Debug, PartialEq, Eq)]
pub enum GenerateStage {
    FirstPass,
    ExplanationPass,
}

fn allow_resource_tool(action: AiAction, tool_result: Option<&str>) -> bool {
    action == AiAction::InspectServerResource && tool_result.is_none()
}

fn validate_request(request: &GenerateRequest) -> Result<GenerateStage, AiFailure> {
    if request.tool_result.as_deref().is_some_and(|value| {
        value.as_bytes().len() > MAX_TOOL_RESULT_BYTES
    }) {
        return Err(AiFailure::bad_response("tool result is too large"));
    }

    if request.tool_result.is_some() {
        return Ok(GenerateStage::ExplanationPass);
    }
    Ok(GenerateStage::FirstPass)
}

fn validate_tool_call(
    stage: GenerateStage,
    id: &str,
    name: &str,
    arguments: Option<&serde_json::Value>,
) -> Result<ResourceToolCall, AiFailure> {
    if stage != GenerateStage::FirstPass
        || id.trim().is_empty()
        || name != RESOURCE_TOOL_NAME
        || arguments != Some(&serde_json::json!({}))
    {
        return Err(AiFailure::bad_response("invalid tool call"));
    }
    Ok(ResourceToolCall {
        id: id.to_owned(),
        name: name.to_owned(),
    })
}
```

代码草案中的 `AiAction`、`MAX_TOOL_RESULT_BYTES` 和 `AiFailure` 需要使用 Terminal 现有定义。`arguments` 缺失时必须拒绝。

## 10. Surface 和刷新设计

### 10.1 宿主拥有的 Surface

首版继续使用 `mountResourceCard()` 和 `createServerResourceSurface()`。

- 模型不能直接构造组件树。
- `ProbeResult` 通过 `projectProbeResult()` 投影到 `/readings` 和 `/status`。
- 结构化数据更新只触发绑定点更新。
- Surface 保留稳定组件 ID、焦点和用户状态。
- controller 创建、挂载失败、dispose 均必须可见并可安全重试。

### 10.2 Refresh 统一入口

controller 的 action 回调必须进入 `mount.onAction()`，不能直接调用内部 `binding.onAction()`。

```ts
const controller = createGenUiController({
  onAction: action => {
    if (binding) void mountHandle?.onAction(action)
  },
})
```

`mount.onAction()` 负责以下事项。

1. 校验 action version、surface id、component id、空 context 和时间戳。
2. 记录 `action.refresh`。
3. 生成新的 Probe request id。
4. 通过 single-flight 合并重复刷新。
5. 提交时使用 `revision + 1`。
6. 旧 owner 或旧 revision 只记录 `result.dropped`。

## 11. 进程和日志诊断设计

这是轨道 B 的下一个用户可见功能。它必须继续使用固定只读 Probe，不开放任意命令。

### 11.1 数据模型

```ts
export type DiagnosticView = 'resource' | 'processes' | 'logs'

export type DiagnosticSnapshot = Readonly<{
  hostId: string
  sessionId: string
  observedAt: number
  view: DiagnosticView
  digest: string
  metrics?: Readonly<ResourceMetrics>
  processes?: readonly ProcessRow[]
  logs?: readonly LogLine[]
}>

export type ProcessRow = Readonly<{
  pid: number
  name: string
  cpuPercent: number | null
  memoryBytes: number | null
  state: string
}>

export type LogLine = Readonly<{
  timestamp: string | null
  level: 'debug' | 'info' | 'warn' | 'error' | 'unknown'
  message: string
}>
```

### 11.2 固定 Probe 枚举

```ts
export type InspectorProbeKind =
  | 'detect'
  | 'detect-windows'
  | 'linux-resource'
  | 'macos-resource'
  | 'windows-resource'
  | 'linux-processes'
  | 'macos-processes'
  | 'windows-processes'
  | 'linux-logs'
  | 'macos-logs'
  | 'windows-logs'
```

Probe 注册表负责把枚举映射为固定命令。命令字符串不能从 React、模型或 URL 参数进入 Rust。

### 11.3 上限

| 数据                   |                上限 |
| ---------------------- | ------------------: |
| 进程行数               |                 100 |
| 日志行数               |                 200 |
| 单行日志               |               2 KiB |
| 日志总字节             |              32 KiB |
| Tool result            |               4 KiB |
| 单个 Surface component | 沿用 `GENUI_LIMITS` |

超过上限时保留前缀并返回 `truncated=true`。截断必须在宿主完成，模型只能看见截断后的文本。

### 11.4 降级行为

- 进程 Probe 不支持时保留资源卡，显示“当前平台暂不支持进程列表”。
- 日志 Probe 超时时保留上一份成功日志并显示 stale 状态。
- 一次诊断失败不能清空其他已成功的 Surface。
- 任何未知字段不进入 GenUI 数据模型。

## 12. 证据格式

### 12.1 Trace 事件

```ts
export type LiveTraceEvent =
  | {
      type: 'provider.tool_call'
      correlationId: string
      requestId: string
      toolCallId: string
      name: 'inspect_server_resource'
      at: string
    }
  | {
      type: 'tool.bound_owner'
      correlationId: string
      requestId: string
      toolCallId: string
      owner: ResourceOwner
      at: string
    }
  | {
      type: 'ssh.probe.start' | 'ssh.probe.result' | 'ssh.probe.failed'
      correlationId: string
      requestId: string
      surfaceId: string
      snapshotDigest?: string
      observedAt?: number
      reason?: string
      at: string
    }
  | {
      type: 'surface.commit'
      correlationId: string
      surfaceId: string
      revision: number
      snapshotDigest: string
      schemaValid: boolean
      at: string
    }
  | {
      type: 'action.refresh' | 'result.dropped' | 'dispose'
      correlationId: string
      requestId?: string
      surfaceId?: string
      reason?: string
      at: string
    }
```

Trace 中禁止写入 API key、完整 endpoint、完整 prompt、SSH 凭据、命令输出原文和可识别的私有主机地址。host 只记录稳定的脱敏 fingerprint。

### 12.2 Evidence record

```ts
export type LiveQualificationEvidence = Readonly<{
  schema: 'zeus.live-genui-qualification/v1'
  candidate: {
    terminalSha: string
    coreVersion: string
    uiVersion: string
    artifactManifestDigest: string
  }
  source: 'deterministic' | 'live-provider' | 'live-ssh' | 'native-gui'
  platform: 'node' | 'rust' | 'macos' | 'windows' | 'linux'
  runId: string
  correlationId: string | null
  assertions: readonly {
    id: string
    required: boolean
    passed: boolean
    detail?: string
  }[]
  artifacts: readonly {
    name: string
    sha256: string
  }[]
  verdict: 'PASS' | 'FAIL' | 'PARTIAL' | 'NOT_RUN'
}>
```

### 12.3 Fail-closed reducer

```ts
export function reduceQualification(
  items: readonly LiveQualificationEvidence[],
  requiredRunIds: readonly string[],
): 'PASS' | 'FAIL' | 'NOT_RUN' {
  const byRunId = new Map(items.map(item => [item.runId, item]))

  for (const runId of requiredRunIds) {
    const item = byRunId.get(runId)
    if (!item || item.verdict === 'NOT_RUN') return 'NOT_RUN'
    if (item.verdict === 'FAIL' || item.verdict === 'PARTIAL') return 'FAIL'
    if (!item.correlationId) return 'FAIL'
    if (
      item.assertions.some(assertion => assertion.required && !assertion.passed)
    ) {
      return 'FAIL'
    }
    if (
      item.artifacts.some(artifact => !/^[0-9a-f]{64}$/i.test(artifact.sha256))
    ) {
      return 'FAIL'
    }
  }

  return 'PASS'
}
```

此 reducer 只用于资格报告，不改变 Demo 部署入口。缺少证据不能升级为 PASS。普通 Demo 可以在 live-model 为 `NOT_RUN` 时继续交付，但最终报告必须显示该状态。

## 13. ADR

### ADR-NEXT-001：功能交付与真实模型资格解耦

**Context** 资源卡和真实 SSH 已经可以交付，真实模型原生闭环受隔离 Vault 和平台运行环境影响。  
**Decision** 真实模型原生闭环作为独立资格项。它用于证明能力，不作为普通 Demo 发布阻塞。  
**Consequences** 开发者可以继续迭代 GenUI。资格报告仍保持诚实，不会把 `NOT_RUN` 写成 PASS。  
**Rejected** 用 replay 替代 live-model，或用凭据缺失阻塞所有 Demo 开发。

### ADR-NEXT-002：跨仓发布按不可变制品配对

**Context** Core `rc.11` 和 UI `rc.12` 可以独立演进，提交 SHA 和 patch 版本不再强制逐字对齐。  
**Decision** 以版本、lockfile digest、tarball SHA-256、SRI、provenance 和 Terminal 实际消费清单作为配对事实。  
**Consequences** 可以保持独立发布线，错误制品仍能被读回校验。  
**Rejected** 强制三仓同 commit、只比较版本号或使用可变 `latest`。

### ADR-NEXT-003：模型只拥有零参数只读资源工具

**Context** 模型提供主机、命令或 timeout 会把模型变成任意 SSH 执行入口。  
**Decision** 只允许 `inspect_server_resource({})`。owner、session、命令和权限由宿主注入。  
**Consequences** 模型可以触发资源诊断，但不能横向发现或修改主机。  
**Rejected** `run_shell`、模型指定 host/session、前端直接请求 Provider。

### ADR-NEXT-004：第二阶段关闭工具

**Context** Tool result 回传后，模型只需解释已有结果。继续暴露工具会造成重复调用和运行无法收敛。  
**Decision** `toolResult` 存在时强制 `tools=false`。第二阶段出现 Tool Call 直接失败。  
**Consequences** 两阶段边界明确，Tool Call 最多一次，运行一定进入完成或失败。  
**Rejected** 允许递归 Tool Turn、在 reducer 中静默丢弃第二次 Tool Call。

### ADR-NEXT-005：owner 由 host、tab、session、generation 组成

**Context** Probe、模型事件和 Surface 更新可以乱序到达。  
**Decision** 提交点同时校验 owner、request、surface 和 revision。切换先失效，再 best-effort cancel。  
**Consequences** 取消失败也不会串写，旧结果只产生 dropped trace。  
**Rejected** 只比较 active host、只使用 AbortController、全局取消标记。

### ADR-NEXT-006：Surface 由宿主拥有，模型不直接写 A2UI

**Context** GenUI renderer 的 schema、catalog 和 limits 已经稳定。模型原始 JSON 仍是不可信输入。  
**Decision** 首版由宿主根据 `ProbeResult` 生成固定资源 Surface。模型只触发工具并生成解释文本。  
**Consequences** 数据真实性和组件身份稳定，攻击面小。后续布局意图需要单独的白名单 schema。  
**Rejected** 把模型 JSON 直接传入 `applyMessage`，或允许任意 component graph。

### ADR-NEXT-007：证据分层并且失败闭合

**Context** 浏览器测试、Provider 测试、SSH Probe 和原生 GUI 分别证明不同层次。  
**Decision** 证据分为 deterministic、live-provider、live-ssh、native-gui。联合资格必须共享一个 correlation id。缺失、`NOT_RUN`、`PARTIAL`、digest 非法和 secret unavailable 都不能通过。  
**Consequences** 报告可审计，不能把独立测试拼成联合闭环。  
**Rejected** 用通过数量计算百分比，或用截图代替 trace。

### ADR-NEXT-008：不新增生产级治理

**Context** 当前项目仍以快速迭代和 Demo 可见效果为最高优先级。  
**Decision** 本阶段只保留功能级安全、数据边界、取消和回滚所需的最小机制，不添加长时间观察、历史资产治理、正式 Evidence Bundle 或生产审批。  
**Consequences** 研发路径保持短，后续 Beta/Production 再单独增加治理。  
**Rejected** 把 R26 的生产资格状态机重新接入 Demo 部署关键路径。

## 14. 实施任务表

### 阶段 A：基线和回归保护

#### A1 记录合入后基线

**范围** 只更新 Terminal acceptance 记录和本设计引用。  
**验收** 明确 `589e1654`、PR #227/#228、三平台资源卡 PASS、native live-model `NOT_RUN`。  
**验证** `git diff --check`，文档链接检查。  
**依赖** 无。  
**建议文件** Terminal `docs/acceptance/`，不修改生产代码。

#### A2 Tool Turn 回归

**范围** 前端和 Rust 测试。  
**验收** 覆盖重复 Tool Call、第二阶段工具关闭、缺失 arguments、非空 arguments、第二阶段 tool result 超限。  
**验证** `pnpm exec vitest run` 对应 AI 测试，`cargo test --features ai ai::`。  
**依赖** A1。

#### A3 生命周期回归

**范围** `ai-runner`、`resource-tool`、`live-resource`、`inspector-owner` 测试。  
**验收** 覆盖 Probe 中取消、关闭 Dock、切换 host、同 tab 重连、迟到结果、刷新并发、Surface 创建失败。  
**验证** 定向测试后运行全量前端。  
**依赖** A2。

### 阶段 B：macOS 真实模型原生 Harness

#### B1 隔离凭据和 profile

**范围** 只使用现有 Rust Vault 和测试 profile。  
**验收** WebView 无读取 key 的 IPC，证据不含 key，profile 可销毁。  
**验证** 运行后扫描日志和 artifact，不输出 secret。  
**依赖** A3。

#### B2 同一 correlation 闭环

**范围** provider → tool → SSH → Surface → refresh。  
**验收** Provider tool call、Probe result、Surface commit、Refresh 共享 correlation。  
**验证** acceptance JSON、原生截图和脱敏 trace。  
**依赖** B1。

#### B3 取消和切换

**范围** live Harness 的取消、Dock dispose、A→B→A、同 tab reconnect。  
**验收** 旧结果不提交，新 owner 可继续 Probe，Terminal canvas 和其他 tab 保持工作。  
**验证** 每个场景单独生成 run id，不将 replay 结果计入 live PASS。  
**依赖** B2。

### 阶段 C：平台扩展

#### C1 Windows WebView2

**验收** 真实模型凭据可用时运行同一场景。无凭据则 `NOT_RUN`。  
**依赖** B2。

#### C2 Linux WebKitGTK

**验收** 真实模型凭据可用时运行同一场景。无凭据则 `NOT_RUN`。  
**依赖** B2。

### 阶段 D：第二个产品纵向切片

#### D1 固定只读进程 Probe

**范围** Inspector Probe 枚举、进程数据模型、GenUI Table。  
**验收** 最多 100 行，owner 和取消规则与资源卡一致。  
**依赖** A3。

#### D2 固定只读日志 Probe

**范围** 日志数据模型、GenUI LogViewer、截断和 stale 状态。  
**验收** 最多 200 行、总量 32 KiB、单行 2 KiB。  
**依赖** D1。

#### D3 macOS 真实 SSH 验收

**验收** 真实进程和日志数据进入 GenUI，关闭 Surface 后 Terminal 继续可用。  
**依赖** D1、D2。

## 15. 检查点

### Checkpoint 1

- A2、A3 测试通过。
- 第二阶段工具关闭由前端和 Rust 双重保障。
- 取消、切换和 dispose 都能阻止迟到结果提交。

### Checkpoint 2

- B2 产生一份同 correlation 的 macOS live evidence。
- 若无隔离 Vault key，报告保留 `NOT_RUN`，不伪造通过。
- B3 的失败场景不能破坏普通资源卡。

### Checkpoint 3

- D1、D2 的 Probe 上限和固定命令已验证。
- D3 的真实 SSH 页面可见。
- 三平台 live-model 仍分别记录，不以 macOS 结果替代其他平台。

## 16. 风险和处理

| 风险                        | 影响                       | 处理                                                                    |
| --------------------------- | -------------------------- | ----------------------------------------------------------------------- |
| 隔离 Vault 没有可用 key     | native live-model 无法执行 | 保持 `NOT_RUN`，不改生产凭据，不用 replay 代替                          |
| Provider 重复发送 Tool Call | 运行无法收敛或重复 Probe   | Rust 和前端都限制最多一个，第二阶段拒绝                                 |
| cancel 到达 Probe 之后      | 资源消耗增加               | Abort + `tauriInspectorExec.cancel`，提交点继续做 owner 校验            |
| host 切换后旧结果到达       | 数据串写                   | generation 先失效，revision 和 owner 双重校验                           |
| 诊断输出过大                | 内存和模型上下文压力       | 固定行数、字节数和 UTF-8 截断                                           |
| Core/UI 制品版本不同        | 错误依赖或回归             | 以实际 tarball、SRI、lockfile 和 consumer install 校验，不要求 SHA 对齐 |
| 平台 GUI 基础用例失败       | 误判本次改动               | 单独区分既有失败和本次 e2e-12 结果，不降低断言                          |

## 17. DS 交付清单

DS 每个阶段提交时必须提供以下内容。

1. 变更文件和对应任务编号。
2. 测试命令及完整结果。
3. 真实运行时的 commit SHA、platform、run id 和 correlation id。
4. 失败、跳过和未运行项的原因。
5. 是否需要用户配置隔离凭据。
6. 明确说明是否修改了 Core/UI 发布契约。
7. 不提交 key、token、完整 endpoint、SSH 凭据或原始敏感日志。

## 18. 完成定义

### 轨道 A 完成

- macOS 至少有一份真实 Provider → Tool → SSH → native GenUI 同 correlation 证据，或明确记录 `NOT_RUN` 及阻断原因。
- 取消、切换、重连、刷新和 dispose 回归测试通过。
- 第二阶段工具能力在前端和 Rust 侧均关闭。
- 所有失败项可被用户看见，不能误报成功。

### 轨道 B 完成

- 进程和日志 Probe 使用固定枚举和固定命令。
- 数据上限、截断、取消、owner 隔离和 stale 保留通过测试。
- macOS 真实 SSH 页面可查看 GenUI 结果。
- 现有资源卡和普通 Demo 入口没有回归。

### 本阶段最终状态

本阶段不要求三平台 live-model 全部 PASS，也不要求新增生产治理。若真实模型凭据或平台运行环境不可用，资格字段保持 `NOT_RUN`，普通 Demo 继续按现有持续交付链路推进。
