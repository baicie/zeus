# Terminal Agent Harness 与模型能力设计

设计状态：`proposed-for-ds-implementation`

更新日期：2026-12-13

目标仓库：`baicie/terminal`

设计归档仓库：`baicie/zeus`

参考基线：Terminal `origin/main@bfb6cd1ac9f7660e90c7ec384cca7b609188bd38`

实现责任：DS

本文解决 Terminal 右侧 AI 侧栏当前缺少的模型能力发现、思考等级、Agent Harness 运行状态、工具链展示、取消与上下文治理。它建立在现有 Terminal 右栏、`AiRunner`、Rust AI transport、Vault、Inspector 和 Zeus GenUI 资源卡之上。

## 1. 问题定义

当前 Terminal 已具备以下能力。

- 右侧 `ai` 单槽位面板。
- 对话消息、工具调用详情、资源报告和复制。
- `AiRunner` 的单次请求、流式文本、取消和失败状态。
- `inspect_server_resource({})` 只读工具。
- Rust 侧 endpoint、CredentialRef、上下文字节数、审批摘要和 requestId 校验。
- 工具结果写入现有 Zeus GenUI surface。
- 进程、日志和服务器资源探针由宿主控制。

当前缺少以下能力。

- UI 不知道某个模型是否支持工具调用、结构化输出、视觉输入或 reasoning。
- 模型列表和能力没有版本、来源、更新时间或实际探测状态。
- 用户不能在对话侧栏设置思考等级，也看不到最终请求实际采用的等级。
- `AiRunner` 以一次生成请求为中心，不能表达一个 Agent turn 中的模型步骤、工具步骤、审批步骤和最终回答。
- 工具调用过程无法统一展示重试、等待审批、取消、超时和晚到结果。
- A2UI 过程卡与 Agent 执行状态缺少稳定的 `sessionId / turnId / stepId` 归属。
- “思考中”的 UI 容易误解为展示模型私有链路。产品只能展示状态、耗时、工具摘要和模型明确返回的公开 reasoning summary，不能展示隐藏思维链。

本设计的核心结果是：

```text
Provider 能力发现
  → Model Snapshot
  → Profile 参数校验
  → Agent Harness Session
  → Turn
  → Model Step ↔ Tool Step
  → A2UI 增量投影
  → Final Answer / Report
```

## 2. 目标与边界

### 2.1 本轮目标

- 让用户可以看到并选择模型能力。
- 让用户可以选择 `off / minimal / low / medium / high / xhigh` 思考等级。
- 让 Runtime 将通用思考等级映射为当前 Provider 协议可表达的字段。
- 让右侧面板呈现类似 Codex 的消息、步骤、工具调用、状态和最终结果。
- 让一个 Agent turn 可以包含多次受控模型步骤和工具步骤。
- 让每个工具调用都经过能力、权限、owner、预算和生命周期检查。
- 让 A2UI 在工具执行过程中持续渲染，最终报告冻结为只读快照。
- 保留当前 Vault、端点策略、上下文审批、SSH owner 和右栏单槽位契约。

### 2.2 明确不做

- 不展示模型隐藏 chain-of-thought 原文。
- 不开放任意 Shell、PTY、文件系统、SSH credential 或任意 Tauri command 给模型。
- 不把 `Model Catalog` 的存在误判为模型真实可用。
- 不让前端自行决定 Provider 参数或工具权限。
- 不引入第二套 HTTP client、第二套取消状态机或第二套 owner store。
- 不把完整 `agent-harness-lab`、Rig Agent CLI、MCP Server 或 Node sidecar 直接并入 Terminal。
- 不让 Agent 自动执行命令、自动写文件、自动修改终端输入或自动发送外部消息。
- 不在本轮重做 Zeus Core 或 GenUI 协议。

## 3. 现有代码到目标设计的映射

| 目标职责      | 现有入口                                                                 | 设计动作                                                               |
| ------------- | ------------------------------------------------------------------------ | ---------------------------------------------------------------------- |
| 右侧对话壳    | `packages/frontend/src/features/ai/conversation/`                        | 增加能力选择、思考等级、步骤时间线和运行状态展示                       |
| 单次运行      | `packages/frontend/src/features/ai/ai-runner.ts`                         | 保留为底层 transport facade，由 Harness 调度 turn                      |
| 工具回合      | `packages/frontend/src/features/ai/ai-runner-tool.ts`                    | 抽出受控 step loop，继续复用严格工具校验                               |
| 请求状态      | `packages/frontend/src/features/ai/ai-run-state.ts`                      | 扩展为 session/turn/step 的投影 reducer，不改变现有取消语义            |
| 模型配置      | `src-tauri/src/ai/profile.rs`                                            | 增加 provider instance、model snapshot、reasoning 配置的读取和公开 DTO |
| Provider 请求 | `src-tauri/src/ai/transport.rs`                                          | 继续负责 SSE、取消、错误分类和请求大小限制                             |
| Prompt 构造   | `src-tauri/src/ai/prompt.rs`                                             | 接收已校验的 message parts、reasoning mapping 和工具声明               |
| 能力注册      | `src-tauri/src/ai/`                                                      | 新增 `capabilities.rs`、`catalog.rs`、`adapter.rs`                     |
| 公开 IPC      | `src-tauri/src/ai/mod.rs`、`packages/frontend/src/features/ai/ai-ipc.ts` | 增加能力查询、连接测试、模型探测和运行事件                             |
| 资源工具      | `packages/frontend/src/features/genui/resource-tool.ts`                  | 作为 Registry 中的只读工具，保留 host binding 和 generation 检查       |
| 资源卡        | `packages/frontend/src/features/genui/live-resource.ts`                  | 作为 `surface.commit` 投影目标，不承载 Agent 调度                      |
| 右栏生命周期  | `packages/frontend/src/layout/right-panel.tsx`                           | 继续使用唯一 `ai` 槽位，关闭和切换触发 Harness cancel                  |
| 真实平台验收  | `e2e/gui/specs/e2e-13*`、`e2e-14*`                                       | 增加能力、思考等级、工具步骤和取消证据                                 |

