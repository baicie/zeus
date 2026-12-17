# Zeus RC 收口详细设计

版本：2026-12-06
状态：设计交付，供 DS 按阶段实施
范围：`zeus`、`zeus-ui`、`terminal` 三仓
目标：在不引入新平台、不扩大到 GA 的前提下，完成 RC 级真实 AI 闭环、请求隔离、三平台 GUI 修复、Core 依赖门禁恢复和跨仓候选闭包。

> 本文基于 `~/Downloads/zeus-rc-closeout-2026-12-06.md` 以及 2026-12-06 的三仓基线整理。附件是执行任务书，不是验收证明。文中标为“已知事实”的内容来自已有 CI、测试或提交记录。未标为 PASS 的内容必须由 DS 实施后重新取证。

## 1. 设计边界

### 1.1 本轮必须解决的问题

1. Core 生产依赖审计恢复为可通过状态，并让 Release Canary 能走到既有后续门禁。
2. Terminal 真实模型从自然语言开始，自主选择受控资源工具，经授权 SSH 取得真实数据，生成合法 GenUI 意图并进入现有 renderer。
3. 跨主机切换、同 tab 重连、重复刷新、关闭 surface 时，旧请求不能污染新 owner，也不能取消无关请求。
4. 复现并修复既有的 uptime 跨平台问题和 Linux `ddq16-reconnect-reset` 问题。
5. 统一三仓候选、Core/UI 配对、Terminal 消费版本、schema digest 和验收证据，形成可复核的 RC manifest。
6. 通过既有 Release preflight 和不可变版本恢复完成回滚设计。

### 1.2 本轮明确不做的事情

- 不新增第二套 GenUI 协议，不新增通用 Agent Harness。
- 不把 Terminal IPC、模型 provider 或 SSH 代码放入 `zeus-ui`。
- 不修改 Core 公共 API 来支持 GenUI。
- 不实现任意 shell 执行、任意主机选择、横向主机发现或自动处置。
- 不发布 npm，不创建正式 Tag，不移动 dist-tag，不部署生产，不改 ruleset。
- 不把 deterministic fixture、recorded replay 或浏览器测试写成真实模型或原生 GUI 通过。
- 不把 48 小时观察、A2 历史 Bundle、完整灾难恢复资格、J4 资产退役纳入本轮 RC 门禁。它们属于 BETA/PRODUCTION 议题。

### 1.3 分支与工作树规则

DS 必须为每个仓库使用独立 worktree 和 `codex/` 前缀分支。先 `git fetch`，再记录实际 `origin/main`。不得覆盖有用户修改的工作树。每个根因独立提交，跨仓依赖通过候选 manifest 和 PR URL 绑定。所有结果都要记录 `sourceCommit`、`testedTree` 和实际运行的候选 digest。

## 2. 2026-12-06 基线与工程判断

| 仓库              | main SHA                                   | 已知结果                                                                                          | 当前判断                                         |
| ----------------- | ------------------------------------------ | ------------------------------------------------------------------------------------------------- | ------------------------------------------------ |
| `baicie/zeus`     | `4de54f120b265fa3b9646eae67c200ae00a2a0bc` | Docs、Compiler Native Matrix、Notify Demo 成功。CI 与 Release Canary 在 production audit 阶段失败 | `RC_NO_GO`，先修依赖审计                         |
| `baicie/zeus-ui`  | `df78a24d8d60ad1404df5da5ef6808db4df1e692` | UI CI、Docs、AI Workbench Image、Notify Demo 成功                                                 | GenUI MVP 已实现，需配合 Terminal 做 live 闭环   |
| `baicie/terminal` | `81819e51b110b86a69957c7a5810c9fd70cf679f` | main CI 成功。资源卡 macOS 真实 SSH 6/6，Terminal #220 定向测试 32 files / 257 tests              | owner 隔离和资源卡基础已存在，原生全场景仍需取证 |

### 2.1 已确认的现有能力

#### Core

- `pnpm audit:prod` 是 CI `lint-and-check` 和 Release preflight 的生产依赖门禁。
- 根 `package.json` 已存在 `pnpm.overrides.cross-spawn = 7.1.0`。
- 现有发布组、Native 组、`meta/release/pairing/` 和 `meta/release/historical-latest.json` 是运行时输入，不能删除或移动。
- `scripts/release/release-canary.ts`、`scripts/check/check-release-pairing.ts`、`scripts/check/check-ui-pairing.ts` 是优先复用的入口。

