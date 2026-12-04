# Vue 响应式上游同步复核（2026-12）

日期：2026-12-04。状态：已完成定向同步。

## 结论

Zeus 不应整体替换为 Vue 3.6 RC 的新依赖图，也不应重新引入 `alien-signals`。当前引擎有 Zeus 自己的 owner 隔离、cleanup 顺序、异常传播、同步批处理和多物理包保护。它们是运行时契约，不能通过替换上游实现自动保留。

Vue 当前稳定版是 `3.5.47`，Git SHA 为 `4d464dc86a2861b6bc2aff36c3a5850ccb2d3f7c`。`3.6.0-rc.17` 是预发布版本，不能作为 Zeus 默认同步基线。[Vue 3.5.47](https://github.com/vuejs/core/releases/tag/v3.5.47) · [Vue 3.6.0-rc.17](https://github.com/vuejs/core/releases/tag/v3.6.0-rc.17)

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

结果为 20 个测试文件、315 个测试全部通过。

三项回归分别位于 [`watch.spec.ts`](../packages/core/signal/__tests__/watch.spec.ts)：

- once callback 写回自身 source 不重入。
- numeric deep 对多源逐项计算。
- 空多源 immediate 执行一次。

隔离副本使用当前 Zeus 源码与官方 Vue 构建运行相同探针，确认原始 Zeus 在前两项分别表现为重复回调和不触发，补丁后与 Vue 3.5.47 对齐。未修改共享仓库中的临时副本。

## 明确不跟随的改动

- Vue 3.6 RC 的 `system.ts` 依赖图重构。它涉及 owner、异常、同步调度和重复引擎保护，需另有完整迁移设计与真实负载收益，当前不具备条件。
- `arrayInstrumentations` 的遍历优化。它只影响性能，尚无 Zeus 公开场景的实测收益。
- `@vue/shared` 的字符串缓存容量上限。当前没有针对 Zeus 工作负载的缓存增长证据。
- Vue runtime-core watcher 的 `onStop` 接口。Zeus 使用自身 owner 管理，不将 Vue runtime-core 内部接口带入 Core 公共契约。

## 后续复核门槛

未来若要继续同步 Vue，先固定上游 commit，再用 Zeus 的现有回归和 packed consumer 矩阵验证。需要新增行为时先加入失败测试，确认不违反 [`ADR-001`](./ADR-001-reactivity-engine.md) 和 [`RFC-006`](../rfcs/RFC-006-reactivity-contract.md)，再移植最小 patch。不得用刷新上游产物或替换整个 signal 目录代替验证。