## 4. 概念模型

### 4.1 Session、Turn、Step

`Session` 对应一个 Terminal 标签页和一个 AI 对话线程。它保存历史消息和最近的模型配置，但不持有 secret。

`Turn` 对应用户一次发送。一次 turn 可以包含多个 step。

`Step` 是可见的执行单元，类型包括：

- `model`，向 Provider 发起一次模型请求。
- `tool`，执行一个已注册工具。
- `approval`，等待用户批准一个需要确认的动作。
- `render`，将结构化结果提交给 A2UI surface。
- `final`，保存最终可复制回答或报告。

```ts
type AgentSessionId = string
type AgentTurnId = string
type AgentStepId = string

type AgentSession = {
  id: AgentSessionId
  owner: OwnerIdentity
  profileId: string
  createdAt: string
  updatedAt: string
  status: 'idle' | 'running' | 'cancelling' | 'closed'
  messageIds: string[]
}

type AgentTurn = {
  id: AgentTurnId
  sessionId: AgentSessionId
  owner: OwnerIdentity
  question: string
  context: ApprovedContextSummary
  status:
    | 'queued'
    | 'running'
    | 'waiting-approval'
    | 'completed'
    | 'failed'
    | 'cancelled'
  steps: AgentStep[]
  finalAnswer: string | null
  finalReportId: string | null
  startedAt: string
  finishedAt: string | null
}

type AgentStep = ModelStep | ToolStep | ApprovalStep | RenderStep | FinalStep

type BaseStep = {
  id: AgentStepId
  turnId: AgentTurnId
  index: number
  status:
    | 'queued'
    | 'running'
    | 'waiting'
    | 'succeeded'
    | 'failed'
    | 'cancelled'
  startedAt: string | null
  finishedAt: string | null
  elapsedMs: number | null
}

type ModelStep = BaseStep & {
  kind: 'model'
  requestId: string
  modelId: string
  providerId: string
  reasoning: AppliedReasoning
  inputTokens: number | null
  outputTokens: number | null
  streamedText: string
  publicSummary: string | null
}

type ToolStep = BaseStep & {
  kind: 'tool'
  toolCallId: string
  toolName: string
  argumentsSummary: Record<string, unknown>
  owner: OwnerIdentity
  permission: 'implicit-readonly' | 'user-approved'
  outputSummary: string | null
  outputDigest: string | null
}

type ApprovalStep = BaseStep & {
  kind: 'approval'
  capability: string
  prompt: string
  requestedBy: string
  decision: 'pending' | 'approved' | 'rejected'
}

type RenderStep = BaseStep & {
  kind: 'render'
  surfaceId: string
  revision: number
  schemaValid: boolean
  snapshotDigest: string | null
}

type FinalStep = BaseStep & {
  kind: 'final'
  answer: string
  copyFormats: Array<'markdown' | 'plain-text' | 'json'>
}
```

### 4.2 OwnerIdentity

```ts
type OwnerIdentity = {
  hostId: string | null
  tabId: string
  backendSessionId: string | null
  generation: number
}
```

所有模型事件、工具事件、surface commit 和最终报告都必须带 `sessionId`、`turnId`、`stepId`、`requestId` 和 owner。切 tab、同 tab 重连、关闭标签页和关闭右栏都先让当前 owner 失效，再触发异步取消。

### 4.3 ContextAttachment

```ts
type ContextAttachment =
  | {
      kind: 'selection'
      text: string
      bytes: number
      digest: string
      source: 'terminal-selection'
    }
  | {
      kind: 'conversation-history'
      turnIds: string[]
      bytes: number
      digest: string
    }
  | {
      kind: 'resource-snapshot'
      correlationId: string
      snapshotDigest: string
      observedAt: string
    }
```

附件必须在发送前以可展开预览显示，用户可以移除。`ApprovedContext` 的摘要覆盖最终问题、附件列表、附件 digest、owner、profile、model 和 approval protocol version。前端摘要是体验优化，Rust 必须再次校验。

## 5. Model Capability Contract

### 5.1 能力层级

能力不是一个布尔值。每项能力必须记录支持状态、来源、更新时间和验证方式。

```ts
type CapabilitySupport =
  | 'supported'
  | 'unsupported'
  | 'unknown'
  | 'provider-required'

type CapabilitySource =
  | 'preset'
  | 'catalog'
  | 'model-probe'
  | 'user-override'
  | 'request-observed'

type CapabilityValue<T> = {
  value: T | null
  support: CapabilitySupport
  source: CapabilitySource
  observedAt: string | null
  expiresAt: string | null
}

type ModelCapabilities = {
  textInput: CapabilityValue<boolean>
  textOutput: CapabilityValue<boolean>
  streaming: CapabilityValue<boolean>
  toolCalling: CapabilityValue<boolean>
  parallelToolCalls: CapabilityValue<boolean>
  structuredOutput: CapabilityValue<boolean>
  jsonSchema: CapabilityValue<boolean>
  visionInput: CapabilityValue<boolean>
  audioInput: CapabilityValue<boolean>
  reasoning: CapabilityValue<boolean>
  reasoningEffort: CapabilityValue<ReasoningLevel[]>
  developerMessage: CapabilityValue<boolean>
  promptCaching: CapabilityValue<boolean>
  maxContextTokens: CapabilityValue<number>
  maxOutputTokens: CapabilityValue<number>
}
```