#### UI

- `zeus-ui/packages/genui/src/schema/` 已有固定的 A2UI upstream schema、Basic catalog、LICENSE/NOTICE 和 Ajv standalone 生成产物。
- `packages/genui/src/limits.ts` 已限制消息字节数、JSON 深度、图深度、组件数、表格行列、图表点数和日志大小。
- `packages/genui/src/protocol.ts` 先调用官方 schema validator，再执行版本、结构、规模和 catalog 语义检查。
- `controller.ts`、`surface.ts`、`bindings.ts` 已提供 create、mount、applyMessage、updateData、dispatchAction、dispose 这组能力。
- 既有浏览器测试 15/15 覆盖 Chromium、Firefox、WebKit。17/17 包测试来自当前 UI 记录。

#### Terminal

- 资源卡已接入现有 Inspector probe 和 SSH session。
- `packages/frontend/src/features/genui/inspector-owner.ts` 已以 generation、hostId、sessionId 和 requestId 过滤迟到结果，并对 refresh 做 single-flight。
- `tauri-inspector-exec.ts` 已有 `try/finally` 清理方向，DS 需要补齐并发、取消和新旧 request 的边界验证。
- 当前 Terminal 版本固定消费 UI `f3326dfa` 生成的 11 个 tarball，不能回退到 `latest` 或浮动 main。

### 2.2 已确认的缺口

| 缺口                                             | 真实影响                             | 处理阶段 | 证据状态         |
| ------------------------------------------------ | ------------------------------------ | -------- | ---------------- |
| `cross-spawn` advisory 及完整 audit 结果未闭合   | 阻断 Core CI 和 Release Canary       | A        | FAIL             |
| 自然语言到真实 provider tool call 未运行         | 不能证明模型自主选择受控工具         | B        | NOT_RUN          |
| 真实 SSH 数据进入合法 GenUI surface 未运行       | 不能把资源卡视为真实 AI 闭环         | B        | NOT_RUN          |
| 双主机、同 tab 重连原生时序未运行                | 单测不能代表桌面时序                 | C        | NOT_RUN          |
| Windows/Linux 整套 GUI 仍有历史失败或缺截图      | 不能宣称三平台全绿                   | D        | PARTIAL          |
| Windows uptime oracle 使用 macOS `sysctl` 的风险 | 可能误把 harness 缺陷当产品缺陷      | D        | UNCONFIRMED      |
| Linux `ddq16-reconnect-reset`                    | 连接和 renderer readiness 可能有竞态 | D        | FAIL/UNCONFIRMED |
| 三仓候选和证据的 commit/digest 可能混用          | 发布后无法复核真实输入               | E        | PARTIAL          |

附件中的工程成熟度百分比是阶段估算，不是通过率。DS 不得在最终报告中把百分比相加或作为门禁。

## 3. 总体架构

### 3.1 跨仓边界

```text
zeus
  compiler / runtime / package release / release preflight
        │ published immutable Core artifacts
        ▼
zeus-ui
  A2UI schema / catalog / deterministic renderer / surface state
        │ fixed UI tarballs and package manifest
        ▼
terminal
  provider adapter / tool registry / SSH authorization / Inspector probe
  / owner lifecycle / Tauri IPC / native GUI
```

`zeus-ui` 只接受结构化的 A2UI 消息和宿主传入的数据，不知道模型 provider 和 Terminal IPC。`terminal` 负责把 provider 输出限制成已注册的工具与 GenUI 意图，再交给 UI renderer。`zeus` 只维护编译器、运行时、发布和依赖门禁。

### 3.2 真实闭环数据流

```text
用户自然语言
  -> 现有 Terminal model adapter
  -> 受控 resource tool registry
  -> host authorization + active SSH session
  -> 现有 Inspector probe
  -> typed ResourceSnapshot + provenance
  -> model UI intent / approved A2UI message
  -> zeus-ui official schema + catalog + limits
  -> GenUI surface / action dispatcher
  -> refresh / retry 复用同一 owner
```

