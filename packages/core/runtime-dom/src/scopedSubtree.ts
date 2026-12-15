import { effectScope, getCurrentScope } from '@zeus-js/signal/internal'

import { getCurrentOwner, runWithOwner } from './context'
import {
  getCurrentErrorBoundaryHandler,
  getScopeErrorBoundaryHandler,
  setScopeErrorBoundaryHandler,
} from './errorBoundaryContext'
import { captureCurrentHostContext, withHostContext } from './hostContext'
import { insertTracked, moveRangeBefore, removeNodes } from './range'

import type { Owner } from './context'
import type { ErrorBoundaryHandler } from './errorBoundaryContext'
import type { HostRenderContext } from './hostContext'
import type { JSXValue } from './types'
import type { EffectScope } from '@zeus-js/signal/internal'

export interface ScopedSubtreeContext {
  owner: Owner | undefined
  host: HostRenderContext | undefined
}

export function captureScopedSubtreeContext(): ScopedSubtreeContext {
  return {
    owner: getCurrentOwner(),
    host: captureCurrentHostContext(),
  }
}

export class ScopedSubtree {
  private nodes: Node[] = []
  private scope: EffectScope | undefined

  constructor(
    private readonly parent: Node,
    private readonly marker: Node | null,
    private readonly context: ScopedSubtreeContext,
  ) {}

  replace(
    render: () => JSXValue,
    errorHandler?: ErrorBoundaryHandler | null,
  ): void {
    const resolvedErrorHandler =
      errorHandler === undefined
        ? (getCurrentErrorBoundaryHandler() ??
          getScopeErrorBoundaryHandler(getCurrentScope()))
        : errorHandler

    // dispose() always relinquishes the previous scope and nodes, even when a
    // cleanup throws. Keep rendering the next branch so the region stays
    // mounted and its owner effect keeps the dependencies read by `render`,
    // then report the cleanup failure.
    let disposeFailed = false
    let disposeError: unknown
    try {
      this.dispose()
    } catch (error) {
      disposeFailed = true
      disposeError = error
    }

    const scope = effectScope(true)
    const parent = this.resolveParent(this.marker)
    let nodes: Node[] = []

    try {
      scope.run(() => {
        nodes = runWithOwner(this.context.owner, () =>
          withHostContext(this.context.host, () =>
            insertTracked(parent, render(), this.marker),
          ),
        )
      })
    } catch (error) {
      // The render failure is the actionable boundary error. Cleanup still
      // runs, but must not replace it when a cleanup callback also throws.
      // This includes a cleanup failure of the previous branch.
      try {
        scope.stop()
      } catch {
        // Preserve the original render error for ErrorBoundary/render().
      }
      try {
        removeNodes(nodes)
      } catch {
        // Preserve the original render error for ErrorBoundary/render().
      }
      throw error
    }

    this.scope = scope
    setScopeErrorBoundaryHandler(scope, resolvedErrorHandler ?? undefined)
    this.nodes = nodes

    if (disposeFailed) throw disposeError
  }

  setErrorHandler(handler: ((error: unknown) => void) | undefined): void {
    setScopeErrorBoundaryHandler(this.scope, handler)
  }

  dispose(): void {
    let failed = false
    let firstError: unknown

    if (this.scope) {
      setScopeErrorBoundaryHandler(this.scope, undefined)
      try {
        this.scope.stop()
      } catch (error) {
        failed = true
        firstError = error
      } finally {
        this.scope = undefined
      }
    }

    try {
      // A cleanup callback may throw after the signal scope has already
      // released its effects. DOM ownership still has to be relinquished.
      // A direct <Slot> returns a fragment containing consumer-owned nodes.
      // Scope cleanup may already have moved them to another live outlet.
      const children = this.context.host?.lightChildren
      removeNodes(
        children?.length
          ? this.nodes.filter(node => !children.includes(node))
          : this.nodes,
      )
    } catch (error) {
      if (!failed) {
        failed = true
        firstError = error
      }
    } finally {
      this.nodes = []
    }

    if (failed) throw firstError
  }

  moveBefore(marker: Node | null): void {
    moveRangeBefore(this.nodes, this.resolveParent(marker), marker)
  }

  current(): readonly Node[] {
    return this.nodes
  }

  private resolveParent(marker: Node | null): Node {
    return marker?.parentNode ?? this.marker?.parentNode ?? this.parent
  }
}
