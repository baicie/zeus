# API Stability

Zeus separates application interfaces from compiler/runtime implementation details.
This page names the stability boundary for each published surface; the per-export
declarations are in `docs/api/snapshots/`, generated and checked by `pnpm api:check`.

## @zeus-js/zeus

The main application entry exports:

- `createSignal`, `createMemo`, `createEffect`, `createRoot`, `onCleanup`, `batch`
- `render`, `Show`, `For`, `Host`, `Slot`, `defineElement`, `prop`, `event`
- context helpers (`createContext`, `useContext`, `provide`, `inject`)
- `hydrate`, `Portal`, `Transition`, error-boundary and form helpers

JSX runtime helpers are available through the dedicated
`@zeus-js/zeus/jsx-runtime` and `@zeus-js/zeus/jsx-dev-runtime` compiler entries.
The main application entry does not re-export them.

Zeus is currently beta. A superseded beta interface is removed directly rather than retained as an alias or deprecated export.

## Web Components

`defineElement`, `Host`, `Slot`, `prop`, `event` and the component context are public
author-facing API. The generated component manifest and React/Vue wrappers are derived
from the same declarations and must describe the same public surface.

- **Host and Slot.** `Host` is only valid as the root of a `defineElement` setup result
  and represents the custom element itself. `Slot` projects children from the light DOM
  into the component: `<Slot />` is the default slot and `<Slot name="header" />` is a
  named slot. A slot may declare fallback content for when no matching light DOM child
  exists.
- **Shadow DOM.** `shadow: true` (or a `ShadowRootInit`) attaches a shadow root.
  Component styles are injected into the active shadow root, and CSS encapsulation
  follows the browser's native shadow DOM. In this mode `<Slot>` compiles to a native
  `<slot>` element and uses the browser's native projection mechanism. Disconnecting the
  element releases its reactive scope and removes its injected style nodes.
- **Light DOM.** `shadow: false` is the default. The component renders into the light
  DOM and Zeus implements projection itself rather than relying on a native `<slot>`:
  default children and `slot="name"` children are observed and placed at the matching
  `<Slot>` anchor, with fallback content when nothing matches. Light DOM projection is a
  Zeus semantic, not the browser's native shadow-DOM slot algorithm; both default and
  named slots are part of the contract.
- **Attribute/property reflection.** `String`, `Number` and `Boolean` props support
  attribute observation and type coercion. `reflect: true` writes property changes back
  to the attribute; `prop(Boolean)` implies `{ default: false, reflect: true }`.
  `Object`, `Array` and `Function` props are property-only and are not automatically
  serialized to attributes. An attribute form for such a value must be declared
  explicitly with `attr`, `serialize` and `deserialize`. Declared lifecycle hooks
  (`connectedCallback`, `disconnectedCallback`, `attributeChangedCallback`) belong to
  this boundary: disconnecting a host must release its reactive root so branches,
  lists and effects do not leak.

The detailed component metadata contract is in
[`docs/compiler-host/define-element.md`](../compiler-host/define-element.md) and
[`docs/compiler-host/host-slot.md`](../compiler-host/host-slot.md).

## @zeus-js/zeus/server

The dedicated server entry exports the six reactive primitives,
`renderToString`, and the server implementations of `Show` and `For`. It does
not export DOM APIs or compiler runtime helpers.

## @zeus-js/signal

The main entry exports the same six reactive primitives. `@zeus-js/signal/internal` is reserved for Zeus packages and has no compatibility guarantee.

## @zeus-js/runtime-dom

`@zeus-js/runtime-dom` is the DOM runtime contract used by compiled output and
re-exported by the public `@zeus-js/zeus` DOM entry. Its declared exports — the low-level
template/insert/mount helpers, `render`, `hydrate`, `defineElement`, `Host`, `Slot`,
`prop`, `event`, context, form and transition helpers — are one contract with the
compiler and SSR hydration plan. They are checked by `pnpm api:check` and by the
hydration/browser boundary tests, and may change when the compiler output changes in the
same release. They are not an independently upgradable application API: applications
should import from `@zeus-js/zeus`, and deep imports into `dist/` or internal runtime
modules have no stability guarantee.

## @zeus-js/runtime-ssr

`@zeus-js/runtime-ssr` is the server-side counterpart to `runtime-dom`. Its declared
entry is the compiler/SSR runtime contract: `renderToString`, the `ssr*` element and
attribute helpers, server `Show`/`For`, manifest-driven custom-element rendering, and
the server `Host`/`Slot` emitters. Its output must stay paired with
`@zeus-js/runtime-dom`'s hydration plan and is verified by the SSR and hydration
boundary checks rather than as an independent application API. Applications should use
`@zeus-js/zeus/server`; unexported owner, streaming and chunk helpers are internal and
may evolve with the compiler.

## Changing a public declaration

`docs/api/snapshots/` is generated from each published package's declaration entry.
A snapshot diff proves a declaration changed; it does not prove the change is correct.
Every exported API change must land with:

1. **Purpose** — what the export is for (or why it is removed) and its stability tier,
   recorded in a changeset or the pull request description.
2. **Tests** — a unit, type or runtime test that exercises the new or removed behavior;
   Web Components changes also need the corresponding attribute/property, lifecycle and
   slot/reflection coverage.
3. **Documentation** — update this page or the relevant guide when the public contract
   or its boundary changes.

Run `pnpm api:snapshot` only for an intentional API change and include the regenerated
snapshots in the same change.