模型不能声明 `hostId`、`sessionId`、任意 command 或权限。owner 由宿主在 tool call 创建时注入。资源数值始终来自真实 probe。模型只决定已白名单的组件意图、绑定路径和 action 名称。

## 4. A 设计。Core 依赖审计与 Release 门禁

### 4.1 根因核对

DS 先在 Core 当前 main 的干净环境运行以下命令，并保存脱敏结果。

```bash
pnpm install --frozen-lockfile
pnpm audit --prod --json > temp/audit-prod.json
pnpm why cross-spawn
pnpm list cross-spawn --depth 20
```

确认以下事实后再改版本。

- vulnerable path 是否仍为 `packages/tooling/eslint-plugin > eslint > cross-spawn`。
- advisory 的受影响范围、修复版本和 Windows 条件是否与当前 registry 元数据一致。
- 7.1.1、7.1.2 的 Node engines、包内容和 Windows spawn 行为是否兼容当前 Node/pnpm。
- 除 cross-spawn 外是否还有 high 或 critical。不得只盯单个 advisory。

优先顺序是升级直接上游。上游无法解除锁定时才使用最小范围 override。当前 `7.1.0` 只能作为基线，不应直接写成最终修复结论。建议先验证 7.1.2，再根据当时 Registry 和 audit 输出决定是否采用 7.1.1 或更高 7.x 版本。

### 4.2 依赖修复实现

只允许修改以下输入。

- `package.json` 中直接上游版本或最小 `pnpm.overrides`。
- `pnpm-lock.yaml` 中与该选择直接相关的 resolution、integrity 和 importer。
- `packages/tooling/eslint-plugin` 相关兼容测试。
- 必要的依赖修复说明文档。

禁止借机刷新整个 lockfile。若上游升级导致非目标包漂移，拆分为独立变更并重新审查。

### 4.3 验证矩阵

| 检查              | 断言                                                                     | 证据                         |
| ----------------- | ------------------------------------------------------------------------ | ---------------------------- |
| frozen install    | 干净环境成功                                                             | install log、lockfile digest |
| production audit  | high/critical 为 0，其他项逐项解释                                       | 脱敏 JSON                    |
| package graph     | 所有 `cross-spawn` resolution 都是允许版本                               | `pnpm why/list`              |
| Windows 参数兼容  | 带空格和特殊字符的普通参数仍正确处理                                     | 隔离 fixture 测试            |
| Core checks       | lint、format、type、structure、unit、browser、Rust、packed consumer 成功 | CI run                       |
| Release preflight | 能走过 audit 和 pairing 校验                                             | CI run                       |
| Canary dry-run    | 只验证候选，不发布 registry                                              | dry-run 输出                 |

Windows 测试验证正常参数兼容，不执行危险命令，不读取真实系统路径。

### 4.4 ADR-CORE-001

**决定**：以实际 production audit 输出和 Registry 元数据决定 `cross-spawn` 最终版本，优先使用兼容的直接上游补丁，无法升级时使用最小 override。
**理由**：当前 7.1.0 是仓库事实，不是 advisory 的最终证明。版本选择必须同时覆盖 Linux 审计、Windows 行为和 lockfile 可复现性。
**后果**：需要维护一次性依赖账本和跨平台回归。
**拒绝方案**：把依赖改为 dev、忽略 advisory、删除 audit 门禁、全量刷新 lockfile。

## 5. B 设计。真实 LLM 到 GenUI

### 5.1 组件职责

#### `ResourceTool`

- 注册为现有 provider adapter 可见的只读工具。
- 输入只包含宿主已经确认的资源意图。
- `hostId`、`sessionId`、权限和 timeout 由宿主注入。
- 内部调用现有 Inspector probe，不绕过 Tauri IPC。
- 输出 canonical 单位和 provenance。

#### `ModelAdapter`

- 复用现有 provider 配置、凭据存储、预算、取消和超时机制。
- 支持真实 tool calling 和结构化结果解析。
- 不把 SSH 密钥、密码、环境变量、原始 host/IP 和无关终端输出送入模型。
- 没有授权 endpoint 时，完成 fixture、replay 和权限测试，live 状态写 `NOT_RUN`。

#### `GenUiIntentMapper`

