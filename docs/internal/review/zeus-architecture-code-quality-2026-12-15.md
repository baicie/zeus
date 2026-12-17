# Zeus 架构与代码质量审查

2026 年 12 月 15 日 · Core `0.2.0-rc.11` · 分支 `docs/live-genui-next-phase` · 基线 `9af3efc5`

## 修复复核

**9 项问题均已在当前工作区修复。** 保留六领域分包、单一响应式引擎和现有 Rust IR。下表记录修复后的行为，后半部分保留审查时的原始数据和复现步骤，原始行号以审查基线为准。

| 编号 | 修复结果                                                                                                                                                    | 可复查的证据                                                                                                                                                                      |
| ---- | ----------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 01   | 直接和懒加载宿主共用挂载逻辑。初始化中断开会释放新作用域，清理中重连会等旧实例释放完毕。                                                                    | [直接注册](../../../packages/core/runtime-dom/__tests__/defineElement.spec.tsx) · [懒加载](../../../packages/web-c/web-c-runtime/__tests__/adapter-contract.spec.ts)              |
| 02   | `Show` 按条件的布尔结果切换。条件仍为真时，输入框保留原节点、焦点和草稿。                                                                                   | [分支与清理](../../../packages/core/runtime-dom/__tests__/controlFlow.spec.ts) · [Chrome 验收](../../../scripts/check/check-web-components-browser.ts)                            |
| 03   | 插槽出口随分支作用域注销。默认和具名内容可以再次投影，同名出口接收原节点，同一轮追加的内容也能保留。                                                        | [投影回归](../../../packages/core/runtime-dom/__tests__/slot.spec.tsx)                                                                                                            |
| 04   | 显式水合识别空区域和未实例化的组件。缺失根、孤立子标记、错误标签和缺失的真实目标仍会报错。                                                                  | [编译到 SSR 再接管](../../../packages/compiler/compiler/__tests__/semantic-matrix-runtime.spec.ts) · [两种接管入口](../../../scripts/check/check-hydration-reactivity-browser.ts) |
| 05   | 键计算失败时，旧请求失效，错误可读。主动释放停止来源订阅。按原输入顺序复测 1,000 个键，关闭缓存时写入 0 次，开启时峰值 128 条，释放后均为 0。               | [资源测试](../../../packages/features/resource/__tests__/resource.spec.ts) · [缓存规则](../../api/resource.md)                                                                    |
| 06   | 单项查找只读对应标记。在 Chrome 开发和生产构建中，100、500、1,000、2,000 行分别读取 200、1,000、2,000、4,000 次，所有行的绑定值都正确。                     | [次数、越界及损坏目标](../../../packages/core/runtime-dom/__tests__/hydration.spec.ts)                                                                                            |
| 07   | 恢复 create 下 5 个测试文件的 53 项用例，两个 CLI 及 registry 显式纳入根类型检查。插件版本按工作区包名读取。                                                | [测试配置](../../../vitest.config.ts) · [类型检查配置](../../../tsconfig.json)                                                                                                    |
| 08   | 从本地归档安装两个插件，核对 Zeus 依赖和 TypeScript。另建仅安装框架的项目，复制归档内文件，确认包装器无法解析指定构建工具，再创建 React、Vue 组件和渲染器。 | [依赖检查](../../../scripts/check/check-runtime-dependency-boundary.ts) · [缺失产物和意外依赖反例](../../../scripts/check/__tests__/runtime-consumer.spec.ts)                     |
| 09   | 方向检查和私有包检查共用三类依赖字段。三个同领域违规样本都被拒绝。文档分别列出私有标记、固定组和独立发布名单。                                              | [结构反例](../../../scripts/check/__tests__/check-structure.spec.ts) · [包架构](../../architecture/packages.md)                                                                   |

### 最终验证