能力来源优先级：

```text
协议硬上限
  > Provider preset 默认
  > Model Catalog 结果
  > Model probe 结果
  > 用户覆盖
```

用户覆盖只能收窄或标记“已验证兼容”。用户不能通过开关把 `unknown` 变成 `supported` 后自动开放工具。未知能力可以继续普通文本对话，但阻断依赖该能力的请求。

### 5.2 Capability Snapshot

```ts
type ModelCapabilitySnapshot = {
  schemaVersion: 1
  providerInstanceId: string
  modelId: string
  protocol:
    | 'openai-chat-completions'
    | 'openai-responses'
    | 'anthropic-messages'
  capabilities: ModelCapabilities
  catalogRevision: string | null
  testedAt: string | null
  lastRequestSucceededAt: string | null
  status:
    | 'unknown'
    | 'catalog-known'
    | 'probe-passed'
    | 'request-succeeded'
    | 'stale'
    | 'failed'
}
```

快照不是永久事实。目录缓存建议 24 小时，能力 probe 建议 7 天或配置变化即失效。模型请求成功后只更新该请求实际观察到的能力，例如收到 tool call 才能记 `toolCalling=request-observed/supported`。

### 5.3 能力发现流程

```text
读取 preset
  → 读取本地 catalog cache
  → 可选调用 provider /models
  → 用户选择模型
  → 合并静态能力
  → 用户主动 Test model
  → 最小无上下文 capability probe
  → 保存公开 snapshot
```

模型目录探测不能发送终端文本、主机名、工作目录、命令历史、剪贴板或资源快照。Test model 默认使用零上下文短请求，用户必须点击按钮触发。对于产生费用的 Provider，设置页面必须显示“将产生一次模型请求”。

### 5.4 UI 需要显示的事实

模型选择器至少显示：

- Provider 名称和连接状态。
- Model ID 和来源。
- 上下文窗口与输出上限。
- `streaming`、`tool calling`、`structured output`、`vision`、`reasoning` 状态。
- 能力来源和更新时间。
- 当前选择是否为 `Unknown`。
- 本次 turn 实际使用的能力和降级结果。

“目录可见”“连接测试成功”“本次请求成功”必须是三个独立状态。

## 6. Reasoning Level 设计

### 6.1 用户语义

用户选择的是工作强度，不是 Provider 私有字段。

```ts
type ReasoningLevel = 'off' | 'minimal' | 'low' | 'medium' | 'high' | 'xhigh'

type ReasoningPreference = {
  requested: ReasoningLevel
  fallback: 'refuse' | 'provider-default' | 'lower'
}
```

默认值为 `medium` 仅对声明支持 reasoning 的模型生效。普通不支持 reasoning 的模型默认 `off`。首次选择不支持的等级时，UI 必须显示原因和实际替代策略。

### 6.2 统一语义

| 等级      | 目标               | 默认 reasoning token 预算 | UI 说明            |
| --------- | ------------------ | ------------------------: | ------------------ |
| `off`     | 不请求额外推理     |                         0 | 最快，直接回答     |
| `minimal` | 很短的规划和校验   |                     1,024 | 简单解释和格式转换 |
| `low`     | 轻量多步分析       |                     2,048 | 一般终端问题       |
| `medium`  | 标准 Agent 分析    |                     4,096 | 默认诊断           |
| `high`    | 更长规划和交叉检查 |                     8,192 | 复杂故障           |
| `xhigh`   | 最大允许推理预算   |                    16,384 | 复杂跨步骤任务     |

这些预算是宿主语义，不代表 Provider 一定使用同样的 token 数。最终有效预算必须受 `maxContextTokens`、`maxOutputTokens` 和 Provider 硬上限约束。

### 6.3 Provider Adapter 映射

```ts
type ReasoningMapping =
  | {
      protocol: 'openai-responses'
      field: 'reasoning.effort'
      values: Record<
        Exclude<ReasoningLevel, 'off'>,
        'minimal' | 'low' | 'medium' | 'high'
      >
    }
  | {
      protocol: 'anthropic-messages'
      field: 'thinking.budget_tokens'
      values: Record<Exclude<ReasoningLevel, 'off'>, number>
    }
  | {
      protocol: 'openai-chat-completions'
      field: 'provider-extension'
      values: Record<Exclude<ReasoningLevel, 'off'>, unknown>
    }
  | {
      protocol: 'unsupported'
      field: null
      values: Record<ReasoningLevel, never>
    }
```

规则：

1. `off` 不发送 reasoning 私有字段。
2. Adapter 没有明确映射时，不能把通用等级伪装成 `temperature`。
3. `fallback=refuse` 时能力不满足直接拒绝请求。
4. `fallback=provider-default` 只允许用户主动选择，事件中记录 `requested=high, applied=provider-default`。
5. `fallback=lower` 只能降到 capability snapshot 声明支持的最高等级，并在发送前提示。
6. 每个 Model Step 记录 `requestedReasoning` 和 `appliedReasoning`。
7. 不把隐藏推理 token 或 chain-of-thought 写入前端、日志、SQLite 或 evidence。
8. Provider 返回的公开 `reasoning_summary` 可以展示为摘要。没有摘要时显示“模型正在分析”，不能模拟内部思考内容。