- 将模型结构化意图转换为现有 A2UI 消息或既有资源卡模板。
- 禁止模型直接注入 HTML、JS、任意 catalog component 或 JSON Pointer。
- 只有通过 schema、catalog 和 `GENUI_LIMITS` 的消息才能进入 renderer。
- 非法消息保留最后合法 surface 或显示可重试错误。

#### `ActionDispatcher`

- 刷新、重试、关闭使用已有 action contract。
- action 只能引用宿主持有的 surface、owner 和受控 action 名称。
- 不能通过 DOM event 或模型结果提升 SSH 权限。
- 对 provider、probe 和 UI surface 传播取消，后端不支持取消时丢弃迟到结果。

### 5.2 逻辑 TypeScript 契约

以下是 DS 实现草案。名称应映射既有代码，不能因为草案再造第二套 public API。

```ts
export type SessionOwner = Readonly<{
  hostId: string
  tabId: string
  backendSessionId: string
  generation: number
}>

export type ProbeIdentity = SessionOwner &
  Readonly<{
    requestId: string
    surfaceId: string
    revision: number
  }>

export type ResourceSnapshot = Readonly<{
  collectedAt: string
  memory: {
    usedBytes: number
    totalBytes: number
    usedPercent: number
  } | null
  disks: ReadonlyArray<{ mount: string; usedPercent: number }>
  load: readonly [number, number, number] | null
  warnings: ReadonlyArray<string>
}>

export type ResourceToolResult =
  | { ok: true; identity: ProbeIdentity; data: ResourceSnapshot }
  | { ok: false; requestId: string; code: string; retryable: boolean }

export type UiIntent = Readonly<{
  template: 'server-resource-card'
  surfaceId: string
  bindings: ReadonlyArray<{
    componentId: string
    path: '/resource/memory' | '/resource/disks' | '/resource/load'
  }>
  actions: ReadonlyArray<'refresh_inspector'>
}>

export interface ResourceTool {
  readonly name: 'inspect_server_resource'
  execute(input: {
    owner: SessionOwner
    requestId: string
    signal: AbortSignal
  }): Promise<ResourceToolResult>
}

export interface ModelAdapter {
  generate(input: {
    prompt: string
    tools: ReadonlyArray<ResourceToolDescription>
    signal: AbortSignal
  }): Promise<ModelTurn>
}

export interface OwnerGate {
  isCurrent(identity: ProbeIdentity): boolean
  invalidate(owner: SessionOwner): void
  nextGeneration(owner: Omit<SessionOwner, 'generation'>): SessionOwner
}
```

### 5.3 模型消息到 renderer 的处理顺序

1. provider 返回完整 tool call 或完整结构化 message。
2. 解析并限制 message bytes、字段数量和深度。
3. 验证 tool name、输入 schema 和宿主授权。
4. 执行真实 Inspector probe，保留 `traceId`、`toolCallId`、`requestId` 和 provenance。
5. 将 `ResourceSnapshot` 放在宿主 store。模型只拿到允许字段或 binding reference。
6. 解析 UI intent，转换为 A2UI surface/data/component 消息。
7. 使用 UI 已有 official schema validator、catalog validator 和 `GENUI_LIMITS`。
8. 通过 controller `applyMessage` 或 `updateData`。数据更新尽量保留组件实例和输入焦点。
9. action 回到 Terminal owner dispatcher，禁止 renderer 直接触发 SSH。

SSE 或分块输出中的不完整 JSON 不得进入 renderer。每个拒绝都要记录稳定的 `code` 和 JSON Pointer 路径。

### 5.4 真实验收 L01-L07

| ID  | 操作                         | 必须证明                                                                                           |
| --- | ---------------------------- | -------------------------------------------------------------------------------------------------- |
| L01 | 自然语言“查看当前服务器资源” | 真实 provider 产生注册 tool call，真实 SSH probe 返回，UI intent 通过 validator，原生 surface 渲染 |
| L02 | 改写同一意图                 | 仍由模型选择同一受控工具，不依赖固定字符串匹配                                                     |
| L03 | 连续点击刷新                 | 实际 probe single-flight，采集时间和 snapshot 更新，节点及焦点保持                                 |
| L04 | 取消或关闭                   | provider、tool、surface 停止更新，SSH tab 与终端 canvas 存活                                       |
| L05 | 断连或 provider timeout      | 受控错误、Retry、无伪造数据、无未捕获异常                                                          |
| L06 | 非法 UI intent               | validator 拒绝，保留最后合法 surface 或文本 fallback                                               |
| L07 | 未授权工具或主机             | dispatcher 拒绝，不发生 SSH 副作用                                                                 |

