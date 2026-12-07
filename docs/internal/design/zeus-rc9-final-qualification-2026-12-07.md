# Zeus 0.2.0-rc.9 最终资格与跨仓发布详细设计

版本：2026-12-07（UTC+8）  
状态：设计交付，供 DS 按阶段实施  
范围：`zeus`、`zeus-ui`、`terminal` 三仓  
性质：本文件只定义实现、取证和发布预检方案，不执行实现、npm 发布、Tag、dist-tag 或部署。

## 0. 文档定位与事实边界

本文件依据以下材料编写：

- `/Users/liuzhiwei/Downloads/zeus-rc9-final-qualification-2026-12-07.md`，它是 RC9 执行任务书，不是验收证明。
- `zeus` 当前分支、`origin/main`、现有 release 脚本和发布元数据。
- `zeus-ui` 的 `origin/main`、GenUI schema、renderer 和 release 脚本。
- `terminal` 的 `origin/main`。Terminal 本地工作树含用户未提交的验收产物，本文件不把它作为候选，也不对其执行 reset、checkout、stash 或清理。

文中状态按来源分为三类：

- **已观察事实**：本轮直接读取当前仓库或现有代码得到的结果。
- **附件声明**：任务书中声称已完成的内容，必须由 DS 在新候选上重新取证。
- **设计要求**：为了达到资格门禁而必须实现或验证的行为。

附件中的“已完成”、工程百分比、CI success 和历史报告不能单独推出 npm 已发布、三平台资格通过或真实模型联合链路通过。

### 0.1 本轮边界

本轮目标是形成可复现的 `RELEASE_READY_FOR_AUTHORIZATION`，实际发布仍需要明确授权。不能将 `READY_FOR_AUTHORIZATION` 写成 `RELEASED_VERIFIED`。

本轮不新增 GenUI 协议、renderer、Agent Harness、Core 公共 API 或第二套生命周期状态机，不把 48 小时观察、A2 历史 Bundle、正式 Evidence Bundle、完整灾难恢复资格、无关跨平台矩阵、J4 历史资产退役加入 RC9 门禁。这些属于 BETA/PRODUCTION 阶段。

## 1. 当前基线与重新冻结规则

### 1.1 三仓当前状态

| 仓库       | 当前可读的 `origin/main`                   | 本地工作树                                                                  | 版本或消费事实                                                                               | 当前资格判断                            |
| ---------- | ------------------------------------------ | --------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------- | --------------------------------------- |
| `zeus`     | `289a5eec200799d151cd8d934f516711930b6183` | `codex/genui-remediation-evidence`，`c95150b8`，干净，领先远端 2 个设计提交 | 根版本 `0.2.0-rc.9`，`cross-spawn` override 和 lock resolution 为 `7.1.2`                    | 需在最终 clean tree 重新跑 release gate |
| `zeus-ui`  | `f3326dfa35cd29bbd87baf1cab54e86cedd2f754` | `main`，干净                                                                | workspace 和公开包仍为 `0.2.0-rc.8`，大量 Core/UI 引用仍精确为 `rc.8`                        | RC9 版本闭包未形成                      |
| `terminal` | `7dce436840890e20ab294a98274cf126e230f562` | `main`，落后远端 9 个提交，存在用户未提交验收文件                           | 当前 `vendor/genui` 使用 UI `f3326dfa` 生成的固定 tarball，Terminal 继续使用自己的应用版本线 | 只能用独立 clean checkout 取证          |

Core 当前本地设计提交不是附件声明的产品基线。附件中的 `289a5eec`、UI `f3326dfa` 和 Terminal `7dce4368` 必须在 S0 再次冻结，并记录检查时间、完整 SHA、CI run、attempt、job 和 artifact。

### 1.2 当前 pairing 矛盾

`zeus` 的 `meta/release/pairing/v0.2.0-rc.9.json` 当前绑定：

- `coreVersion`: `0.2.0-rc.9`
- `uiCommit`: `62f75be750d05bcccdde5fdf8ec94bc8590da4de`
- `uiVersion`: `0.2.0-rc.9`
- 所有状态字段为 `null`

实际可读的 UI `origin/main` 是 `f3326dfa`，workspace/package 仍为 `rc.8`。这可能是历史配对树与当前主线之间的有意发布准备，也可能是候选漂移。DS 必须以 clean checkout、UI 实际版本、source tree SHA 和 tarball digest 重新生成或确认 pairing。未完成前状态为 `NO_GO`，不能通过修改报告文本消除。

### 1.3 版本和安全事实

Core 的 `package.json` 和 `pnpm-lock.yaml` 当前均固定 `cross-spawn@7.1.2`。旧文档中回滚至 `7.1.0` 的建议失效，任何新设计和回滚流程都禁止引入 `7.1.0`。附件声明 high/critical production audit 已归零，剩余 low、moderate 数量必须在最终 clean tree 重新生成脱敏报告后登记。

UI 当前仍精确消费 Core `rc.8`，不能因为 Core 根版本已是 `rc.9` 就宣称 UI rc.9 已形成。Terminal 当前的 tarball、lockfile 和候选 manifest 必须与新的 UI 产物逐项绑定。