```ts
type AppliedReasoning = {
  requested: ReasoningLevel
  applied: ReasoningLevel | 'provider-default' | 'unsupported'
  adapterField: string | null
  budgetTokens: number | null
  fallback: 'none' | 'provider-default' | 'lower' | 'refused'
}
```

### 6.4 前端交互

模型选择器下方显示“思考等级”菜单。每个选项显示：

- 是否支持。
- 预计响应速度标签。
- 预计 token 预算。
- 能力来源。
- 不支持时的原因。

运行中显示：

```text
DeepSeek · medium
正在分析 · 4,096 预算
```

完成后显示：

```text
请求 medium · 实际 provider-default
```

用户可以展开步骤详情查看请求耗时、工具次数、输入输出 usage 和降级原因。不能显示模型隐藏推理文本。

## 7. Agent Harness 架构

### 7.1 分层

```text
ConversationPanel
  └─ useAgentSession()
      └─ AgentHarnessClient
          └─ Tauri IPC
              └─ AgentHarness
                  ├─ SessionRegistry
                  ├─ TurnCoordinator
                  ├─ ModelDriver
                  │   ├─ CapabilityResolver
                  │   └─ ProtocolAdapter
                  ├─ ToolRegistry
                  ├─ PermissionBroker
                  ├─ ContextAssembler
                  ├─ BudgetController
                  ├─ CancellationRegistry
                  ├─ SurfaceProjector
                  └─ PublicEventJournal
```

### 7.2 Harness 生命周期

```text
session.create
  → turn.start
  → context.approved
  → model.step.start
  → model.step.delta*
  → model.tool_call
  → tool.permission
  → tool.start
  → tool.progress*
  → tool.result
  → render.commit
  → model.step.start
  → model.step.delta*
  → final.answer
  → turn.complete
```

失败路径：

```text
任何 step
  → step.failed
  → turn.failed
  → cancellation cleanup
  → surface 保留最后一个有效快照
```

### 7.3 Harness 不变量

- 一个 `sessionId` 每次最多一个活动 turn。
- 一个 `turnId` 的 step index 单调递增。
- 一个 `requestId` 只能绑定一个 Model Step。
- 一个 `toolCallId` 只能执行一次。
- 工具执行前必须通过 `ToolRegistry`、owner、能力和预算检查。
- 工具返回后必须再次检查 owner 和 generation。
- 关闭面板不会删除已结束 turn。
- 切 tab、重连或关闭标签页会使旧 owner 失效。
- 迟到事件不能写入新 turn。
- A2UI commit 失败不能被记录为工具成功。
- 用户主动 Retry 必须创建新的 turnId 和 requestId。

### 7.4 工具权限等级

```ts
type ToolRisk = 'read-only' | 'user-confirmed' | 'destructive'

type ToolDescriptor = {
  name: string
  version: string
  description: string
  inputSchema: JsonSchema
  outputSchema: JsonSchema
  risk: ToolRisk
  requiredCapabilities: string[]
  supportsCancellation: boolean
  maxDurationMs: number
  maxOutputBytes: number
}
```

第一阶段注册：

| 工具                      | 风险        | 参数 | 读取范围                             |
| ------------------------- | ----------- | ---- | ------------------------------------ |
| `inspect_server_resource` | `read-only` | `{}` | 当前已绑定 SSH host 的受控资源       |
| `inspect_processes`       | `read-only` | `{}` | 当前已绑定 SSH host 的白名单进程探针 |
| `inspect_logs`            | `read-only` | `{}` | 当前已绑定 SSH host 的白名单日志探针 |

工具不能接受 `hostId`、`sessionId`、`command` 或任意路径作为模型参数。宿主从 owner 注入目标。新增写入工具必须新增 ADR、用户确认 UI、反悔窗口和独立验收。

## 8. 事件协议

### 8.1 公共事件

```ts
type AgentEvent =
  | {
      type: 'session.created'
      sessionId: AgentSessionId
      owner: OwnerIdentity
    }
  | {
      type: 'turn.started'
      sessionId: AgentSessionId
      turnId: AgentTurnId
      owner: OwnerIdentity
    }
  | {
      type: 'model.started'
      sessionId: AgentSessionId
      turnId: AgentTurnId
      stepId: AgentStepId
      requestId: string
      modelId: string
      reasoning: AppliedReasoning
    }
  | {
      type: 'model.delta'
      sessionId: AgentSessionId
      turnId: AgentTurnId
      stepId: AgentStepId
      text: string
    }
  | {
      type: 'model.reasoning-summary'
      sessionId: AgentSessionId
      turnId: AgentTurnId
      stepId: AgentStepId
      text: string
    }
  | {
      type: 'tool.requested'
      sessionId: AgentSessionId
      turnId: AgentTurnId
      stepId: AgentStepId
      toolCallId: string
      name: string
      arguments: Record<string, unknown>
    }
  | {
      type: 'tool.started' | 'tool.progress'
      sessionId: AgentSessionId
      turnId: AgentTurnId
      stepId: AgentStepId
      toolCallId: string
      message: string
    }
  | {
      type: 'tool.finished'
      sessionId: AgentSessionId
      turnId: AgentTurnId
      stepId: AgentStepId
      toolCallId: string
      ok: boolean
      outputDigest: string | null
      summary: string
    }
  | {
      type: 'surface.commit'
      sessionId: AgentSessionId
      turnId: AgentTurnId
      stepId: AgentStepId
      surfaceId: string
      revision: number
      snapshotDigest: string
      schemaValid: boolean
    }
  | {
      type: 'turn.completed' | 'turn.failed' | 'turn.cancelled'
      sessionId: AgentSessionId
      turnId: AgentTurnId
      reason?: PublicFailure
    }
```