真实正常链路至少执行 3 次，覆盖两种自然语言表达。没有授权的 provider 写 `LIVE_MODEL_NOT_RUN`，不得伪造 PASS。

### 5.5 ADR-GENUI-001

**决定**：模型只选择受控 resource tool 和白名单 UI intent，数值由真实 probe 提供，最终消息必须复用 zeus-ui 的 A2UI validator、catalog 和 limits。
**理由**：保持 Core、UI、Terminal 边界，防止模型注入任意命令或 UI 代码，同时保留可追溯的数据来源。
**后果**：模型自由度小于任意 JSON 生成，但真实闭环可被稳定验证。
**拒绝方案**：让模型直接生成 HTML/JS、让模型指定 host/session、在 Terminal 内复制一套 renderer。

## 6. C 设计。跨主机、重连与生命周期

### 6.1 owner 身份

owner 的完整身份是：

```ts
const owner = {
  hostId,
  tabId,
  backendSessionId,
  generation,
} as const
```

`requestId` 区分同一 owner 的请求，`surfaceId` 区分 UI 实例，`revision` 防止同一 surface 的旧更新覆盖新更新。只用 `tabId` 或当前 active tab 不足以判断结果是否仍归属当前请求。

### 6.2 状态机

```text
created -> probing -> ready
                  \-> error
ready -> refreshing -> ready | error
any live state -> cancelled -> disposed
owner switch/reconnect:
  invalidate old owner
  synchronously hide or mark old data stale
  cancel old requests
  allocate generation + 1
  start new probe
```

切换、重连、关闭必须先同步失效旧 identity，再调用异步 cancel。结果提交前再次检查 surface 存活、owner、requestId、generation 和 revision。`finally` 只能比较身份后清理 in-flight slot，不能清掉新 owner 的 slot。

### 6.3 逻辑代码草案

```ts
function accepts(identity: ProbeIdentity, state: OwnerState): boolean {
  return (
    state.surfaceAlive &&
    sameOwner(identity, state.owner) &&
    state.activeRequestId === identity.requestId &&
    identity.surfaceId === state.surfaceId &&
    identity.revision >= state.revision
  )
}

function finish(identity: ProbeIdentity): void {
  if (!accepts(identity, state)) {
    trace({ kind: 'dropped_result', requestId: identity.requestId })
    return
  }
  state.activeRequestId = null
  state.revision = identity.revision
  publishReady(identity)
}

function dispose(owner: SessionOwner): void {
  if (!sameOwner(owner, state.owner)) return
  state.surfaceAlive = false
  state.generation += 1
  const requestId = state.activeRequestId
  state.activeRequestId = null
  if (requestId) void bridge.cancel(requestId).catch(() => undefined)
}
```

刷新策略使用 `surfaceId + owner` 做 single-flight key。重复刷新在当前 probe 完成前合并。若产品要求用户在完成后再次刷新，保留一个 `queuedRefresh` 布尔值，在当前请求结束后重新生成 requestId。旧请求的 `finally` 使用 `if (state.activeRequestId === requestId)` 保护。

### 6.4 O01-O07

| ID  | 场景                               | 断言                                                     |
| --- | ---------------------------------- | -------------------------------------------------------- |
| O01 | A 开始，切到 B，B 先完成，A 后完成 | B 始终不被 A 覆盖，A 被取消或记录 dropped                |
| O02 | A→B→A                              | 旧 A generation 无法写入新 A                             |
| O03 | 同 tab 断开重连                    | session/generation 更新，旧结果丢弃，新 probe 可用       |
| O04 | 两 surface 并行，关闭一个          | 只取消被关闭 surface                                     |
| O05 | Inspector 与 AI Dock 并行          | request 互不取消，数据不互写                             |
| O06 | 关闭卡、tab、宿主                  | 无 timer、subscription、late UI update，SSH tab 不被误关 |
| O07 | 双击刷新和错误 Retry               | single-flight，Retry 生成新身份且错误可恢复              |