## 2. RC9 状态机与最终判定

状态只能由证据 reducer 根据原始结果计算，不能由人工编辑状态字段升级。

```text
BASELINE_FROZEN
  -> CANDIDATE_VALIDATED
  -> REGISTRY_PENDING_AUTH
  -> RELEASE_READY_FOR_AUTHORIZATION
  -> RELEASED_VERIFIED

任一必需门禁失败或证据缺失 -> NO_GO
```

含义如下：

- `BASELINE_FROZEN`：三仓 clean SHA、锁文件 digest、构建输入和权限范围已记录。
- `CANDIDATE_VALIDATED`：Core、UI、Terminal 候选和测试输入闭包可复现，尚未证明 registry 发布。
- `REGISTRY_PENDING_AUTH`：strict dry-run 通过，但公开 registry 查询或发布授权尚未完成。
- `RELEASE_READY_FOR_AUTHORIZATION`：所有技术和资格门禁通过，剩余动作只有明确授权的发布事务。
- `RELEASED_VERIFIED`：授权发布后，逐包 registry read-back、下游 clean install 和 smoke 已通过。
- `NO_GO`：任一 P0 失败、`NOT_RUN`、`UNKNOWN`、source mismatch、digest mismatch 或必需证据缺失。

### 2.1 门禁计分规则

不使用附件的主观 96% 或 98% 作为资格。每个门禁以 `PASS`、`FAIL`、`PARTIAL`、`NOT_RUN`、`SKIP` 表示。只有预先在支持矩阵中标记为 optional 的能力才能是 `SKIP`。必需能力为 `NOT_RUN` 时最终只能是 `NO_GO`。

| 门禁        | 必需条件                                                         | 证据                                  |
| ----------- | ---------------------------------------------------------------- | ------------------------------------- |
| G0 基线     | 三仓 clean SHA、lock digest、构建来源一致                        | baseline JSON、CI/API 链接            |
| G1 Core     | audit、固定组、Native、packed consumer 和 release pairing 通过   | CI artifact、脱敏 audit、SBOM         |
| G2 UI       | rc.9 manifest、Core 精确 pin、schema/catalog/GenUI 测试通过      | UI pack manifest、lock digest         |
| G3 Terminal | 新 UI/Core 闭包 clean-room 安装和下游验证通过                    | inventory、安装解析树、build log      |
| G4 O03      | 三平台同 tab 真实断开、重连和迟到结果隔离                        | 原生 trace、截图、日志                |
| G5 L03      | 同一 correlation id 贯穿模型、tool、SSH、native surface、refresh | joint trace、snapshot digest          |
| G6 平台     | macOS、Windows、Linux 资格项逐项满足                             | platform matrix                       |
| G7 发布预检 | strict dry-run、候选 manifest、回滚计划和文档一致                | dry-run JSON、manifest、rollback plan |

## 3. S0 基线冻结与只读 registry 核验

### 3.1 冻结步骤

DS 在独立 worktree 中执行，不操作 Terminal 用户工作树：

```bash
git fetch origin --prune
git status --porcelain=v1
git rev-parse HEAD
git rev-parse origin/main
git rev-parse HEAD^{tree}
```

对 `zeus-ui` 和 `terminal` 执行同样命令。记录 `checkedAt`、完整 SHA、tree SHA、分支、dirty 状态、Node/pnpm/Rust/Tauri 版本和 CI run。若 `origin/main` 前进，旧证据全部标记为 `STALE_SOURCE`，重新绑定候选。

### 3.2 只读 registry 查询

在不输出 `.npmrc`、token 或完整认证头的前提下，对发布 inventory 中的每个包查询：

```bash
npm view <package>@0.2.0-rc.8 version dist.integrity dist.tarball --json
npm view <package>@0.2.0-rc.9 version dist.integrity dist.tarball --json
npm view <package> dist-tags --json
```

结果分类：

- `PUBLISHED_MATCH`：版本、SRI、tarball digest 与候选一致。
- `PUBLISHED_MISMATCH`：同名同版本存在但 digest 不同，直接 `NO_GO`，不得 overwrite、unpublish 或重新发布同名版本。
- `NOT_FOUND`：registry 明确返回 404，可进入候选或授权发布准备。
- `UNKNOWN`：认证失败、网络错误或响应无法验证。`UNKNOWN` 不能当作不存在。

Git tag、GitHub Release、npm version、npm dist-tag 和 provenance 分开记录。GitHub Release 成功不能证明 npm registry 已发布。

### 3.3 S0 退出条件

候选来源、版本、registry 实态、授权范围和证据缺口可由另一名工程师使用记录的命令重新得到。任何一项无法复核则保持 `NO_GO`。

## 4. S1 Core 依赖与 Core/UI rc.9 闭包

### 4.1 Core 依赖修复设计

现有生产 audit 是 `pnpm audit:prod`，它由 CI 和 Release preflight 调用。DS 必须先取得真实依赖图：

```bash
pnpm install --frozen-lockfile
pnpm audit:prod
pnpm audit --prod --json > temp/audit-prod.json
pnpm why cross-spawn
pnpm list cross-spawn --depth 20
```

