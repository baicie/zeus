// packages/runtime-dom/src/insert.ts

import { onScopeDispose } from '@zeus-js/signal/internal'

import { bindEffect } from './bindings'
import { captureScopedSubtreeContext, ScopedSubtree } from './scopedSubtree'

import type { JSXValue } from './types'

export function mountDynamic(
  parent: Node,
  marker: Node,
  value: () => JSXValue,
): void {
  const subtree = new ScopedSubtree(
    parent,
    marker,
    captureScopedSubtreeContext(),
  )

  const metadata = {
    kind: 'dynamic-region',
    target: parent,
  }

  bindEffect(
    () => {
      try {
        subtree.replace(value)
      } finally {
        // replace() can mount the next branch and still report a cleanup
        // failure of the previous one.
        metadata.target = dynamicBindingTarget(subtree.current(), parent)
      }
    },
    false,
    () => {},
    metadata,
  )

  onScopeDispose(() => {
    subtree.dispose()
  }, true)
}

function dynamicBindingTarget(nodes: readonly Node[], fallback: Node): Node {
  const first = nodes[0]
  if (!first) return fallback
  if (first.nodeType === 3 && first.parentNode) return first.parentNode
  return first
}