先用可控 Promise、假时钟和故障注入补齐 deterministic tests，再在至少一个真实原生环境验证 O01、O03、O04。Windows、Linux、macOS 具备环境时分别取证。不能用最终画面替代事件顺序证据。

### 6.5 ADR-OWNER-001

**决定**：以 `(hostId, tabId, backendSessionId, generation)` 作为 owner，以 `requestId` 和 `surfaceId` 作为请求与渲染实例身份。
**理由**：同一 host 重连后 session 可能变化，同一 tab 快速切换可能产生迟到回调，单一字段无法表达生命周期。
**后果**：每个异步边界都需要显式身份校验。
**拒绝方案**：只比较当前 active tab、只依赖 AbortController、让全局 cancel 负责清理。

## 7. D 设计。三平台 GUI 缺陷

### 7.1 Uptime 处理

先判断问题发生在远端 OS 采集还是 GUI harness。WebView 宿主系统不代表 SSH 远端系统。

- Linux 远端优先 `/proc/uptime`，解析为秒并处理缺失或权限错误。
- macOS 远端使用已支持的 boot time 查询。
- Windows 远端使用已有 PowerShell 或 capability adapter，禁止因为 WebView2 就假定远端是 Windows。
- unsupported 返回明确 `unavailable`，不补 0，不把命令错误写成成功。
- harness 根据 fixture OS 选择对应 oracle，保持原断言强度和合理时间容差。

产品 defect 和 harness defect 分开提交。不得为单个测试引入与现有 IPC 不兼容的全新 OS 抽象。

### 7.2 Linux `ddq16-reconnect-reset`

DS 先固定复现步骤和原失败日志，再检查连接 generation、终端 reset、renderer readiness 和 IPC ack。若根因是等待条件，改为等待可观察 readiness，不增加固定 sleep。若根因是产品竞态，加入以 session generation 和 reset ack 为条件的最小修复。无复现时保留多次运行记录，状态写 `UNCONFIRMED`。

### 7.3 原生证据格式

```json
{
  "schemaVersion": 1,
  "repository": "baicie/terminal",
  "sourceCommit": "<full-sha>",
  "testedTree": "<full-sha-or-tree-digest>",
  "candidateManifestDigest": "<sha256>",
  "platform": "windows|linux|macos",
  "nativeRuntime": { "name": "WebView2|WebKitGTK|WKWebView", "version": "..." },
  "run": { "id": "...", "attempt": 1, "jobId": "..." },
  "scenarioId": "O01",
  "dataSource": "live_ssh",
  "verdict": "PASS|FAIL|PARTIAL|NOT_RUN|SKIP",
  "assertions": [],
  "artifacts": [{ "path": "...", "sha256": "..." }],
  "reason": null
}
```

证据至少要包含测试断言、运行日志、candidate digest 和截图或 trace。截图单独不足以证明请求没有污染。CI artifact 过期时，按仓库现行流程下载、脱敏、哈希并归档最小必要文件。失败和重跑历史都要保留。

### 7.4 ADR-GUI-001

**决定**：以远端 OS capability 和真实 native runtime 分别选择 uptime oracle，并统一原生证据格式。
**理由**：避免把 WebView 平台、SSH 远端系统和测试 harness 混为一谈。
**后果**：验收脚本需要显式记录两个平台字段。
**拒绝方案**：所有平台调用 macOS `sysctl`、只看容器 running、用信息性 job 掩盖失败。

## 8. E 设计。跨仓候选、配对、预检与回滚

### 8.1 单向候选 manifest

候选 manifest 是证据和发布的共同输入。manifest 自身只引用制品摘要，不把自身 digest 写回自身，避免哈希循环。

```yaml
schema: zeus.rc-candidate/v1
candidate: rc-2026-12-06-<id>
core:
  commit: <full-sha>
  version: <actual-version>
  artifacts:
    - name: <package>
      version: <version>
      tarball: <filename>
      integrity: sha512-...
      sha256: <digest>
      sourceCommit: <full-sha>
ui:
  commit: <full-sha>
  version: <actual-version>
  packages:
    - name: <package>
      version: <version>
      tarball: <filename>
      integrity: sha512-...
      sha256: <digest>
terminal:
  commit: <full-sha>
  lockfileDigest: <sha256>
  consumedUiCommit: <full-sha>
protocol:
  a2uiUpstreamCommit: 07cedd297cea06a0c0a6ce29469e222b893884c9
  schemaDigest: <sha256>
  catalogDigest: <sha256>
evidence:
  scenarios: [L01, L02, O01, O03, D1, D2]
  indexDigest: <sha256>
```