| 验证项           | 结果                                                                                                                                                                                                                                       |
| ---------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| 全仓单测         | `pnpm test-unit --maxWorkers=2 --reporter=verbose` 退出码 0，283 个文件、3,502 项全部通过，耗时 240.98 秒。前一轮与其他检查并行时，Vue 生成代码测试的子进程曾报 `ETIMEDOUT`，该文件单跑 3 项通过，随后全仓独立复跑通过。未放宽超时或断言。 |
| 编译、结构和格式 | `pnpm check`、`pnpm check:structure`、`pnpm lint`、变更文件 Prettier 检查、`git diff --check` 通过。按 `tsc --listFilesOnly` 核对，create 领域纳入 30 个源码文件和 5 个测试文件。                                                          |
| 桌面 Chrome 159  | Web Components 11 项、SSR 水合 11 项、水合后的响应式更新 8 项、最小 DOM 更新 5 项全部通过，运行时清理检查也通过。本次未复跑 Firefox 和 WebKit。                                                                                            |
| 构建与交付       | 重建相关包及声明，重新生成 API 快照与预期文件一致。运行时互通、服务端安全导入、包导出、CommonJS 入口、包装器依赖检查均通过。Native 与 WASM 在 5 组样例上 20 项一致。                                                                       |
| 版本与发布输入   | `check:package-versions` 和 `check:create-zeus-versions` 通过。工作区的 [UI 配对契约](../../../meta/contracts/create-zeus-ui.json) 仍未被 Git 跟踪，提交既有模板变更时需一起纳入。未执行发布。                                             |

### 接口及适用范围

- 底层 `CustomElementMountLifecycle.connect()` 在连接中断或重入时可返回 `undefined`，使用返回值的调用方需判空。已同步[类型快照](../../api/snapshots/runtime-dom.main.api.md)。
- 启用 `staleTime` 时，每个资源最多保留 128 项，按最近使用顺序淘汰。超过上限后访问旧键可能重新请求。容量为本次采用的默认策略。
- 水合计划 v1 缺少调用图。当容器内已有合法根时，无法区分完全没有执行的组件定义与所有标记都被删除的实例。仍有子标记时会拒绝缺失的根。详见[接管契约](../../api/runtime-ssr.md)。
- 上下文桥接现在直接使用基础插入逻辑，消除了 `runtime-dom` 的静态导入环。保留响应式引擎内部的两组相互引用和 Rust 的递归单元。未修改编译器输出、黄金样例或历史配对记录。

## 原始审查结论与优先级

**建议保留编译器优先、单一响应式引擎和六领域分包。下一轮优先修复四个在 Chrome 中复现的运行时问题。** 它们分别影响断开后的副作用、表单输入、插槽内容和服务端页面接管。现有基础能力足以支持局部修复。

| 优先级     | 问题                            | 用户能观察到的结果                        | 验收条件                               |
| ---------- | ------------------------------- | ----------------------------------------- | -------------------------------------- |
| P1 · 01    | 自定义元素在初始化期间断开      | 已移除的元素仍执行 effect，重连沿用旧实例 | 断开后无更新，重连只初始化一次         |
| P1 · 02    | `Show` 条件结果不变仍重建       | 焦点、未提交输入和局部状态丢失            | 同一分支保留节点和组件实例             |
| P1 · 03    | Light DOM 旧插槽未注销          | 分支重新显示后，默认和具名内容都消失      | 原节点重新投影，后续追加仍有效         |
| P1 · 04    | 显式水合误判空分支              | 合法 SSR 页面抛出缺少标记或目标的错误     | 空区域和未执行的子组件可正常接管       |
| P2 · 05    | Resource 的错误和释放路径不完整 | 旧结果被当作最新数据，释放后仍读取来源    | 旧请求失效，错误可见，显式释放停止订阅 |
| P2 · 06    | 重复标记查找为平方级            | 大列表显式水合重复遍历相同目标            | 单个标记的查找次数保持常数级           |
| P2 · 07–09 | 测试与依赖检查存在盲区          | 检查通过时仍有用例未运行或前提未验证      | 在反例上确认每项检查都会失败           |

P1 建议在受影响功能进入下一候选版本前修复。P2 建议随后处理，测试配置可与运行时修复并行。以下将运行结果、静态观察和当前工作区特有的风险分开记录。

