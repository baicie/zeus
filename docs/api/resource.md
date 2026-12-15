# Resource

`@zeus-js/resource` 提供窄的异步资源原语：状态通过 accessor 读取，请求通过 generation
与 `AbortSignal` 取消，旧请求不能覆盖新请求。

```ts
const resource = createResource(
  () => search(),
  (query, { signal }) =>
    fetch(`/api/search?q=${query}`, { signal }).then(r => r.json()),
  { key: query => query, staleTime: 5_000 },
)

resource.pending()
resource.data()
resource.error()
resource.stale()
```

应在 Zeus owner 内创建资源，以便 source accessor 自动触发重取并在 owner 释放时取消
请求。`dispose()` 会立即停止跟踪来源、取消当前请求并清空缓存，可重复调用。

对象来源需要提供 `key`。键计算失败会使前一次请求失效，`status()` 变为
`error`，`error()` 返回原始异常。已有数据保留并标记为 `stale`。手动调用
`refetch()` 时，返回的 Promise 也会以该异常拒绝。

`staleTime` 省略或小于等于零时不缓存结果。设为正数时，每个资源最多缓存
128 个键，优先淘汰最久未使用的条目。命中缓存不会延长从请求成功起算的有效期。

## 与 ErrorBoundary 集成

Resource 错误不会自动穿透到 `ErrorBoundary`。在边界 child 的绑定中显式读取
`resource.error()` 并抛出原始错误，边界即可切换到 fallback；`refetch()` 成功后调用
fallback 提供的 `reset()` 重新挂载 child：

```ts
render(() => {
  const resource = createResource('key', load)
  return ErrorBoundary({
    children: () => {
      const text = document.createTextNode('')
      bindText(text, () => {
        if (resource.status() === 'error') throw resource.error()
        return resource.pending() ? 'loading' : (resource.data() ?? 'empty')
      })
      return text
    },
    fallback: (_error, reset) => {
      const button = document.createElement('button')
      button.textContent = 'retry'
      button.onclick = () => {
        void resource.refetch().then(
          () => reset(),
          () => undefined,
        )
      }
      return button
    },
  })
}, container)
```

资源应由边界的外层 owner 持有，才能在失败分支销毁后继续 `refetch()`；owner 释放时
资源请求会通过 `AbortSignal` 取消，晚到结果也不会再次提交到已销毁的资源状态。

## 与 Query 的分工

`createResource` 是单 owner、窄作用的资源：缓存随 owner 释放，不做跨组件共享。需要
多个组件共享同一份数据、与 route loader 共用缓存，或需要 mutation 与乐观更新时，使用
`@zeus-js/query` 的 `QueryClientProvider` / `useQuery` / `useMutation`（见
[Query](./query.md)）。两者都只暴露 Zeus accessor，不把响应式引擎或第三方 observer
变成公共契约；同一数据不要同时建立 resource 与 query 两套缓存。