### 8.2 生成与验证顺序

1. 冻结 Core、UI、Terminal full SHA 和工作树状态。
2. 生成 Core 候选包，记录 package version、tarball integrity、source commit 和 lockfile digest。
3. 生成 UI 11 个实际消费 tarball，核对 peer dependency 和 schema/license/NOTICE。
4. 在 Terminal clean-room consumer 中使用候选 tarball，不使用 workspace link、全局缓存或 `latest`。
5. 生成 manifest，计算 manifest digest，生成 evidence index 引用该 digest。
6. 在与候选实际一致的环境执行 package exports、types、browser CSP、Terminal build 和 smoke。
7. 运行受影响的 UI、浏览器、SSH、native GUI 和 live model 验收。候选 digest 变化后，受影响证据必须重跑。
8. 运行 Core `release-preflight`、pairing check、SBOM/provenance 检查和 `release-canary --dry-run`。
9. 用户另行授权后，才可进行实际发布。发布后必须从 Registry 按 integrity 重新安装 smoke。

### 8.3 配对约束

- `meta/release/pairing/v<version>.json` 必须位于被 tag 指向的 Core commit 中。
- `uiCommit`、`uiVersion`、Core version 和 Terminal consumed UI commit 必须互相可追溯。
- 旧 tag 中的 `release-pairing/` 读取兼容继续保留，不把旧路径当成新写入位置。
- 不得因为配对修复移动或删除 `meta/release/historical-latest.json`。
- 既有正式版本、tag 和 dist-tag 不覆盖。回滚通过恢复原不可变配对和消费者锁定版本完成。

### 8.4 回滚流程

```text
candidate health fail
  -> stop promotion
  -> retain failed logs and manifest
  -> select previous known-good immutable manifest
  -> restore Core/UI/Terminal consumer pins
  -> clean-room install by exact integrity
  -> build and smoke
  -> native/resource-card smoke
  -> record rollback manifest and reason
```

若发生不可逆数据库迁移，先阻断自动回滚并报告迁移状态。普通代码变更只允许恢复到已验证的不可变 tarball，不能重建“相同版本号”的新包。

### 8.5 ADR-RELEASE-001

**决定**：以单向 RC manifest 绑定 Core、UI、Terminal、协议 digest 和证据索引，回滚只选择已知良好的不可变候选。
**理由**：避免把不同 SHA 的测试、制品和发布记录混在一起，也避免以可变 dist-tag 作为恢复输入。
**后果**：每次候选变化都要重算 digest 并重跑受影响证据。
**拒绝方案**：依赖 `latest`、只记录版本号、用测试运行 ID 代替制品身份、覆盖已发布版本。

## 9. 证据索引与状态规则

### 9.1 证据事件格式

```json
{
  "schemaVersion": 1,
  "scenarioId": "L01",
  "status": "PASS|FAIL|PARTIAL|NOT_RUN|SKIP",
  "repository": "baicie/terminal",
  "sourceCommit": "<full-sha>",
  "testedTree": "<full-sha-or-tree-digest>",
  "candidateManifestDigest": "<sha256>",
  "dataSource": "deterministic_fixture|recorded_replay|live_model|live_ssh",
  "runner": { "platform": "macos", "runtime": "WKWebView", "version": "..." },
  "run": { "url": "https://github.com/...", "id": "...", "attempt": 1 },
  "assertions": [
    { "name": "tool-call-selected", "passed": true },
    { "name": "snapshot-provenance-matches-ui", "passed": true }
  ],
  "artifacts": [{ "path": "...", "sha256": "..." }],
  "reason": null
}
```

### 9.2 状态语义

- `PASS` 表示指定 source、runner、候选和断言全部实际满足。
- `FAIL` 表示至少一个必须断言失败。
- `PARTIAL` 表示部分场景通过，范围必须写清楚。
- `NOT_RUN` 表示缺运行环境、授权或 endpoint。
- `SKIP` 表示流程明确跳过，必须给出上游原因。