修复规则如下：

1. 保留已经进入当前 Core lockfile 的 `cross-spawn@7.1.2`。
2. 若 registry 的 advisory 或上游路径仍需变更，优先升级直接上游。只有上游无法解除锁定时才使用最小 override。
3. 只允许修改目标依赖的 manifest、lock resolution/importer、兼容测试和安全说明。禁止顺手刷新无关 lockfile。
4. 验证普通参数、带空格参数和 Windows 参数解析兼容性。测试不得执行危险命令，不读取真实用户路径。
5. high/critical 为 0 是门禁条件。low/moderate 必须逐项登记 advisory、路径、修复版本、接受理由和后续版本。
6. audit 命令失败、registry UNKNOWN 或 lockfile 不可重现都属于 `NO_GO`，不能通过降低阈值或删除 audit script 解决。

验证矩阵：

| 检查             | 断言                                                              |
| ---------------- | ----------------------------------------------------------------- |
| frozen install   | clean store 可复现安装                                            |
| production audit | high/critical 为 0，余项有登记                                    |
| graph            | 所有 cross-spawn resolution 为允许版本                            |
| Windows 行为     | 普通参数和空格参数输出正确                                        |
| Core CI          | lint、check、structure、unit、browser、Rust、packed consumer 通过 |
| Release Canary   | audit、pairing、SBOM 和候选生成实际通过                           |

### 4.2 Core 发布组

Core 的 32 包固定组、8 包 Native 组、`compiler-wasm`、`vite-plugin`、`create-zeus` 等独立版本线按现有 `release.config` 保持。新增字段或重构不得删除 `packages/compiler/compiler-shared`，它虽是历史遗留，仍属于发布组。Native、WASM、exports、types、license、provenance 和 SBOM 必须来自同一 clean SHA。

### 4.3 UI rc.9 版本闭包

UI 必须以 Core rc.9 候选产物为输入形成自己的 clean commit，不能只改 root `package.json`。DS 按现有 version/release 脚本扫描并更新以下位置：

- 所有属于发布组的 package version。
- `dependencies`、`devDependencies`、`peerDependencies` 和 `optionalDependencies` 中的 `@zeus-js/*`。
- workspace overrides、examples、release metadata 和 lockfile。
- UI release pairing/amendment 与实际 commit/tree SHA。

正式 manifest 禁止绝对路径、临时 `file:`、浮动分支和 `latest`。候选阶段可以使用现有受控 pack/staging 输入，但必须在 manifest 中记录来源，不能把本地路径写进正式发布包。

GenUI 现有实现需复用，不重复开发：

- `packages/genui/src/schema/` 的固定 A2UI schema 与 Ajv standalone。
- `packages/genui/src/limits.ts` 的规模上限。
- `packages/genui/src/protocol.ts` 的官方 schema 校验后再做语义校验。
- catalog、surface、binding、action dispatcher、dispose 和已有测试。

UI 退出条件：`pnpm check:release-pairing`、`pnpm release:verify:strict`、`pnpm release:verify:pack`、`pnpm release:joint-readiness`、GenUI 单测和 Chromium/Firefox/WebKit 回归全部对应同一 source SHA。

### 4.4 Candidate manifest

manifest 是三仓制品的单向事实来源。它不得要求自身内容包含最终提交后才会产生的自身 commit digest，避免自引用循环。建议字段如下：

```ts
type Artifact = Readonly<{
  name: string
  version: string
  sourceSha: string
  file: string
  size: number
  sha256: string
  integrity: string
  exportsDigest: string
  sbomComponentId?: string
}>

type CandidateManifest = Readonly<{
  schema: 'zeus.rc9.candidate/v1'
  releaseVersion: '0.2.0-rc.9'
  createdAt: string
  policyVersion: string
  core: {
    sha: string
    treeSha: string
    lockDigest: string
    artifacts: readonly Artifact[]
  }
  ui: {
    sha: string
    treeSha: string
    lockDigest: string
    coreVersion: '0.2.0-rc.9'
    artifacts: readonly Artifact[]
  }
  terminal: {
    sha: string
    treeSha: string
    lockDigest: string
    consumed: readonly ArtifactRef[]
  }
  qualification: {
    evidenceIndexDigest: string
    requiredGates: readonly string[]
  }
}>

type ArtifactRef = Pick<
  Artifact,
  'name' | 'version' | 'sha256' | 'integrity' | 'sourceSha'
>
```

校验器必须拒绝：重复 `name/version`、缺失固定组、Core/UI 版本不一致、消费者 digest 与生产者 digest 不一致、source SHA 不匹配、SBOM component 不存在、manifest 内部引用自身最终 commit、篡改后仍声称通过。为每种负例增加测试，测试输出只包含脱敏路径和 digest 前缀。

## 5. S2 Terminal 消费闭包

Terminal 继续使用自己的应用版本策略，不能为了 RC9 把应用版本强行改成 `0.2.0-rc.9`。当前主线固定消费 UI `f3326dfa` 生成的 11 个 tarball，DS 必须以当前 inventory 实际文件为准重建，不把 11 写成忽略新依赖的硬编码。

