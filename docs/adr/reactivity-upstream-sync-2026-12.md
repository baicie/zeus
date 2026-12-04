# Vue 响应式上游同步复核（2026-12）

日期：2026-12-04。状态：已完成定向同步。

## 结论

Zeus 不应整体替换为 Vue 3.6 RC 的新依赖图，也不应重新引入 `alien-signals`。当前引擎有 Zeus 自己的 owner 隔离、cleanup 顺序、异常传播、同步批处理和多物理包保护。它们是运行时契约，不能通过替换上游实现自动保留。

截至 2026-12-04，Vue 稳定版及 npm `@vue/reactivity@latest` 均为 `3.5.47`，Git SHA 为 `4d464dc86a2861b6bc2aff36c3a5850ccb2d3f7c`。`3.6.0-rc.17` 属于预发布线。[Vue 3.5.47](https://github.com/vuejs/core/releases/tag/v3.5.47) · [Vue 3.6.0-rc.17](https://github.com/vuejs/core/releases/tag/v3.6.0-rc.17)

**来源可追到三处。** Zeus 在 `008df779` 引入的 12 个派生模块，按相同 TypeScript 转译并归一化导入导出、注释和告警前缀后，与 Vue `v3.5.34` 的对应模块等价。原提交没有记录复制自哪个上游 SHA。2026-10 的账本以 `v3.5.44` 为审计对照。此次用 `v3.5.47` 验证三个行为。UI 的 GenUI 包继续通过 `@zeus-web/zeus-compat` 消费公开原语，以上修复只涉及内部 watcher。[Zeus 引入提交](https://github.com/baicie/zeus/commit/008df779c124f61d92927bb1a1d9e7e7eeedca2e) · [Vue 3.5.34 派生模块](https://github.com/vuejs/core/tree/57545e958ae28ed17aa9e0ed321abcd8dc99f752/packages/reactivity/src) · [历史账本](./reactivity-upstream-ledger.md)

本次只同步了 `watch.ts` 中三个可验证的行为修复。

1. `once` watcher 在回调同步写回监听源时只执行一次。回调开始时设置防重入标记，保留原有 `finally` 停止和 cleanup 语义。
2. `watch([sourceA, sourceB], cb, { deep: 1 })` 按每个 source 的深度计算。多源 getter 的包装数组额外消耗一层深度。
3. `watch([], cb, { immediate: true })` 会执行一次回调。

`effectScope.ts` 中“已停止但仍为当前 scope 时立即执行新 cleanup”的修复在 Zeus 当前代码中已经存在，因此没有重复修改。

## 复核证据

当前 Zeus `4645cd00` 的响应式测试基线是 312 个测试。加入三项回归后运行：

```bash
pnpm exec vitest run --project unit packages/core/signal/__tests__
```

在 Node 24.16.0 上，20 个测试文件、315 个测试全部通过。`pnpm check`、`pnpm check:structure` 通过。重新构建 Signal 及类型后，`pnpm check:runtime-interop` 验证了开发和发布构建的 ESM、CJS 和混合加载，`pnpm check:release-artifacts` 验证了 32 个发布包的 tarball。

以下结果来自同输入对照。回归直接加载 Zeus 的 TypeScript 源码。[watch 回归用例](../../packages/core/signal/__tests__/watch.spec.ts)

| 观测                                                                | Zeus `4645cd00`     | Vue 3.5.47 与修复后的 Zeus     |
| ------------------------------------------------------------------- | ------------------- | ------------------------------ |
| `once` 回调同步写回监听源                                           | 回调两次            | 回调一次，在写回返回后清理一次 |
| 两个对象源、`deep: 1`，依次修改直接属性、嵌套属性、另一源的直接属性 | 各步累计 0、0、0 次 | 各步累计 1、1、2 次            |
| 空多源并设置 `immediate: true`                                      | 回调零次            | 回调一次                       |
| 当前 scope 已停止，随后登记 cleanup                                 | 立即清理            | 立即清理，沿用已有实现         |

上游对应变更见 [once 防重入](https://github.com/vuejs/core/commit/009507782ab7bd1ee3b280b91406e54b904f12d5)、[多源遍历深度](https://github.com/vuejs/core/commit/b62a02c2e21b93fdc805d6209f8a174f264c1f64)、[immediate 首次执行](https://github.com/vuejs/core/commit/1f2ca7e4837b1b0de0b91048fffdb03710c0b03e)。

## 明确不跟随的改动

- Vue 3.6 RC 的 `system.ts` 依赖图重构。它涉及 owner、异常、同步调度和重复引擎保护，需另有完整迁移设计与真实负载收益，当前不具备条件。
- `arrayInstrumentations` 的遍历优化。它只影响性能，尚无 Zeus 公开场景的实测收益。
- `@vue/shared` 的字符串缓存容量上限。当前没有针对 Zeus 工作负载的缓存增长证据。
- Vue runtime-core watcher 的 `onStop` 接口。Zeus 使用自身 owner 管理，不将 Vue runtime-core 内部接口带入 Core 公共契约。

## 后续复核门槛

未来若要继续同步 Vue，先固定上游 commit，再用 Zeus 的现有回归和 packed consumer 矩阵验证。需要新增行为时先加入失败测试，确认不违反 [`ADR-001`](./ADR-001-reactivity-engine.md) 和 [`RFC-006`](../rfcs/RFC-006-reactivity-contract.md)，再移植最小 patch。不得用刷新上游产物或替换整个 signal 目录代替验证。