**提交前注意事项**　[模板](../../../packages/create/create-zeus/templates/webc-consumer-ts/package.json#L12) 已选择 UI `0.2.0-rc.12`，对应的 [配对契约](../../../meta/contracts/create-zeus-ui.json) 在审查时尚未被 Git 跟踪。在临时目录用 [现有配对函数](../../../scripts/release/create-zeus-versions.ts#L38) 对照，带契约时检查通过，缺少它时回退到 [Core rc.11 的历史记录](../../../meta/release/pairing/v0.2.0-rc.11.json)，模板版本检查报 `rc.12 != rc.11`。若提交这批改动，需一并纳入新契约，保留历史配对记录。此项只针对当前未提交的改动。

## 架构判断

### 值得保留的设计

| 设计          | 审查证据                                                                                                                                                                                       | 判断                                                                                           |
| ------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------- |
| 六领域边界    | 38 个包，54 条去重的工作区依赖边，其中 15 条跨领域，包级图无环。固定发布组 32 包，Native 组 8 包                                                                                               | 当前方向符合 [结构规则](../../../scripts/check/check-structure.ts#L90)。没有发现需要搬包的证据 |
| Rust 编译核心 | [流水线](../../../crates/zeus_compiler/src/pipeline.rs#L68) 统一组织解析、诊断、分析和发射。两个宿主的 46 个黄金样例逐字段通过，另有 213 次转换结果一致                                        | 保留同一套 Rust IR 和宿主适配方式。新增语义优先补目标间和浏览器端的行为测试                    |
| 响应式与 DOM  | [公共入口](../../../packages/core/signal/src/index.ts) 保持六个原语。批处理对照只观察到初值 2 和最终值 4，根释放后写入 5 没有再触发。带键列表从 `[1,2]` 变到 `[2,1]`，原第一行节点移动到第二位 | 精确更新和作用域清理能力已经存在。优先修正调用这些能力的控制流和宿主代码                       |

### 需要收紧的边界

**编译计划与运行时实例。** [流水线文档](../../architecture/compiler/pipeline.md#L103) 写明 codegen 消费水合计划。[实际代码](../../../crates/zeus_compiler/src/pipeline.rs#L120) 先算计划，向两侧发射器传 IR，最后才将计划附加到结果。[SSR](../../../crates/zeus_compiler/src/codegen/ssr.rs#L772) 和 [DOM](../../../crates/zeus_compiler/src/codegen/dom/emit.rs#L335) 共用标记 ID 格式化函数，各自决定标记的使用位置。因此两宿主输出一致，仍不能证明计划能接管实际 HTML。应给标记种类、可为空的条件和实例归属建立共同约束，先用第 04 项的往返测试固定行为，再决定哪些事实需要在分析阶段共享。

**自定义元素的两条挂载路径。** [直接注册](../../../packages/core/runtime-dom/src/defineElement.ts#L506) 和 [按定义挂载](../../../packages/core/runtime-dom/src/defineElement.ts#L680) 两次编排子节点捕获、上下文解析、样式、表单同步和投影。建议先用同一套断开、重连、投影测试覆盖两条路径，再提取共用的资源申请和清理逻辑。保留两种入口各自的属性初始化规则。

**包内耦合。** 对 261 个 TS/TSX 源文件分析静态值导入与再导出，发现三组文件循环。两组在 `signal` 内部，涉及 `effect ↔ dep` 和 `ref / reactive / handlers`。第三组为 [context](../../../packages/core/runtime-dom/src/context.ts#L279) → [insert](../../../packages/core/runtime-dom/src/insert.ts#L7) → [scopedSubtree](../../../packages/core/runtime-dom/src/scopedSubtree.ts#L3) → context。未观察到加载失败。后者可让上下文桥接只依赖基础插入能力，并保留开发态诊断。Rust 的 `lower/mod.rs` 和 `codegen/dom/emit.rs` 分别为 2,667 和 1,789 行，存在真实递归关系，按行数切分的收益很低。

**维护成本。** 按附录口径，`scripts/` 下非测试代码约 6.74 万行，包与 Rust 编译核心的 `src` 合计约 5.64 万行。脚本包含发布、构建、基准和检查，行数只反映维护范围。建议优先修复第 07–09 项已验证的检查盲区，减少包名单、路径和版本规则的重复维护。

## 四个优先修复的问题

### 01 · 初始化期间断开，宿主仍持有活动作用域

[customElementContract.ts 第 128–153 行](../../../packages/core/runtime-dom/src/customElementContract.ts#L128) · [defineElement.ts 第 476–489 行](../../../packages/core/runtime-dom/src/defineElement.ts#L476) · [setup 调用位置](../../../packages/core/runtime-dom/src/defineElement.ts#L557)

在 `setup` 里注册读取外部信号的 effect 和清理回调，然后同步发出 `ready`。外部监听器在收到事件时调用 `host.remove()`。等待一个事件循环后更新信号，再把同一元素接回文档。Chrome 中 Light DOM 和 Shadow DOM 的结果相同。

| 操作                  | 断开后 cleanup 次数 | 离线写信号后 effect 累计次数 | 重连后 setup 累计次数 |
| --------------------- | ------------------: | ---------------------------: | --------------------: |
| 挂载完成再移除        |                   1 |                            1 |                     2 |
| 在 ready 监听器里移除 |                   0 |                            2 |                     1 |

`mounted ??= mount()` 要等 `mount()` 返回才能存入挂载句柄。同步触发的 `disconnect()` 此时读到空句柄，随后已经断开的宿主又保存了新挂载。只在 `connectedCallback` 开头检查 `isConnected` 无法覆盖这段时间。

**修复建议**　在开始挂载时记录本次连接，断开时立即使其失效。挂载返回后检查这次连接是否仍有效，失效就释放刚创建的资源。补测同步移除、移除后立刻重连、正常移动以及重复断开，验证每个挂载只清理一次，新连接不会被旧挂载覆盖。

### 02 · 条件仍为真，Show 重建了正在编辑的输入框

[controlFlow.ts 第 28–40 行](../../../packages/core/runtime-dom/src/controlFlow.ts#L28) · [insert.ts 第 48–61 行](../../../packages/core/runtime-dom/src/insert.ts#L48) · [scopedSubtree.ts 第 54–69 行](../../../packages/core/runtime-dom/src/scopedSubtree.ts#L54)

```tsx
const [n, setN] = createSignal(1)
function Field() {
  return <input />
}
function App() {
  return (
    <div>
      <Show when={n() > 0}>
        <Field />
      </Show>
    </div>
  )
}
```

用 Zeus 编译并挂载，聚焦输入框，写入 `saved`，再调用 `setN(2)`。条件两次均为真，但输入框对象改变，值变回空字符串，焦点丢失。给 `Field` 加计数器，初始化 2 次、清理 1 次。对照组将条件提取为 `const positive = createMemo(() => n() > 0)`，使用 `when={positive()}` 后，节点、值和焦点均保留。

`mountShow` 将条件与分支构造放在同一动态绑定里。依赖变化时，`replace` 先释放旧子树，再求新值。建议在 `Show` 边界比较分支选择结果，分支真正切换时才替换子树。测试要覆盖真到真、假到假、实际切换、分支内部文本更新与清理次数。保留分支内部独立绑定以及对非法函数条件的诊断。

### 03 · Light DOM 插槽随分支卸载后，旧出口仍会分配内容

[slot.ts 第 54–103 行](../../../packages/core/runtime-dom/src/slot.ts#L54) · [出口注册](../../../packages/core/runtime-dom/src/slot.ts#L152) · [插槽现有测试](../../../packages/core/runtime-dom/__tests__/slot.spec.tsx#L471)

```tsx
const [visible, setVisible] = createSignal(true)
defineElement('z-panel', { shadow: false }, () => (
  <Host>
    <div>
      <Show when={visible()}>
        <main>
          <Slot />
          <Slot name="title" />
        </main>
      </Show>
    </div>
  </Host>
))
```

宿主初始包含 `<span>A</span><b slot="title">B</b>`。首次显示正常。依次设置 `false`、`true` 并分别等待 DOM 变动处理完毕，新的 `main` 只剩插槽注释。追加默认节点 C 也不可见。移除宿主后，A、B、C 全部重新出现在宿主下，确认内容仍在。

投影器把每次新建的出口追加到 `outlets`，没有随分支清理注销。旧出口排在前面，先把节点加入 `claimed`，已脱离文档的旧子树仍能接收这些节点。

**修复建议**　把出口注册和注销绑定到创建它的作用域。注销时保留消费者节点并重新分配给仍生效的出口。不能只按 `isConnected` 过滤，因为新出口在组装片段时也尚未连接。回归测试还应验证同名出口优先级、fallback 和多次切换后的原节点身份。

### 04 · 显式水合将合法的空内容识别为结构不匹配

[分析阶段](../../../crates/zeus_compiler/src/analysis/hydration.rs#L24) · [控制流计划](../../../crates/zeus_compiler/src/analysis/hydration.rs#L212) · [计划消费](../../../packages/core/runtime-dom/src/hydration.ts#L149) · [目标查找](../../../packages/core/runtime-dom/src/hydration.ts#L343) · [公开契约](../../api/runtime-ssr.md#L212)

对每个示例分别用 `transformModule` 编译到 SSR，以 `renderToString(App)` 生成 HTML，浏览器解析后把同一次编译的完整计划交给 `hydratePlan`。有绑定的节点按 occurrence 提供处理器。

| 组件内容                                                                                        | 实测结果                                 |
| ----------------------------------------------------------------------------------------------- | ---------------------------------------- |
| `<div><Show when={false}><b>yes</b></Show></div>`                                               | `ZEUS_HYDRATION_TARGET_MISSING: c1.s3`   |
| `<ul><For each={[]}>{row => <li>{row}</li>}</For></ul>`                                         | `ZEUS_HYDRATION_TARGET_MISSING: c1.f3`   |
| `<div>{false && <em>ok</em>}</div>`                                                             | `ZEUS_HYDRATION_TARGET_MISSING: c1.r5`   |
| 同一模块先声明 `Nested`，然后渲染 `<div><Show when={false}><Nested /></Show><i>after</i></div>` | `ZEUS_HYDRATION_MARKER_MISSING: c1.root` |
| 条件为真、有可见 fallback 或两行非空列表                                                        | 通过。两行列表调用了 2 次绑定处理器      |

这里有两个可以独立验证的原因。

1. **区域不一定有内容节点。** `nodeOccurrences` 统一查询标记后的非注释节点。空区域在末尾找不到节点，在它后面追加一个无关的 `<i>` 却能通过。应区分区域锚点与需要真实 DOM 目标的元素、文本绑定。
2. **模块内的声明不一定有运行实例。** 计划列出模块中的所有组件根，`hydratePlan` 逐个强制查找。条件分支没有执行 `Nested` 时，其定义对应的根标记并不存在。应明确入口根与实际出现的组件实例，仍然拒绝损坏的必需标记。

**影响边界**　上述失败出现在显式 `hydratePlan()`。对照组使用 `autoHydrate: true` 编译，再以 `render(App, root, { hydrate: true })` 接管包含空 Show、空 For 和未实例化子组件的页面，根节点保持同一对象，没有水合错误。建议将两条路径分别纳入编译到浏览器的往返测试，保留错误标签、丢失真实目标等负例。

## 资源管理和性能

### 05 · Resource 的错误、订阅与缓存需要使用一致的生命周期

[缓存键与请求代次](../../../packages/features/resource/src/index.ts#L56) · [写入与释放](../../../packages/features/resource/src/index.ts#L136) · [Resource 契约](../../api/resource.md) · [现有测试](../../../packages/features/resource/__tests__/resource.spec.ts)

| 场景                                            | 实测与原因                                                                                                                                                                                          | 建议验收                                                                                                    |
| ----------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------- |
| 旧请求尚未结束，新来源的 `key` 抛错             | `keyOf` 在 `cancel()` 和错误处理之前执行，自动请求的拒绝被捕获后忽略。旧请求完成后状态变成 `success`，数据为旧值。首次以对象为来源且未提供 `key` 时，状态一直为 `pending`，`error()` 为 `undefined` | 先让旧请求失效，再计算键。键错误进入可观察的错误路径，旧结果不得提交。手动 `refetch()` 仍能向调用方报告错误 |
| 主动调用 `resource.dispose()` 后改变来源        | 创建资源的根仍活动时，来源读取次数从 1 增至 2，请求次数保持 1。根停止后才不再读取。清理函数取消请求和清空缓存，未停止跟踪来源的 effect                                                              | 为来源订阅提供独立可停止的作用域。显式释放和根释放都能停止读取，重复释放安全                                |
| 长驻搜索框依次查询 1,000 个唯一值，再查询第一个 | 不设置 `staleTime` 或设为 0 时，均请求 1,001 次并保留 1,000 条缓存。设为 60 秒时请求 1,000 次。三组在释放后均归零                                                                                   | 关闭复用时跳过缓存写入。启用复用时明确容量或过期清除策略                                                    |

第一项只需要一个异步请求就能复现。下例最终输出 `success`、`old value` 和 `undefined`，此时来源已经变为 `bad`。

```ts
import { createRoot, createSignal } from '@zeus-js/zeus'
import { createResource } from '@zeus-js/resource'

const [source, setSource] = createSignal('ok')
let finish!: (value: string) => void
const [resource, stop] = createRoot(
  dispose =>
    [
      createResource(
        source,
        () =>
          new Promise<string>(resolve => {
            finish = resolve
          }),
        {
          key(value) {
            if (value === 'bad') throw new Error('key error')
            return value
          },
        },
      ),
      dispose,
    ] as const,
)
setSource('bad')
finish('old value')
await new Promise(resolve => setTimeout(resolve, 0))
console.log(resource.status(), resource.data(), resource.error())
stop()
```

缓存条数来自隔离 Chrome 页面中对测试键的 `Map.set` 观察和 `Map.size` 采样，测试后恢复原方法。这里只衡量仍保留的条目，没有推算堆内存大小。

### 06 · hydratePlan 对重复标记的查找随行数平方增长

[遍历绑定](../../../packages/core/runtime-dom/src/hydration.ts#L153) · [按出现位置查找目标](../../../packages/core/runtime-dom/src/hydration.ts#L233)

在独立页面重复插入 `<!--zeus:hydrate:c1.row--><i>A</i>`，使用一个带属性绑定的模板节点。每个处理器调用一次 `context.attr(node.id, 'title', () => String(i), i)`。统计本次接管对注释节点 `nextSibling` 的读取次数。

| 重复行数 n | 绑定处理器调用 | 实测读取次数 |
| ---------: | -------------: | -----------: |
|        100 |            100 |       10,100 |
|        500 |            500 |      250,500 |
|      1,000 |          1,000 |    1,001,000 |
|      2,000 |          2,000 |    4,002,000 |

`nodeOccurrences` 先解析整组目标，每个处理器的 `node(id, expectedTag, occurrence)` 又通过 `nodes()` 映射整个数组，然后取其中一项。单个绑定的上述简单布局恰好产生 `n + n²` 次读取。这个指标反映算法工作量，不能换算为整页耗时。

**修复建议**　单次查找先按 occurrence 取标记，再解析该目标。或者在一次接管期间复用已经校验过的目标数组。测试应锁定线性增长、重复项顺序、越界诊断和标签校验。

## 测试与工程治理

### 07 · 脚手架和注册表的 5 个测试文件被整域排除

[Vitest 配置](../../../vitest.config.ts#L72) · [TypeScript 配置](../../../tsconfig.json#L76) · [失效路径](../../../packages/create/create-zeus/__tests__/scaffold.spec.ts#L19)

- `vitest.config.ts` 排除 `packages/create/**`，同时又单列模板目录。临时配置只收集 `packages/create/*/__tests__/*.spec.ts` 后，4 个文件的 45 项通过，另一个文件在收集阶段因 `packages/devtools/vite-plugin/package.json` 不存在而失败。
- 只在 Vitest 内存转换中将这条路径改为 `packages/tooling/vite-plugin/package.json`，同一组变为 **5 个文件、53 项全部通过**。仓库里的测试和配置保持原状。
- 根 `tsconfig.json` 仍包含 `create/*/src` 和 `create/*/__tests__`。用 `tsc --listFilesOnly` 核对，除了显式列入的 registry，只有 create-zeus 的 `target.ts` 和 `scaffold.ts` 被间接带入。临时显式纳入三个包的源码和测试后，类型检查通过。

**修复建议**　只排除模板项目，恢复 5 个文件。按工作区包名查找插件清单，去掉迁移前路径。根类型检查明确包含两个 CLI，或在 CI 中逐包执行等价检查。现有打包和模板验收继续保留。

### 08 · 运行时依赖检查没有验证“无构建工具也能运行”

[安装步骤](../../../scripts/check/check-runtime-dependency-boundary.ts#L207) · [判定逻辑](../../../scripts/check/check-runtime-dependency-boundary.ts#L243) · [运行探针](../../../scripts/check/check-runtime-dependency-boundary.ts#L308)

本机执行 `pnpm check:runtime-boundary` 返回成功。React 包装器的临时项目实际装入 TypeScript、bundler-plugin、component-analyzer、component-dts、compiler-native 共 5 个构建工具。插件入口需要这些依赖，脚本也记录了这个取舍。**问题在于检查结果超出了实验能证明的范围。**

- `leaked` 先从 6 个指定名称筛选，再检查每个名称是否属于同一列表，结果恒为真。超出运行时名单的统计也固定标为成功。
- `/runtime` 的执行测试使用同一个已安装工具链的项目，成功信息称这些工具不存在。临时项目只安装 React 包装器。Vue 入口仅做静态检查，缺失构建文件时还会跳过。

建议拆成三个独立断言，分别验证插件在完整依赖下可加载、React 和 Vue 的运行时入口在无法解析构建工具时均可执行、安装树变化符合已审查的预期。对照测试可让临时运行时入口引入一个禁止依赖，确认命令会失败。不要依据安装树推断浏览器包体积。

### 09 · 私有包检查漏掉可选依赖，文档和测试样本也已过期

[结构检查](../../../scripts/check/check-structure.ts#L255) · [测试样本](../../../scripts/check/__tests__/check-structure.spec.ts#L69) · [架构文档](../../architecture/packages.md#L205) · [独立发布列表](../../../scripts/release/standalone-release.ts#L19)

复制 38 个清单至临时目录，将同属 tooling 的 `@zeus-js/devtools-consumer` 标为私有，让 `vite-plugin` 分别从三种依赖字段引用它。用 `ZEUS_STRUCTURE_ROOT` 指向各临时副本，保持包名、领域和发布列表相同。

| 来源字段               | 检查退出码 | 结论             |
| ---------------------- | ---------: | ---------------- |
| `dependencies`         |          1 | 正确拒绝         |
| `peerDependencies`     |          1 | 正确拒绝         |
| `optionalDependencies` |          0 | 未触发私有包检查 |

依赖方向检查读取三种字段，私有包检查只读取前两种。建议共用同一套生产依赖枚举，并把这个同领域反例加入测试。**这是检查缺口，当前 38 个实际清单没有声明为私有的包。** 文档和测试样本仍将 `compiler-wasm`、`devtools-consumer`、`zeus-ui` 列为私有。前两个已有 [独立发布工作流](../../../.github/workflows/devtools-release.yml#L3)。应分别记录清单的私有标记、是否纳入固定组和是否有发布流程，不能从任一状态推断其他两项。

## 审查时建议的实施顺序

1. **先补失败用例。** 在真实浏览器测试中记录断开时的 effect 次数、原生输入状态与插槽节点身份。显式水合用真正的 SSR 输出覆盖空分支和未实例化组件，同时保留自动水合对照。
2. **分开修复。** 将连接期间的清理、插槽注销、`Show` 分支选择和显式水合分别提交。水合先约定哪些标记允许空内容，再调整分析和运行时。每一步保留原有诊断负例。
3. **恢复质量检查的可信度。** 恢复 create 的 53 项测试，补齐无工具链执行和私有可选依赖的反例。用固定调用次数验证水合性能，用资源状态和缓存条数验证异步清理。

## 附录 · 修复前的证据与限制

审查覆盖 2026 年 12 月 14–15 日的 Zeus 工作区。两次核对的 HEAD 和已跟踪文件差异一致，包含用户已有的 22 个已修改文件。审查期间读取了未跟踪的脚手架配对契约。第 01–06 项对应的产品代码均未出现在这批工作区差异中。仅增加本报告，未修改产品实现、测试配置、黄金快照或发布记录。

环境为 macOS arm64、Node 24.16.0、pnpm 10.33.4、Rust 1.95.0、Chrome 159。使用本地依赖。浏览器实验以 Rust 编译器处理 TSX、以工作区源码构建运行时，使用独立的无头 Chrome 页面。第 01–03 项在开发和生产标志下均复现。

| 检查                                                                                                                              | 结果                                                                                                                                                             |
| --------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `pnpm check`、`pnpm check:structure`、`pnpm lint`、`git diff --check`                                                             | 通过。12 月 15 日复核类型、结构与差异检查                                                                                                                        |
| `cargo test --workspace --locked`、`cargo fmt --all -- --check`、`cargo clippy --workspace --all-targets --locked -- -D warnings` | 263 项 Rust 测试通过，格式与 Clippy 通过                                                                                                                         |
| Native 与 WASM 的包级测试、`pnpm check:compiler-parity`                                                                           | Native 33 项、WASM 4 项通过。WASM 语料包含 213 次一致转换，另有 5 个样例共 20 项一致性检查通过                                                                   |
| 两宿主独立 Release 构建与黄金样例复核                                                                                             | 新编译的 Native、WASM 及已有 Native 对 46 个样例的 `code`、`map`、`diagnostics`、`hydrationPlan`、`hmrPlan` 逐字段比较一致。未刷新样例                           |
| `pnpm test-unit --maxWorkers=4`                                                                                                   | 277 个文件，3,420 项通过、3 项超时。涉及 latest-tag-rehearsal、Vue generatedConsumer 和 WC public-declarations。当时 Rust 构建并行运行                           |
| 失败文件串行复跑、全量降至 2 个 worker                                                                                            | 3 个文件的 12 项均通过。全量复跑在会话中断后留下的 Vitest 结果缓存显示 277 个文件均为 `failed: false`，未取得该进程的最终退出码。未把 3 次超时计为确定的功能缺陷 |
| `pnpm check:runtime-interop`、`pnpm check:ssr-safe-import`、`pnpm check:exports`、`pnpm check:runtime-boundary`                   | 基于工作区已有 JS 构建产物通过，最后一项的验证边界见第 08 项                                                                                                     |
| `pnpm check:package-versions`、`pnpm check:create-zeus-versions`、`pnpm check:workflows`                                          | 通过。工作流检查包含对 4 条 `concurrency.queue` 语法提示的现有豁免                                                                                               |
| `pnpm check:secrets`、`pnpm check:git-safety`                                                                                     | 内置规则通过，分别扫描 2,045 个已跟踪文件和 222 份脚本。未做完整供应链审计                                                                                       |

**统计口径**　包图只计算 `packages/<领域>/<包>/package.json` 中 dependencies、peerDependencies 和 optionalDependencies 指向本仓库包的去重有向边。文件图检查包内 `src` 的静态值导入和再导出，排除声明文件与类型专用导入，不覆盖动态加载。行数统计 Git 跟踪的 JS、TS、TSX、Rust 等源码，包含注释和空行，排除测试目录和测试文件。包源码额外排除模板、测试样例和基准目录。

**适用范围**　这是对全仓结构和关键路径的抽样审查。没有逐行审阅所有脚本，也没有运行完整的 Firefox、WebKit、七平台安装或真实发布矩阵。性能结论限于文中记录的操作次数和缓存条数。浏览器实验及临时对照配置未加入仓库测试套件。