执行规则：

1. 用新 UI clean candidate 生成完整 tarball inventory，每个 tarball 记录 name、version、source SHA、size、sha256、npm SRI、exports、types、peerDeps 和构建输入。
2. 在独立 pnpm store 和 clean-room checkout 安装，禁止旧 `node_modules`、旧 vendor 或缓存命中造成假通过。
3. 验证 frontend typecheck、Vite build、GenUI/AI 定向测试、Rust AI tests、source-size gate、生产依赖 audit 和 required CI。
4. 检查运行时只有预期 Core/WASM/native 模块版本，资源卡 refresh、DOM identity、焦点、取消、关闭后 terminal canvas/tab 存活。
5. 如果 registry tarball 与本地候选 digest 不同，不能只依据相同版本号判定等价。要么采用实际 registry digest 重跑，要么保持 `REGISTRY_PENDING_AUTH`。
6. 不能执行全局 Docker 清理、删除 volume、删除历史资产或修改无关 Terminal 配置。

## 6. 真实 LLM → 受控 Tool → SSH → GenUI

### 6.1 跨仓职责

```text
zeus
  compiler / runtime / release gate / SBOM
      │ immutable Core candidate
      ▼
zeus-ui
  A2UI schema / catalog / surface / binding / renderer
      │ fixed tarballs
      ▼
terminal
  provider adapter / Tauri IPC / SSH session / Inspector probe
  / owner lifecycle / native UI
```

`zeus-ui` 不知道模型 provider、SSH 和 Terminal IPC。`terminal` 把模型结果限制为受控工具和结构化 UI intent。Core 不承载 AI 业务逻辑，也不修改 Core 公共 API。

### 6.2 真实链路

```text
用户自然语言
  -> 现有 Terminal model adapter
  -> inspect_server_resource 零参数工具
  -> 宿主注入当前 host/session 权限
  -> 现有 Inspector probe / SSH session
  -> typed ResourceSnapshot + provenance
  -> 白名单 GenUI intent
  -> A2UI schema + catalog + GENUI_LIMITS
  -> native surface commit
  -> 用户 refresh
  -> 第二次真实 probe 与局部更新
```

模型不得提供 `hostId`、`tabId`、`sessionId`、SSH command、权限、任意 URL 或可执行 JS。模型只可选择固定工具和白名单组件意图。模型描述中的数值必须可以追溯至本次 tool result，renderer 的数值必须直接来自结构化 snapshot。

### 6.3 TypeScript 工具契约草案

以下是映射现有 `ai-ipc`、Inspector probe、resource card 和 GenUI controller 的逻辑草案，不要求新建同名 public API：

```ts
export type Owner = Readonly<{
  hostId: string
  tabId: string
  backendSessionId: string
  generation: number
}>

export type ProbeIdentity = Owner &
  Readonly<{
    requestId: string
    surfaceId: string
    revision: number
  }>

export type ResourceSnapshot = Readonly<{
  collectedAt: string
  load: readonly [number, number, number] | null
  memory: {
    usedBytes: number
    totalBytes: number
    usedPercent: number
  } | null
  disks: ReadonlyArray<{ mount: string; usedPercent: number }>
  provenance: ReadonlyArray<{ metric: string; source: string }>
}>

export type ResourceToolResult =
  | { ok: true; identity: ProbeIdentity; data: ResourceSnapshot }
  | { ok: false; requestId: string; code: string; retryable: boolean }

export interface ResourceTool {
  readonly name: 'inspect_server_resource'
  execute(input: {
    owner: Owner
    requestId: string
    signal: AbortSignal
  }): Promise<ResourceToolResult>
}

const inspectServerResourceSchema = {
  type: 'object',
  properties: {},
  required: [],
  additionalProperties: false,
} as const
```

工具实现必须从宿主闭包读取 owner，不能从模型参数取得 owner。工具只读，必须复用现有 Inspector probe 和 Tauri IPC。取消是 best-effort，但旧结果即使后端不能取消也必须在提交点被丢弃。

### 6.4 Intent mapper 约束

模型输出先经过结构化解析，再经过 UI schema、catalog 和规模上限验证。拒绝 HTML、JS、任意 component type、任意 JSON Pointer、过深图、过大表格和未注册 action。非法消息保留最后合法 surface 或显示明确可重试错误，不得把未验证模型文本直接插入 DOM。

固定 snapshot、recorded replay 和 50%/40% 数据只能证明 deterministic provider/tool-turn。L03 必须使用同一个 `correlationId` 串起下列事件：

```text
provider.request
provider.tool_call
tool.bound_owner
ssh.probe.start
ssh.probe.result
provider.tool_result
surface.commit
native.assertion
action.refresh
ssh.probe.result
surface.commit
dispose
```

事件中仅记录脱敏 ID、序号、monotonic 时间、候选 digest、snapshot digest、provider/model 标识和断言，不记录 key、完整主机地址、授权头或原始业务输出。

### 6.5 既有 AI transport 的复用