### 8.2 事件完整性

事件由 Rust 产生 `sequence`。前端只接受同一 session、turn、owner 和更大 sequence 的事件。缺口、重复和错误类型都显示为 `incomplete`，不能自动补成成功。

```ts
type AgentEventEnvelope = {
  schemaVersion: 1
  sequence: number
  emittedAt: string
  sessionId: string
  turnId: string
  owner: OwnerIdentity
  event: AgentEvent
}
```

## 9. 关键 TypeScript 草案

### 9.1 Capability Resolver

```ts
export interface CapabilityResolver {
  resolve(input: {
    providerInstanceId: string
    modelId: string
    forceRefresh?: boolean
  }): Promise<ModelCapabilitySnapshot>

  invalidate(providerInstanceId: string, modelId: string): void
}

export function canUseReasoning(
  snapshot: ModelCapabilitySnapshot,
  requested: ReasoningLevel,
): boolean {
  if (requested === 'off') return true
  const value = snapshot.capabilities.reasoningEffort
  return (
    value.support === 'supported' && value.value?.includes(requested) === true
  )
}
```

### 9.2 Reasoning Mapping

```ts
export function resolveReasoning(
  requested: ReasoningPreference,
  snapshot: ModelCapabilitySnapshot,
  adapter: ProtocolAdapter,
): Result<AppliedReasoning, PublicFailure> {
  if (requested.requested === 'off') {
    return ok({
      requested: 'off',
      applied: 'off',
      adapterField: null,
      budgetTokens: 0,
      fallback: 'none',
    })
  }
  const mapping = adapter.mapReasoning(requested.requested, snapshot)
  if (mapping.ok) return mapping
  if (requested.fallback === 'provider-default') {
    return ok({
      requested: requested.requested,
      applied: 'provider-default',
      adapterField: null,
      budgetTokens: null,
      fallback: 'provider-default',
    })
  }
  if (requested.fallback === 'lower') {
    return adapter.lowerToSupported(requested.requested, snapshot)
  }
  return err({ kind: 'capability-unsupported', message: mapping.reason })
}
```

### 9.3 Agent Harness

```ts
export interface AgentHarness {
  createSession(input: {
    owner: OwnerIdentity
    profileId: string
  }): Promise<AgentSession>

  startTurn(input: {
    sessionId: AgentSessionId
    owner: OwnerIdentity
    question: string
    context: ApprovedContext
    reasoning: ReasoningPreference
  }): Promise<{ turnId: AgentTurnId }>

  cancel(input: {
    sessionId: AgentSessionId
    turnId: AgentTurnId
    reason: 'user' | 'owner-changed' | 'panel-closed' | 'timeout'
  }): Promise<void>

  approveTool(input: {
    sessionId: AgentSessionId
    turnId: AgentTurnId
    toolCallId: string
    approved: boolean
  }): Promise<void>

  subscribe(listener: (event: AgentEventEnvelope) => void): () => void
}
```

### 9.4 Conversation UI 投影

```ts
type ConversationProjection = {
  messages: MessageProjection[]
  activeTurnId: string | null
  model: {
    provider: string
    modelId: string
    capabilities: ModelCapabilitySnapshot | null
    reasoning: ReasoningPreference
    applied: AppliedReasoning | null
  }
  steps: AgentStep[]
  surface: {
    surfaceId: string | null
    latestRevision: number
    snapshotDigest: string | null
  }
}

function reduceAgentEvent(
  state: ConversationProjection,
  envelope: AgentEventEnvelope,
): ConversationProjection {
  if (envelope.sequence <= lastSequence(state, envelope.sessionId)) {
    return state
  }
  if (!sameOwner(envelope.owner, activeOwner(state))) {
    return markStale(state, envelope)
  }
  return applyTypedEvent(state, envelope)
}
```

## 10. 关键 Rust 草案

### 10.1 能力和 Adapter

```rust
#[derive(Debug, Clone, Serialize, Deserialize)]
#[serde(rename_all = "kebab-case")]
pub enum ReasoningLevel {
    Off,
    Minimal,
    Low,
    Medium,
    High,
    Xhigh,
}

#[derive(Debug, Clone, Serialize, Deserialize)]
pub struct ModelCapabilities {
    pub text_input: CapabilityValue<bool>,
    pub text_output: CapabilityValue<bool>,
    pub streaming: CapabilityValue<bool>,
    pub tool_calling: CapabilityValue<bool>,
    pub structured_output: CapabilityValue<bool>,
    pub vision_input: CapabilityValue<bool>,
    pub reasoning: CapabilityValue<bool>,
    pub reasoning_efforts: CapabilityValue<Vec<ReasoningLevel>>,
    pub max_context_tokens: CapabilityValue<u32>,
    pub max_output_tokens: CapabilityValue<u32>,
}

#[async_trait]
pub trait ProtocolAdapter: Send + Sync {
    fn protocol(&self) -> ApiProtocol;
    fn map_reasoning(
        &self,
        requested: ReasoningLevel,
        capabilities: &ModelCapabilities,
    ) -> Result<AppliedReasoning, ProviderError>;
    fn build_request(
        &self,
        input: AdapterInput,
    ) -> Result<HttpRequestSpec, ProviderError>;
    fn decode_stream_line(&self, line: &str) -> Result<Vec<ModelEvent>, ProviderError>;
}
```

### 10.2 Harness Runtime

