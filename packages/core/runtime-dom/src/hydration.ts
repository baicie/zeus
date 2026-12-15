import { onScopeDispose, scope } from '@zeus-js/signal/internal'

import { bindAttr, bindProp, bindText } from './bindings'
import { createOwner, disposeOwner, runWithOwner } from './context'
import { emitDevtoolsEvent, getDevtoolsObjectId } from './devtools'

const MARKER_PREFIX = 'zeus:hydrate:'
// Compiled SSR output closes every dynamic text value with this marker so the
// HTML parser keeps it apart from adjacent static text. It is not a node id.
const TEXT_END_ID = '/'

export interface HydrationContext {
  node(id: string, expectedTag?: string, occurrence?: number): Node
  nodes(id: string, expectedTag?: string): Node[]
  text(id: string, value: () => unknown, occurrence?: number): void
  attr(
    id: string,
    name: string,
    value: () => unknown,
    occurrence?: number,
  ): void
  prop(
    id: string,
    name: string,
    value: () => unknown,
    occurrence?: number,
  ): void
  event(
    id: string,
    name: string,
    handler: EventListener,
    occurrence?: number,
  ): void
}

export interface HydrationPlanBinding {
  readonly id: number
  readonly kind: 'text' | 'attr' | 'prop' | 'event' | 'spread'
  readonly name?: string
  readonly once: boolean
}

export interface HydrationPlanNode {
  readonly id: string
  readonly nodeId: number
  readonly kind:
    | 'root'
    | 'element'
    | 'text'
    | 'component'
    | 'show'
    | 'for'
    | 'transition'
    | 'region'
  readonly optional: boolean
  readonly tagName?: string
  readonly bindings: readonly HydrationPlanBinding[]
}

export interface HydrationPlanComponent {
  readonly id: number
  readonly templateId: string
  readonly nodes: readonly HydrationPlanNode[]
}

export interface HydrationPlan {
  readonly version: number
  readonly components: readonly HydrationPlanComponent[]
}

export type HydrationBindingHandler = (
  context: HydrationContext,
  binding: HydrationPlanBinding,
  node: HydrationPlanNode,
  occurrence: number,
) => void

/**
 * Reuses server-created nodes and attaches fine-grained bindings. This API is
 * intentionally explicit: compiler-generated plans can map each marker to a
 * precise node without guessing a component tree from arbitrary HTML.
 */
export function hydrate(
  container: Element | DocumentFragment,
  setup: (context: HydrationContext) => void,
): () => void {
  return runHydration(container, context => setup(context), false)
}

function runHydration(
  container: Element | DocumentFragment,
  setup: (
    context: HydrationContext,
    markers: ReadonlyMap<string, Comment[]>,
  ) => void,
  allowDuplicateMarkers: boolean,
): () => void {
  const markers = indexMarkers(container)
  const context = createHydrationContext(markers, allowDuplicateMarkers)
  const hydrationScope = scope()

  try {
    hydrationScope.run(() => {
      const owner = createOwner()
      onScopeDispose(() => {
        try {
          if (typeof window !== 'undefined' && window.__ZEUS_DEVTOOLS_HOOK__) {
            emitDevtoolsEvent(
              {
                type: 'owner:dispose',
                ownerId: getDevtoolsObjectId(owner),
                target: container,
              },
              { swallowErrors: true },
            )
          }
        } finally {
          disposeOwner(owner)
        }
      }, true)
      runWithOwner(owner, () => setup(context, markers))
    })
  } catch (error) {
    try {
      hydrationScope.stop()
    } catch {
      /* Preserve the initial hydration setup failure. */
    }
    throw error
  }

  let disposed = false
  return () => {
    if (disposed) return
    disposed = true
    hydrationScope.stop()
  }
}

/**
 * Reconnects every compiler-planned binding to an existing DOM tree. Missing
 * handlers fail during setup and dispose the partial hydration scope.
 */
export function hydratePlan(
  container: Element | DocumentFragment,
  plan: HydrationPlan,
  handlers: Readonly<Record<number, HydrationBindingHandler>>,
): () => void {
  if (plan.version !== 1) {
    throw new TypeError(`Unsupported hydration plan version: ${plan.version}`)
  }

  return runHydration(
    container,
    (context, markers) => {
      const missing: number[] = []
      // A v1 plan lists module definitions, including components never called
      // by the server. Require a real root before skipping absent definitions.
      const hasRoot = plan.components.some(component =>
        component.nodes.some(
          node => node.kind === 'root' && markers.has(node.id),
        ),
      )
      for (const component of plan.components) {
        if (
          hasRoot &&
          component.nodes.some(node => node.kind === 'root') &&
          !component.nodes.some(node => markers.has(node.id))
        ) {
          continue
        }

        for (const node of component.nodes) {
          const count = nodeOccurrences(markers, node)
          for (let occurrence = 0; occurrence < count; occurrence++) {
            for (const binding of node.bindings) {
              const handler = handlers[binding.id]
              if (!handler) {
                missing.push(binding.id)
                continue
              }
              handler(context, binding, node, occurrence)
            }
          }
        }
      }
      if (missing.length > 0) {
        throw new Error(
          `ZEUS_HYDRATION_HANDLER_MISSING: ${missing
            .sort((left, right) => left - right)
            .join(',')}`,
        )
      }
    },
    true,
  )
}