Terminal 现有 `src-tauri/src/ai/mod.rs` 已将 provider 网络、密钥读取、SSE 解析和 `ai_cancel` 留在 Rust feature 内，前端 `packages/frontend/src/features/ai/ai-ipc.ts` 只传 profile、approved context、request id 和 channel。DS 应在此边界接入受控工具和 GenUI intent，不把密钥重新带回 WebView，不新增 `ai_read_secret`，不绕过现有 endpoint policy、approval digest、timeout 和 request id。

## 7. 跨主机、同 tab 重连与生命周期

### 7.1 身份层次

每个异步结果需要同时携带：

```text
Owner = hostId + tabId + backendSessionId + generation
Request = Owner + requestId
Surface = Request + surfaceId
Revision = Surface + monotonically increasing revision
```

`generation` 在 host/session 切换、断开、重连和 dispose 前同步递增。同步失效必须先于异步 cancel。旧请求的 `then`、`catch` 和 `finally` 都只能通过 identity compare-and-delete 修改状态。

### 7.2 TypeScript 接受条件草案

```ts
type State = Readonly<{
  owner: Owner
  activeRequestId: string | null
  surfaceId: string
  revision: number
  surfaceAlive: boolean
}>

function sameOwner(a: Owner, b: Owner): boolean {
  return (
    a.hostId === b.hostId &&
    a.tabId === b.tabId &&
    a.backendSessionId === b.backendSessionId &&
    a.generation === b.generation
  )
}

function accepts(identity: ProbeIdentity, state: State): boolean {
  return (
    state.surfaceAlive &&
    sameOwner(identity, state.owner) &&
    identity.surfaceId === state.surfaceId &&
    state.activeRequestId === identity.requestId &&
    identity.revision >= state.revision
  )
}

function invalidateBeforeCancel(state: MutableState): void {
  state.owner = { ...state.owner, generation: state.owner.generation + 1 }
  const request = state.activeRequestId
  state.activeRequestId = null
  if (request) void bridge.cancel(request)
}
```

该草案必须映射已有 `createInspectorOwner`、`tauri-inspector-exec`、AI run reducer 和 Terminal session manager。禁止新增平行 owner store。单个 card 的 dispose 只能取消自己的 request，不能取消其他 tab 或其他 surface。

### 7.3 O03 原生验收

A→B→A 跨 tab 不能代替 O03。O03 必须在同一 tab T 中：

1. 真实建立 session S1，记录 G1。
2. 让 S1 真实断开，观察 disconnected/reconnecting 状态。
3. 应用按正常路径重新握手到 S2，等待 connected 和新 session identity。
4. 执行 R2 真实 probe，确认 snapshot 归属 S2/G2。
5. 让 R1 的迟到结果或取消回调到达，确认不能覆盖 R2。
6. 关闭 resource surface，确认 Terminal canvas、SSH tab 和其他 owner 仍可用。

若真实后端不会产生可控迟到结果，live 重连和 deterministic late-delivery 分开记录，不能把 deterministic 结果写成 live SSH PASS。每个平台至少记录首次尝试、重跑原因、阶段、session 摘要和最终 verdict。

## 8. 三平台 GUI qualification

### 8.1 支持矩阵

| 能力                   | macOS WKWebView                | Windows WebView2               | Linux WebKitGTK                |
| ---------------------- | ------------------------------ | ------------------------------ | ------------------------------ |
| 资源卡真实 SSH         | 重新绑定当前候选后验证         | 重新运行                       | 重新运行                       |
| e2e-12 双主机/关闭隔离 | 附件声明已通过，需候选复核     | 附件声明已通过，需候选复核     | 附件声明已通过，需候选复核     |
| O03 同 tab 重连        | `NOT_RUN` 直到真实运行         | `NOT_RUN` 直到真实运行         | `NOT_RUN` 直到真实运行         |
| e2e-04 原生文件对话框  | 必须原生 dialog                | 必须原生 dialog                | 必须原生 dialog                |
| L03 真实模型联合       | 需授权 endpoint 和 SSH fixture | 需授权 endpoint 和 SSH fixture | 需授权 endpoint 和 SSH fixture |
| uptime oracle          | 复用远端 OS oracle             | 禁止误用 macOS `sysctl`        | 使用远端 Linux oracle          |
| ddq16                  | 记录实际运行                   | 记录实际运行                   | 记录修复后的 readiness/reset   |

Windows/Linux 的历史完整 GUI qualification 仍是 `PARTIAL`，不能因为浏览器 Chromium/Firefox/WebKit 通过就升级为原生桌面全绿。e2e-04 必须使用真实原生文件对话框和测试专用临时文件，IPC mock 只能作为单测，不是原生资格证据。e2e-06 的真实模型 endpoint 只能在受保护的 manual workflow 注入 secret，PR fork 不得使用 secret，也不能无凭据假通过。

### 8.2 uptime 和 ddq16

Windows uptime 读取必须区分 WebView 宿主与 SSH 远端 OS，不能在 Windows runner 上调用 macOS `sysctl kern.boottime`。Linux `ddq16-reconnect-reset` 必须沿产品正常连接事件、terminal reset 和 renderer readiness barrier 验证，不使用固定 sleep 或前端状态注入掩盖竞态。