```rust
pub struct AgentHarness {
    sessions: SessionRegistry,
    providers: ProviderRegistry,
    tools: ToolRegistry,
    cancels: CancellationRegistry,
    events: EventJournal,
}

impl AgentHarness {
    pub async fn start_turn(
        &self,
        request: StartTurnRequest,
        emit: impl Fn(AgentEvent) + Send + Sync + 'static,
    ) -> Result<StartTurnResponse, HarnessError> {
        let session = self.sessions.require_owner(&request.session_id, &request.owner)?;
        let capability = self.providers.resolve_capability(
            &request.provider_instance_id,
            &request.model_id,
        ).await?;
        let reasoning = resolve_reasoning(&request.reasoning, &capability)?;
        let turn = session.begin_turn(request.owner, request.context)?;
        let cancel = self.cancels.register(&turn.id)?;

        let result = self.run_turn(turn, reasoning, cancel, emit).await;
        self.cancels.finish(&request.turn_id);
        result
    }
}
```

### 10.3 Tool Gate

```rust
pub fn authorize_tool(
    descriptor: &ToolDescriptor,
    call: &ToolCall,
    owner: &OwnerIdentity,
    capabilities: &ModelCapabilities,
    budget: &BudgetState,
) -> Result<ToolAuthorization, HarnessError> {
    if !capabilities.tool_calling.is_supported() {
        return Err(HarnessError::CapabilityUnsupported("tool-calling"));
    }
    if call.name != descriptor.name {
        return Err(HarnessError::UnknownTool);
    }
    descriptor.schema.validate(&call.arguments)?;
    descriptor.ensure_owner(owner)?;
    budget.reserve_tool(descriptor)?;
    Ok(ToolAuthorization {
        owner: owner.clone(),
        permission: descriptor.permission,
    })
}
```

## 11. IPC 设计

### 11.1 新增命令

```text
ai_capabilities_get(providerInstanceId, modelId, forceRefresh)
ai_models_discover(providerInstanceId)
ai_model_test(providerInstanceId, modelId, requestId)
ai_harness_session_create(owner, profileId)
ai_harness_turn_start(sessionId, owner, question, context, reasoning)
ai_harness_tool_approve(sessionId, turnId, toolCallId, approved)
ai_harness_cancel(sessionId, turnId, reason)
ai_harness_event_subscribe(sessionId)
```

命令返回公开 DTO。secret、原始 Provider body、隐藏 reasoning 和原始 SSH 输出不出 IPC。

### 11.2 Profile 参数快照

每次 turn 开始时冻结：

```ts
type RequestPolicySnapshot = {
  profileId: string
  providerInstanceId: string
  modelId: string
  capabilitiesDigest: string
  reasoning: ReasoningPreference
  appliedReasoning: AppliedReasoning
  maxContextTokens: number | null
  maxOutputTokens: number
  tools: string[]
  owner: OwnerIdentity
}
```

配置在运行中变化不会修改活动 turn。下一轮读取新配置。

## 12. 数据库和缓存

### 12.1 Provider 和模型表

```sql
CREATE TABLE ai_model_capability_snapshots (
  provider_instance_id TEXT NOT NULL,
  model_id TEXT NOT NULL,
  schema_version INTEGER NOT NULL,
  capabilities_json TEXT NOT NULL,
  catalog_revision TEXT,
  status TEXT NOT NULL,
  observed_at INTEGER,
  expires_at INTEGER,
  PRIMARY KEY (provider_instance_id, model_id)
);

CREATE TABLE ai_agent_sessions (
  id TEXT PRIMARY KEY,
  tab_id TEXT NOT NULL,
  backend_session_id TEXT,
  profile_id TEXT NOT NULL,
  created_at INTEGER NOT NULL,
  updated_at INTEGER NOT NULL,
  status TEXT NOT NULL
);

CREATE TABLE ai_agent_turns (
  id TEXT PRIMARY KEY,
  session_id TEXT NOT NULL,
  question TEXT NOT NULL,
  policy_snapshot_json TEXT NOT NULL,
  status TEXT NOT NULL,
  started_at INTEGER NOT NULL,
  finished_at INTEGER,
  FOREIGN KEY (session_id) REFERENCES ai_agent_sessions(id) ON DELETE CASCADE
);
```

消息正文和报告可以沿用当前线程存储策略。隐藏 reasoning 不落库。能力快照允许缓存，但必须可以整体清除，不能把 Provider 原始响应写入数据库。

### 12.2 缓存失效

以下情况立即使 capability snapshot 失效：

- endpoint 变化。
- provider instance credential generation 变化。
- model ID 变化。
- adapter 版本变化。
- 用户手动点击刷新。
- Provider 返回能力不兼容错误。

## 13. UI 设计

### 13.1 右栏结构

```text
AI 助手
├── 会话头部
│   ├── Provider / Model 选择
│   ├── 能力摘要
│   └── 思考等级
├── 消息时间线
│   ├── 用户问题
│   └── 助手 turn
│       ├── 思考状态（不展示隐藏思维链）
│       ├── 工具步骤
│       ├── A2UI 过程卡
│       ├── 最终回答
│       └── 复制 / 引用 / 重试
└── 底部输入
    ├── 上下文附件
    ├── 发送 / 停止
    └── 查看发送内容
```

### 13.2 能力摘要

模型选择器旁显示紧凑标签：

```text
DeepSeek · medium · 128k context · tools
```

点击后展开完整能力来源。`unknown` 使用问号状态，不能以绿色“支持”显示。

### 13.3 步骤展示

每个模型和工具步骤显示：