function nodeOccurrences(
  markers: ReadonlyMap<string, Comment[]>,
  node: HydrationPlanNode,
): number {
  const entries = markers.get(node.id)
  if (!entries) {
    if (node.optional) return 0
    throw new Error(`ZEUS_HYDRATION_MARKER_MISSING: ${node.id}`)
  }
  // Root, component and control-flow markers are anchors. An empty
  // region has no following target, even when followed by another region.
  if (node.kind === 'element' || node.kind === 'text') {
    for (const marker of entries) {
      const target = resolveTarget(
        marker,
        node.id,
        node.kind === 'element' ? node.tagName : undefined,
        true,
      )
      if (node.kind === 'text' && target.nodeType !== 3) {
        throw new TypeError(`ZEUS_HYDRATION_TEXT_TARGET: ${node.id}`)
      }
      if (node.kind === 'element' && target.nodeType !== 1) {
        throw new TypeError(`ZEUS_HYDRATION_ELEMENT_TARGET: ${node.id}`)
      }
    }
  }
  return entries.length
}

function resolveTarget(
  marker: Comment,
  id: string,
  expectedTag?: string,
  withinMarker = false,
): Node {
  let target = marker.nextSibling
  // Manual lookups may start at a root anchor. A concrete plan target
  // must belong to this marker, never the next binding or list row.
  while (target && target.nodeType === 8) {
    if (withinMarker && isMarker(target)) {
      throw new Error(`ZEUS_HYDRATION_TARGET_MISSING: ${id}`)
    }
    target = target.nextSibling
  }
  if (!target) throw new Error(`ZEUS_HYDRATION_TARGET_MISSING: ${id}`)
  // HTML localName is lowercase. SVG preserves case (e.g. linearGradient).
  if (
    expectedTag !== undefined &&
    (target.nodeType !== 1 || (target as Element).localName !== expectedTag)
  ) {
    throw new Error(
      `ZEUS_HYDRATION_TAG_MISMATCH: ${id}; expected <${expectedTag}>`,
    )
  }
  return target
}

function createHydrationContext(
  markers: ReadonlyMap<string, Comment[]>,
  allowDuplicateMarkers: boolean,
): HydrationContext {
  if (!allowDuplicateMarkers) {
    const duplicate = Array.from(markers).find(
      ([, entries]) => entries.length > 1,
    )
    if (duplicate) {
      throw new Error(`ZEUS_HYDRATION_DUPLICATE_MARKER: ${duplicate[0]}`)
    }
  }

  const lookup = (id: string): Comment[] => {
    const entries = markers.get(id)
    if (!entries) throw new Error(`ZEUS_HYDRATION_MARKER_MISSING: ${id}`)
    return entries
  }

  const nodes = (id: string, expectedTag?: string): Node[] =>
    lookup(id).map(marker => resolveTarget(marker, id, expectedTag))

  const node = (id: string, expectedTag?: string, occurrence = 0): Node => {
    const marker = lookup(id)[occurrence]
    if (!marker) {
      throw new Error(
        `ZEUS_HYDRATION_OCCURRENCE_MISSING: ${id}; occurrence ${occurrence}`,
      )
    }
    return resolveTarget(marker, id, expectedTag)
  }

  return {
    node,
    nodes,
    text(id, value, occurrence) {
      const target = node(id, undefined, occurrence)
      if (target.nodeType !== 3) {
        throw new TypeError(`ZEUS_HYDRATION_TEXT_TARGET: ${id}`)
      }
      bindText(target as Text, value as () => never)
    },
    attr(id, name, value, occurrence) {
      const target = node(id, undefined, occurrence)
      if (target.nodeType !== 1) {
        throw new TypeError(`ZEUS_HYDRATION_ELEMENT_TARGET: ${id}`)
      }
      bindAttr(target as Element, name, value as () => never)
    },
    prop(id, name, value, occurrence) {
      const target = node(id, undefined, occurrence)
      if (target.nodeType !== 1) {
        throw new TypeError(`ZEUS_HYDRATION_ELEMENT_TARGET: ${id}`)
      }
      const typedTarget = target as Element & Record<string, unknown>
      bindProp(
        typedTarget,
        name as keyof typeof typedTarget,
        value as () => never,
      )
    },
    event(id, name, handler, occurrence) {
      const target = node(id, undefined, occurrence)
      if (target.nodeType !== 1) {
        throw new TypeError(`ZEUS_HYDRATION_ELEMENT_TARGET: ${id}`)
      }
      const element = target as Element
      element.addEventListener(name, handler)
      onScopeDispose(() => element.removeEventListener(name, handler), true)
    },
  }
}

function indexMarkers(
  container: Element | DocumentFragment,
): Map<string, Comment[]> {
  const markers = new Map<string, Comment[]>()
  const emptyTextEnds: Comment[] = []
  const walker = container.ownerDocument!.createTreeWalker(container, 0x80)
  let current = walker.nextNode()
  while (current) {
    const data = (current as Comment).data
    if (data.startsWith(MARKER_PREFIX)) {
      const id = data.slice(MARKER_PREFIX.length)
      if (id === TEXT_END_ID) {
        if (isMarker(current.previousSibling)) {
          emptyTextEnds.push(current as Comment)
        }
      } else {
        const entries = markers.get(id) ?? []
        entries.push(current as Comment)
        markers.set(id, entries)
      }
    }
    current = walker.nextNode()
  }
  // The server rendered an empty string, which leaves no text node to adopt.
  for (const end of emptyTextEnds) {
    end.before(end.ownerDocument.createTextNode(''))
  }
  return markers
}

function isMarker(node: Node | null): boolean {
  return (
    node !== null &&
    node.nodeType === 8 &&
    (node as Comment).data.startsWith(MARKER_PREFIX)
  )
}