## 9. 证据格式与 fail-closed reducer

### 9.1 Evidence JSON

```ts
type Verdict = 'PASS' | 'FAIL' | 'PARTIAL' | 'NOT_RUN' | 'SKIP'

type EvidenceRecord = Readonly<{
  schema: 'zeus.rc9.evidence/v1'
  id: string
  gate: string
  scenario: string
  verdict: Verdict
  sourceCommit: string
  testedTree: string
  platform: 'macos' | 'windows' | 'linux' | 'node' | 'rust'
  runId: string
  attempt: number
  jobId?: string
  artifactName?: string
  artifactDigest?: string
  retention?: string
  startedAt: string
  finishedAt: string
  assertions: readonly {
    id: string
    required: boolean
    passed: boolean
    message?: string
  }[]
  notes?: readonly string[]
}>
```

证据索引必须可脱敏复核，至少包含 source SHA、tree SHA、run/attempt/job、artifact name/digest、运行平台、候选 manifest digest 和保留期限。截图、trace、日志和 snapshot digest 必须能从索引找到。秘钥、完整主机地址、授权头和原始敏感输出禁止进入 evidence artifact。

### 9.2 Reducer 伪代码

```ts
function reduceGate(
  records: readonly EvidenceRecord[],
  required: readonly string[],
): Verdict {
  const byId = new Map(records.map(record => [record.id, record]))
  for (const id of required) {
    const record = byId.get(id)
    if (!record) return 'NOT_RUN'
    if (record.verdict === 'NOT_RUN' || record.verdict === 'FAIL') return 'FAIL'
    if (record.verdict === 'PARTIAL') return 'PARTIAL'
    if (
      record.assertions.some(
        assertion => assertion.required && !assertion.passed,
      )
    ) {
      return 'FAIL'
    }
    if (
      record.notes?.some(note =>
        /not run|missing|unknown|secret unavailable/i.test(note),
      )
    ) {
      return 'FAIL'
    }
    if (record.sourceCommit.length !== 40 || record.testedTree.length !== 40)
      return 'FAIL'
  }
  return 'PASS'
}
```

实现时应复用现有 qualification parser。`continue-on-error`、informational job、helper throw、缺必需截图、source mismatch、secret unavailable、registry UNKNOWN 和没有真实执行记录都不能被 reducer 解释成 PASS。保留每次尝试，不以最后一次重跑覆盖首次失败。

## 10. S3/S4 真实验收矩阵

### 10.1 结构化用例

| ID     | 类型               | 必须断言                               | 证据限制               |
| ------ | ------------------ | -------------------------------------- | ---------------------- |
| O03-N1 | native live        | 同 tab、session 更新、连接状态真实变迁 | 不能用跨 tab 替代      |
| O03-N2 | native live        | 旧 in-flight 不覆盖新 owner            | 迟到与 live 分开       |
| O03-N3 | native live        | S2 首次 snapshot 非空且身份正确        | 时间变化不是充分条件   |
| O03-N4 | deterministic/live | cancel 或迟到结果被丢弃                | 记录来源类型           |
| O03-N5 | native live        | 关闭 card 不影响 terminal/SSH          | 检查 dispose           |
| L03-1  | live joint         | provider tool call 使用零参数工具      | 真实 endpoint          |
| L03-2  | live joint         | tool 绑定当前 host/session             | 模型不可指定 owner     |
| L03-3  | live joint         | SSH snapshot 与 surface 数值一致       | 同 correlation id      |
| L03-4  | live joint         | refresh 产生第二次真实 probe           | 不以固定 snapshot 代替 |
| L03-5  | security           | 危险操作和非法 endpoint 被拒绝         | secret 不入日志        |
| GUI-04 | native live        | 原生文件 dialog 和测试文件             | mock 不算              |
| GUI-06 | native/live        | 真实 provider 受保护执行               | 未授权记 NOT_RUN       |

### 10.2 真实 provider 运行边界

真实模型只使用现有配置、vault 和 Rust AI transport。建议使用已存在的受控环境变量或 manual workflow secret，实际名称以 Terminal 当前代码为准，不在设计中发明新凭据名。运行次数、token 预算、endpoint、model id 和 SSH fixture 必须有界。没有授权时继续执行 deterministic 和安全测试，但联合资格为 `NOT_RUN`，不能宣称 RC9 ready。

## 11. Strict dry-run、发布 DAG 与回滚

### 11.1 预检命令

在源码和 `--help` 确认参数后执行现有入口：

```bash
# zeus
pnpm check:release-pairing
pnpm check:sbom
pnpm check:package-versions
pnpm check:ui-pairing
pnpm release:rc-dry-run --mode release-strict --version 0.2.0-rc.9

# zeus-ui
pnpm check:release-pairing
pnpm release:verify:strict
pnpm release:verify:pack
pnpm release:joint-readiness

# terminal
pnpm install --frozen-lockfile
pnpm typecheck
pnpm build:frontend
```

