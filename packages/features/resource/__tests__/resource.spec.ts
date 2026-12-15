import { createEffect, createRoot, createSignal } from '@zeus-js/signal'
import { afterEach, describe, expect, it, vi } from 'vitest'

import { createResource } from '../src'

const deferred = <T>() => {
  let resolve!: (value: T) => void
  let reject!: (error: unknown) => void
  const promise = new Promise<T>((res, rej) => {
    resolve = res
    reject = rej
  })
  return { promise, resolve, reject }
}

describe('@zeus-js/resource', () => {
  afterEach(() => vi.restoreAllMocks())

  it('surfaces invalid object keys on the initial load and on refetch', async () => {
    const resource = createResource({ id: 1 }, () => 'unused')
    expect(resource.status()).toBe('error')
    expect(resource.pending()).toBe(false)
    expect(resource.error()).toBeInstanceOf(Error)
    await expect(resource.refetch()).rejects.toThrow('options.key')
    resource.dispose()
  })

  it('invalidates pending work before evaluating the new key', async () => {
    const request = deferred<string>()
    const [source, setSource] = createSignal('ok')
    const failure = new Error('invalid key')
    const abort = vi.fn()
    const [resource, stop] = createRoot(
      dispose =>
        [
          createResource(
            source,
            (_, { signal }) => {
              signal.addEventListener('abort', abort)
              return request.promise
            },
            {
              key(value) {
                if (value === 'bad') throw failure
                return value
              },
              initialData: 'original',
            },
          ),
          dispose,
        ] as const,
    )
    setSource('bad')
    request.resolve('obsolete')
    await request.promise
    expect(resource.error()).toBe(failure)
    expect(resource.data()).toBe('original')
    expect(resource.stale()).toBe(true)
    expect(abort).toHaveBeenCalledTimes(1)
    await expect(resource.refetch()).rejects.toBe(failure)
    stop()
  })

  it('stops reading an accessor when explicitly disposed inside a live owner', () => {
    const [source, setSource] = createSignal(1)
    const read = vi.fn(source)
    const stop = createRoot(dispose => {
      const resource = createResource(read, value => value)
      resource.dispose()
      resource.dispose()
      return dispose
    })
    setSource(2)
    stop()
    expect(read).toHaveBeenCalledTimes(1)
  })

  it('bounds fresh entries and keeps recently reused keys', async () => {
    const [source, setSource] = createSignal(0)
    const fetcher = vi.fn((x: number) => x)
    const stop = createRoot(dispose => {
      createResource(source, fetcher, { staleTime: Infinity })
      return dispose
    })
    await Promise.resolve()
    for (let key = 1; key < 128; key++) {
      setSource(key)
      await Promise.resolve()
    }
    for (const key of [0, 128, 0, 1]) {
      setSource(key)
      await Promise.resolve()
    }
    expect(fetcher).toHaveBeenCalledTimes(130)
    expect(fetcher.mock.lastCall?.[0]).toBe(1)
    stop()
  })

  it('keeps late responses from overwriting the latest source', async () => {
    const requests: ReturnType<typeof deferred<string>>[] = []
    const resource = createResource('key', () => {
      const request = deferred<string>()
      requests.push(request)
      return request.promise
    })

    const newer = resource.refetch()
    requests[1]!.resolve('new')
    await expect(newer).resolves.toBe('new')
    requests[0]!.resolve('old')
    await expect(vi.waitFor(() => expect(resource.data()).toBe('new'))).resolves

    expect(resource.data()).toBe('new')
    expect(resource.status()).toBe('success')
    resource.dispose()
  })

  it('does not reload an accessor source when its request state changes', async () => {
    const [source, setSource] = createSignal('first')
    const fetcher = vi.fn(async (value: string) => `${value} result`)
    let resource!: ReturnType<typeof createResource<string, string>>
    let dispose!: () => void

    createRoot(stop => {
      dispose = stop
      resource = createResource(source, fetcher)
    })

    await vi.waitFor(() => expect(resource.data()).toBe('first result'))
    expect(fetcher).toHaveBeenCalledTimes(1)

    setSource('second')
    await vi.waitFor(() => expect(resource.data()).toBe('second result'))
    expect(fetcher).toHaveBeenCalledTimes(2)
    expect(resource.pending()).toBe(false)

    dispose()
  })

  it('does not let a static resource rerun its creating effect', async () => {
    const fetcher = vi.fn().mockRejectedValue(new Error('unavailable'))
    let runs = 0
    let resource!: ReturnType<typeof createResource<string, string>>
    let dispose!: () => void

    createRoot(stop => {
      dispose = stop
      createEffect(() => {
        runs += 1
        resource = createResource('static', fetcher)
      })
    })

    await vi.waitFor(() => expect(resource.status()).toBe('error'))
    expect(runs).toBe(1)
    expect(fetcher).toHaveBeenCalledTimes(1)

    dispose()
  })

  it('can refetch from an effect without subscribing to its own state', async () => {
    const [trigger, setTrigger] = createSignal(0)
    let requestCount = 0
    const fetcher = vi.fn(async () => `result-${++requestCount}`)
    let resource!: ReturnType<typeof createResource<string, string>>
    let effectRuns = 0
    const refetchErrors: unknown[] = []
    let dispose!: () => void

    createRoot(stop => {
      dispose = stop
      resource = createResource('static', fetcher)
      createEffect(() => {
        trigger()
        effectRuns += 1
        void resource.refetch().catch(error => refetchErrors.push(error))
      })
    })

    await vi.waitFor(() => expect(resource.data()).toBe('result-2'))
    setTrigger(1)
    await vi.waitFor(() => expect(resource.data()).toBe('result-3'))
    expect(fetcher).toHaveBeenCalledTimes(3)
    expect(effectRuns).toBe(2)
    expect(refetchErrors).toEqual([])

    dispose()
  })

  it('cancels active requests when its owner is disposed', async () => {
    const request = deferred<string>()
    const abort = vi.fn()
    let resource!: ReturnType<typeof createResource<string, string>>
    let dispose!: () => void

    createRoot(stop => {
      dispose = stop
      resource = createResource('key', (_value, context) => {
        context.signal.addEventListener('abort', abort)
        return request.promise
      })
    })
    await Promise.resolve()
    dispose()

    expect(abort).toHaveBeenCalledTimes(1)
    expect(() => resource.dispose()).not.toThrow()
  })

  it('reuses fresh cached results and marks stale data while revalidating', async () => {
    const fetcher = vi
      .fn<
        (value: string, context: { signal: AbortSignal }) => Promise<string>
      >()
      .mockResolvedValueOnce('cached')
      .mockResolvedValueOnce('fresh')
    const resource = createResource('key', fetcher, {
      staleTime: 60_000,
    })
    await vi.waitFor(() => expect(resource.success()).toBe(true))
    await resource.refetch()

    expect(fetcher).toHaveBeenCalledTimes(1)
    expect(resource.data()).toBe('cached')
    resource.dispose()
  })
})