- 状态。
- 名称。
- 目标主机。
- 请求耗时。
- 参数摘要。
- 输出摘要和 digest。
- 重试、取消和失败原因。

工具参数只显示经过白名单的摘要。`inspect_server_resource` 显示 `{}`，不能显示隐含的 SSH 密钥、host secret 或命令行。

### 13.4 结果操作

最终回答支持：

- 复制 Markdown。
- 复制纯文本。
- 复制 JSON 报告。
- 引用本轮报告到下一问。
- 重新运行同一问题。
- 选择新的思考等级后重新运行。

重试创建新 turn。旧 turn 保留并标记“由 turn X 重试”。

## 14. ADR

### ADR-HARNESS-001 · Harness 拥有执行生命周期

**状态**：接受。

**决策**：React 只做投影。Session、turn、step、取消、owner、预算和工具执行由 Rust Harness 与前端薄客户端共同维护。

**原因**：把循环写在组件中会导致切视图卸载、重复工具调用、旧事件写入新消息和取消竞态。

**拒绝方案**：在 `ConversationPanel` 内直接串联模型请求和工具请求。

### ADR-HARNESS-002 · 能力发现优先于参数编辑

**状态**：接受。

**决策**：模型选择后先解析 capability snapshot，再渲染 reasoning、tool、structured output 等设置。未知能力按保守规则处理。

**原因**：一个通用“思考等级”开关不能代表所有 Provider 的请求字段。

**拒绝方案**：前端固定展示所有选项，后端静默丢字段。

### ADR-HARNESS-003 · 通用 reasoning level 映射到 Provider 私有协议

**状态**：接受。

**决策**：UI 使用稳定的六级语义，Adapter 负责映射，记录 requested/applied/fallback。无法表达时拒绝或按用户选定 fallback。

**拒绝方案**：把 reasoning 当作 temperature，或将未知字段直接塞进 JSON。

### ADR-HARNESS-004 · 不暴露隐藏思维链

**状态**：接受。

**决策**：界面展示“分析中”、耗时、token usage、工具步骤和 Provider 明确提供的摘要。原始 hidden reasoning 不进 renderer、日志、SQLite 或 evidence。

**拒绝方案**：把 reasoning token 当作普通流文本展示。

### ADR-HARNESS-005 · 工具能力与工具权限分开

**状态**：接受。

**决策**：模型 capability 只能说明模型能发 tool call。Tool Registry 和 Permission Broker 决定 Terminal 是否允许执行。两者都通过才执行。

**拒绝方案**：模型声明支持工具就自动开放 Shell 或 SSH。

### ADR-HARNESS-006 · A2UI 是投影层

**状态**：接受。

**决策**：A2UI surface 只消费经过 owner、revision、schema 和 digest 校验的宿主结果。它不能启动 Agent step，也不能决定工具权限。

**拒绝方案**：从 GenUI action 反向调用任意 Agent 工具。

### ADR-HARNESS-007 · 每个 turn 冻结能力和策略快照

**状态**：接受。

**决策**：turn 开始时冻结 profile、model、capability digest、reasoning mapping、tools、owner 和 budgets。配置变化只影响下一轮。

**拒绝方案**：运行中动态读取当前设置，导致同一 turn 前后参数不一致。

### ADR-HARNESS-008 · 取消和重试按 turn/request 隔离

**状态**：接受。

**决策**：取消只影响一个 turn 和其中的 requestIds。Retry 创建新 turn，不自动重发已送出的请求。迟到事件按 sequence 和 owner 丢弃。

**拒绝方案**：按 profile 全局取消或用单一全局 abort controller。

### ADR-HARNESS-009 · 保留现有 Rust Provider Core，Rig 只作为可选 Adapter

**状态**：接受。

**决策**：Terminal 的 `ModelDriver`、CredentialResolver、endpoint policy、取消和 Tauri IPC 继续是主边界。若后续引入 `rig-core`，只能实现 `ProtocolAdapter` 或独立 POC，不整体移植 Agent CLI。

**拒绝方案**：把完整 agent-harness-lab 或 Rig Agent runtime 直接塞入桌面应用。

### ADR-HARNESS-010 · 证据按事实层分离

**状态**：接受。

**决策**：能力目录、连接测试、模型请求成功、工具执行、A2UI 渲染和平台 GUI 证据分开记录。任何一个层级不能替代另一个。

**拒绝方案**：用模型目录或 fake HTTP PASS 宣称真实 Agent 闭环通过。

## 15. DS 实施顺序

### Slice 0 · 基线与类型

文件：

- `src-tauri/src/ai/capabilities.rs`
- `src-tauri/src/ai/catalog.rs`
- `src-tauri/src/ai/harness.rs`
- `packages/frontend/src/features/ai/agent-types.ts`

验收：

- 新 DTO 可序列化。
- feature-off 构建不注册 AI command。
- 旧 `ai_model_profiles` 继续可读。

### Slice 1 · 能力查询和模型选择

文件：

- `src-tauri/src/ai/profile.rs`
- `src-tauri/src/ai/mod.rs`
- `packages/frontend/src/features/ai/ai-ipc.ts`
- `packages/frontend/src/features/ai/conversation/ConversationSetup.tsx`

验收：

- Provider preset、catalog、probe 三类来源可区分。
- UI 显示能力来源和更新时间。
- unknown 能力不显示为 supported。
- 切换模型会清除当前 turn 的可选附件和审批。

### Slice 2 · Reasoning Adapter

文件：