`release-strict` 必须读取完整 Core/UI SHA、实际 checkout HEAD、tree SHA、版本和所有 Core constraints。`--skip-registry` 只能是候选预检，不能作为最终 registry gate。若命令参数与示例不符，以当前源码为准，并在 evidence 中记录实际命令和 exit code。

### 11.2 发布 DAG

```text
Core rc.9 candidate
  -> Core registry read-back
  -> UI rc.9 candidate
  -> UI registry read-back
  -> Terminal fixed inventory
  -> qualification read-back
  -> pairing attestation
  -> authorized immutable tag/dist-tag
```

Core、UI、Terminal 发布不是原子事务。授权前只达到 `RELEASE_READY_FOR_AUTHORIZATION`。授权后按 DAG 逐步执行，任何一步失败都停止，记录已经成功的包和 digest，不重复发布同名版本、不 force move tag、不 unpublish。旧 rc.8 不是安全回滚目标时，不能为了回滚重新引入 `cross-spawn@7.1.0`。

### 11.3 回滚

- 发布前：丢弃未发布候选或让 Terminal 回到上一份已验证闭包，保留 Core 的安全修复。
- 发布中：保持旧 stable/rc 通道不变，记录部分发布事务。只有明确授权才能恢复 dist-tag 到已审计且兼容的版本。
- 发布后：恢复已验证的 immutable artifact，并重新执行 registry read-back 和 downstream smoke。
- 任何回滚都保留已发布清单、digest、时间和失败原因，不能通过删包、覆盖同版本或移动历史 Tag 清除记录。

## 12. 核心 ADR

### ADR-RC9-001：Core/UI 共享 rc.9，Terminal 保持应用版本线

**Context**：Core 当前为 rc.9，UI 当前为 rc.8，Terminal 是应用而非 Core 发布组。  
**Decision**：Core 和属于发布组的 UI 包形成精确 rc.9 闭包。Terminal 只固定消费候选 tarball/registry 包，保留自身版本策略。  
**Consequences**：UI 需要完整扫描 dependency、peer、optional、examples 和 lockfile，Terminal 需要重新生成 inventory。  
**Rejected**：把 Terminal 版本改成 rc.9，或只修改 UI root version。

### ADR-RC9-002：候选 digest 优先于同名版本

**Context**：npm 同名版本不可覆盖，pairing 记录和 checkout 可能漂移。  
**Decision**：以 source SHA、tree SHA、tarball SHA-256、SRI 和 SBOM component 共同确认候选。已存在同名版本且 digest 不同直接 `NO_GO`。  
**Consequences**：需要 registry read-back 和 clean-room install。  
**Rejected**：只比较 version、GitHub Release 或 dist-tag。

### ADR-RC9-003：真实模型只调用零参数只读资源工具

**Context**：模型能生成任意参数会导致主机、命令和权限越权。  
**Decision**：模型只看见 `inspect_server_resource`，参数 schema 为空且 `additionalProperties: false`。owner、SSH session、权限和 timeout 由宿主注入。  
**Consequences**：模型只能描述已授权活动会话的资源，复杂操作需用户通过现有 Terminal UI 发起。  
**Rejected**：模型传 host/session/command，或在 WebView 暴露密钥。

### ADR-RC9-004：owner 由 host、tab、session、generation 组成

**Context**：异步 probe、模型 run 和 surface 更新可能跨主机切换、重连和关闭到达。  
**Decision**：同步递增 generation 使旧 owner 失效，request/surface/revision 分层校验，cancel 只作为 best-effort。  
**Consequences**：每个提交点和 finally 都要 identity compare。  
**Rejected**：只比较 active tab、只依赖 AbortController 或全局 cancel flag。

### ADR-RC9-005：deterministic、live provider、live SSH、native GUI 证据分层

**Context**：固定 snapshot 和浏览器测试不能证明真实模型、SSH 和原生时序。  
**Decision**：每条证据记录来源类型，并要求 L03 使用同一 correlation id。  
**Consequences**：没有真实 endpoint 时资格保持 `NOT_RUN`，不能用 replay 补齐。  
**Rejected**：把三套独立测试拼成联合 PASS。

### ADR-RC9-006：资格 reducer fail-closed

**Context**：`continue-on-error`、helper throw、缺截图和 secret unavailable 可能造成假绿。  
**Decision**：缺记录、缺 required assertion、`NOT_RUN`、`UNKNOWN`、source mismatch、必需 artifact 缺失都不能产生 PASS。  
**Consequences**：平台环境不可用时显示 PARTIAL/NO_GO，首次失败保留。  
**Rejected**：只读取 CI conclusion 或最后一次重跑。

### ADR-RC9-007：READY 与 RELEASED 分离

**Context**：发布需要用户授权，registry 事务不是原子的。  
**Decision**：技术门禁闭合后是 `RELEASE_READY_FOR_AUTHORIZATION`，完成逐包发布和 read-back 后才是 `RELEASED_VERIFIED`。  
**Consequences**：设计完成、工程通过、发布完成必须分别报告。  
**Rejected**：根据 package.json、CI success 或 GitHub Release 推导已发布。

## 13. DS 实施任务表

### Phase A：基线与 Core