`RC_GO` 只有在 Core audit/required checks、L01-L07 真实闭环、O01-O07 隔离、三平台关键 GUI、候选闭包和 release preflight 全部满足时才成立。缺真实模型授权、原生平台或证据时输出 `RC_NO_GO`，同时交付已完成 PR、可复现命令和阻塞清单。

## 10. DS 实施任务表

### 阶段 0。基线冻结

- [ ] 读取三仓 AGENTS、CONTRIBUTING、package.json、锁文件、CI、acceptance、release 文档。
- [ ] `git fetch` 并记录实际 main SHA、工作树和候选环境。
- [ ] 建立 `scope → existing implementation → gap → patch → test → evidence` 表。

### 阶段 A。Core 依赖与门禁

- [ ] 复现 production audit 并保存脱敏 JSON。
- [ ] 核对 Registry advisory、7.x 修复版本、engines、peer 和 Windows 兼容。
- [ ] 采用直接上游补丁或最小 override，避免全量锁文件漂移。
- [ ] 完成 frozen install、audit、lint/check、structure、unit、browser、Rust、packed consumer。
- [ ] 完成 release preflight 和 canary dry-run，明确未授权发布为 `NOT_RUN`。

### 阶段 B。真实模型闭环

- [ ] 复用现有 provider 配置和凭据存储。
- [ ] 注册受控 resource tool，禁止模型传入 host/session/command。
- [ ] 接入真实 Inspector probe 和 typed snapshot/provenance。
- [ ] 将 UI intent 送入现有 A2UI validator、catalog、limits 和 controller。
- [ ] 传播取消、超时、错误、Retry 和关闭语义。
- [ ] 在授权的测试主机运行 L01-L07，缺授权写 `LIVE_MODEL_NOT_RUN`。

### 阶段 C。owner 和生命周期

- [ ] 用可控 Promise 补 O01-O07 deterministic tests。
- [ ] 校验 stale result、generation、revision、single-flight 和 identity compare-and-delete。
- [ ] 在原生 GUI 运行双主机、同 tab 重连和关闭卡场景。
- [ ] 证明关闭卡不杀 SSH tab，Inspector 与 AI Dock 不互相取消。

### 阶段 D。三平台缺陷

- [ ] 区分远端 OS、WebView 宿主、harness 三种身份。
- [ ] 修复或确认 uptime oracle，保留产品和 harness 两类证据。
- [ ] 复现并处理 Linux `ddq16-reconnect-reset`。
- [ ] 在 Windows WebView2、Linux WebKitGTK、macOS WKWebView 归档最小证据。
- [ ] 不把资源卡局部通过写成整套 GUI 通过。

### 阶段 E。候选与回滚

- [ ] 生成单向 candidate manifest 和 digest。
- [ ] 复核 11 个 UI tarball、Core 产物、Terminal lockfile 和 schema/catalog digest。
- [ ] clean-room 安装、build、exports、types、browser 和 native smoke。
- [ ] 运行 pairing、provenance、SBOM、release preflight 和 canary dry-run。
- [ ] 生成 previous-known-good rollback rehearsal，禁止覆盖正式 tag/dist-tag。

### 阶段 F。报告与授权检查点

- [ ] 总报告引用每个 run URL、commit、digest、平台、artifact hash。
- [ ] 把 replay、fixture、browser、live SSH、live model、native GUI 分开。
- [ ] 逐项输出 PASS、FAIL、PARTIAL、NOT_RUN、SKIP 和理由。
- [ ] 输出 `RC_GO` 或 `RC_NO_GO`。
- [ ] 实际 npm 发布、Tag、dist-tag、生产部署必须等用户另行明确授权。

## 11. 完成判定

本设计文档完成的条件是 DS 可以按照阶段、代码边界、接口契约、状态机、测试矩阵和证据格式直接实施。RC 完成的条件仍是所有 P0 真实证据满足并通过既有门禁。当前根据已知基线只能判定 `RC_NO_GO`，原因是 Core audit、真实模型闭环、原生双主机时序、三平台整套 GUI 和候选证据闭包仍有缺口。

本文没有修改实现、发布制品、创建 Tag、改变 dist-tag、部署环境或删除历史资产。