- `src-tauri/src/ai/adapter.rs`
- `src-tauri/src/ai/prompt.rs`
- `packages/frontend/src/features/ai/reasoning.ts`
- `packages/frontend/src/features/ai/conversation/ConversationSetup.tsx`

验收：

- `off` 不发送 reasoning 字段。
- 支持的模型收到正确私有字段。
- 不支持的模型按 fallback 策略拒绝或明确降级。
- Model Step 记录 requested/applied。
- 不出现 hidden reasoning 原文。

### Slice 3 · Harness Session/Turn/Step

文件：

- `src-tauri/src/ai/harness.rs`
- `src-tauri/src/ai/events.rs`
- `packages/frontend/src/features/ai/agent-harness.ts`
- `packages/frontend/src/features/ai/conversation/thread.ts`

验收：

- 一次 turn 能显示模型步骤、工具步骤、render 步骤和最终回答。
- 同一 turn 的 sequence 单调。
- Duplicate tool call 只执行一次。
- 关闭右栏和切 tab 能取消。

### Slice 4 · Tool Registry 与 A2UI

文件：

- `src-tauri/src/ai/tools.rs`
- `packages/frontend/src/features/genui/resource-tool.ts`
- `packages/frontend/src/features/genui/live-resource.ts`
- `packages/frontend/src/features/ai/conversation/ConversationTool.tsx`

验收：

- 资源、进程、日志工具只有受控参数。
- owner/generation/revision/schema 检查全部生效。
- 工具失败不显示成功。
- A2UI 过程卡不会因为切换 Chat/Reports 卸载。

### Slice 5 · 持久化和复制

文件：

- `src-tauri/src/ai/migrations.rs`
- `packages/frontend/src/features/ai/conversation/store.ts`
- `packages/frontend/src/features/ai/conversation/ConversationCopyDialog.tsx`

验收：

- 旧 turn 可读。
- hidden reasoning 不落库。
- 报告可复制 Markdown、纯文本和 JSON。
- 重试保留旧 turn 并建立新 turn 关联。

### Slice 6 · 真实验收

验收顺序：

1. fake Provider 验证能力矩阵、reasoning mapping、流式和取消。
2. 真实 Provider 验证模型目录、连接测试、普通文本和 reasoning applied。
3. macOS Tauri 验证模型步骤、工具步骤、A2UI、报告、复制和关闭焦点。
4. Windows WebView2、Linux WebKitGTK 验证 UI 和受控本地 SSH 工具。
5. 失败、超时、重复工具、切 tab、同 tab 重连和旧事件丢弃。

## 16. 验收矩阵

| 区域        | 正向验收                      | 负向验收                            | 证据                     |
| ----------- | ----------------------------- | ----------------------------------- | ------------------------ |
| Capability  | preset/catalog/probe 来源可见 | unknown 不得开 reasoning/tool       | capability snapshot JSON |
| Reasoning   | 六级菜单和 applied 记录       | 不支持映射拒绝或明确降级            | request body + event     |
| Context     | 预览与摘要一致                | 修改后旧 approval 失效              | digest mismatch          |
| Harness     | model → tool → render → final | duplicate tool、错误 step、迟到事件 | event journal            |
| Owner       | A→B→A、同 tab 重连            | 旧结果不写新 surface                | stale-owner event        |
| Cancel      | 停止模型、停止工具、关闭右栏  | 取消后无第二次请求                  | request ledger           |
| A2UI        | 中间卡片增量更新              | schema invalid 不报成功             | surface commit           |
| Persistence | 重启后历史和报告可读          | hidden reasoning 和 secret 不存在   | DB scan                  |
| GUI         | macOS/Windows/Linux           | 平台缺失必须 `NOT_RUN`              | native harness JSON      |
| Security    | 端点、Vault、工具权限         | 任意 shell、host 参数、key 泄露     | negative test            |

### 16.1 资格判定

```text
PASS
  = capability + reasoning + harness + tool + owner + cancel + GUI evidence 全部通过

PARTIAL
  = 已实现但某个平台或真实 Provider 尚未运行

NOT_RUN
  = 缺少凭据、平台或环境，不得折算为 PASS

FAIL
  = 任何安全边界、owner 隔离、取消或能力映射错误
```

## 17. 交付要求

DS 开始实现前必须先提交以下设计变更：

- 将 `68-ai-provider-core-detailed-design.md` 中 P1/P2 能力状态升级为与本设计一致的目标状态。
- 在 Terminal 仓库新增对应 ADR，并链接本文件。
- 给出 capability snapshot、reasoning mapping 和 AgentEvent 的 fixture。
- 先实现 fake Provider 和 reducer，再接真实 Provider。
- 每个 slice 独立 Draft PR，禁止把模型能力、Harness、工具权限和 UI 重构压进一个不可审查 PR。
- 不得在没有能力快照和实际请求 evidence 时把思考等级标记为“支持”。

## 18. 完成定义

以下条件全部满足才称为 Agent Harness 设计完成：

- 设置页可以看到 Provider、模型、能力来源和更新时间。
- 右栏可以选择思考等级并显示实际应用等级。
- 一个 turn 能显示完整模型步骤、工具步骤、A2UI 过程卡和最终报告。
- 工具权限与模型能力分离，模型不能指定 host、session、command 或 secret。
- 取消、重试、切 tab、重连和关闭侧栏不会串写旧事件。
- 报告可复制，历史 turn 可回读，隐藏思维链不出现在任何持久化或证据中。
- fake Provider、真实 Provider 和三平台原生 GUI 证据分开记录。
- feature-off、旧数据库和现有 Terminal PTY/SFTP/Inspector 路径保持可用。