- [ ] 在独立 worktree 冻结三仓 SHA、tree SHA、lock digest、运行时版本和 CI artifact。验证 `origin/main` 未在取证过程中前进。
  - 验收：G0 `PASS`，baseline JSON 可复核。
  - 文件：发布元数据和现有 baseline 入口。
  - 验证：S0 命令、`git diff --check`。
- [ ] 运行 Core frozen install、`audit:prod`、SBOM、固定组、Native、packed consumer 和 release pairing。
  - 验收：G1 `PASS`，high/critical 为 0，剩余告警逐项登记。
  - 文件：仅在实际缺陷时改 `package.json`、`pnpm-lock.yaml`、安全测试或 release check。
- [ ] 修正或确认 `meta/release/pairing/v0.2.0-rc.9.json` 的 UI commit、版本和证据状态。
  - 验收：pairing 与 UI clean SHA、source tree 和 candidate manifest 一致。

### Phase B：UI 与候选闭包

- [ ] 按现有版本脚本把 UI 发布组和所有 Core constraints 精确切到 rc.9。
  - 验收：没有 rc.8 Core constraint 漂移，正式 manifest 无本地路径。
- [ ] 生成完整 UI artifact inventory 和 SBOM，运行 UI strict readiness、pack、GenUI 和三浏览器测试。
  - 验收：每个 artifact 可由 source SHA 和 digest 复建。
- [ ] 扩展现有 candidate manifest 校验器，加入缺失、重复、篡改、source mismatch 负测。
  - 验收：候选 manifest 与 Terminal 消费 digest 一致。

### Phase C：Terminal 与真实闭环

- [ ] 用新 UI 闭包更新 Terminal vendor inventory 和 lockfile，clean-room 安装并验证 build、typecheck、Rust AI tests。
  - 验收：G3 `PASS`，不修改无关应用或持久化数据。
- [ ] 复用现有 AI transport、Inspector probe、resource card、GenUI renderer，实现真实模型到零参数资源工具的最小连接。
  - 验收：L03-1 至 L03-5 全部有同一 correlation trace，工具不得执行任意命令。
- [ ] 在 owner/lifecycle 现有实现上完成 O03，同 tab 真实断开、重连、迟到结果丢弃和 dispose。
  - 验收：O03-N1 至 O03-N6 各平台有原生证据。

### Phase D：三平台资格

- [ ] 分别在 WKWebView、WebView2、WebKitGTK 运行资源卡、e2e-12、O03、e2e-04、e2e-06、uptime、ddq16。
  - 验收：必需项全部 PASS，或明确记录 `NO_GO` 和原因。
- [ ] 扩展 qualification parser 的负测，确保缺 screenshot、helper throw、`NOT_RUN`、secret unavailable 不会 PASS。
  - 验收：G6 reducer tests 通过，原始 artifact 保留。

### Phase E：RC 预检与授权边界

- [ ] 在最终 clean candidate 运行 Core/UI/Terminal strict dry-run，生成 manifest、evidence index 和 rollback plan。
  - 验收：G7 `PASS`，状态最多为 `RELEASE_READY_FOR_AUTHORIZATION`。
- [ ] 只有用户明确授权后才执行发布 DAG。逐包 read-back、下游 smoke 和 pairing attestation 后才能写 `RELEASED_VERIFIED`。
  - 验收：没有授权时不得运行 publish、tag、dist-tag 或生产部署命令。

## 14. 最终交付检查清单

DS 完成后，交付物必须能回答以下问题：

1. 三仓真正测试的完整 SHA 和 tree SHA 是什么？
2. Core/UI/Terminal 实际消费的每个 artifact digest 是什么？
3. `cross-spawn` 的真实解析路径和 audit 结果是什么？
4. UI 是否真正切到 rc.9，所有 Core peer/dependency 是否精确一致？
5. registry 中同名版本是匹配、未找到还是未知？
6. O03 是否在同一 tab 三平台真实运行？
7. L03 是否由一个 correlation id 贯穿 provider、tool、SSH、native surface 和 refresh？
8. evidence reducer 是否 fail-closed，首次失败是否保留？
9. 当前状态是 `NO_GO`、`RELEASE_READY_FOR_AUTHORIZATION` 还是 `RELEASED_VERIFIED`？
10. 未授权时是否完全没有 publish、Tag、dist-tag、部署或历史资产删除？

## 15. 本设计交付时的已知状态

截至本设计编写时，不能宣称 RC9 资格已经通过，原因是：

- Core 本地设计分支与附件声明的产品 main SHA 不同，需要重新冻结。
- UI 当前仍为 rc.8，且现有 pairing 绑定的 UI SHA 与当前 UI main 不同。
- registry 逐包版本、SRI、tarball digest、provenance 尚未在本轮只读查询中闭合。
- Windows/Linux 完整原生 GUI 资格仍是 `PARTIAL`，O03 同 tab 重连仍 `NOT_RUN`。
- L03 同一个真实 provider → tool → SSH → native UI → refresh trace 尚未由当前证据证明。

本文件完成了详细设计、ADR、代码草案和 DS 任务分解。它不等价于实现完成、资格通过或发布完成。任何后续报告都必须保留这些边界。
