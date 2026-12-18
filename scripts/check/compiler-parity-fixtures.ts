import {
  findOccurrences,
  type SourceMapProbe,
} from './compiler-parity-sourcemap'

export type FixtureTarget = 'dom' | 'ssr'

export type FixtureCategory =
  | 'baseline'
  | 'chinese'
  | 'nested-conditional'
  | 'named-slots'
  | 'ssr-hydration'

export const REQUIRED_FIXTURE_CATEGORIES: readonly FixtureCategory[] = [
  'chinese',
  'nested-conditional',
  'named-slots',
  'ssr-hydration',
]

export interface Fixture {
  readonly name: string
  readonly purpose: string
  readonly categories: readonly FixtureCategory[]
  readonly target: FixtureTarget
  readonly source: string
  readonly expectCleanDiagnostics: boolean
  readonly requiredCodeSnippets?: readonly string[]
  readonly requiredHydrationKinds?: readonly string[]
  readonly mapProbes?: readonly SourceMapProbe[]
}

const NAMED_SLOTS_SOURCE = `import { defineElement, Host, Slot, createSignal } from '@zeus-js/zeus'
export const Card = defineElement('z-parity-card', { shadow: true, props: { heading: String } }, props => {
  const [open] = createSignal(true)
  return (
    <Host role="group">
      <header><Slot name="title">默认标题</Slot></header>
      <Slot name="body" />
      <footer><Slot /></footer>
    </Host>
  )
})
`

export const FIXTURES: readonly Fixture[] = [
  {
    name: 'nested-hydration',
    purpose: 'the tree the nested-binding investigation used',
    categories: ['baseline'],
    target: 'dom',
    expectCleanDiagnostics: true,
    source: `import { Show, createSignal } from '@zeus-js/zeus'
const signals = (() => {
  const [label, setLabel] = createSignal('child label')
  const [open, setOpen] = createSignal(true)
  return { label, setLabel, open, setOpen }
})()
function Grandchild(props) {
  return <em id="grandchild">{props.text}</em>
}
function Child(props) {
  return (
    <div id="child">
      <span id="child-label">{props.label()}</span>
      <Show when={props.open()}><Grandchild text="deep" /></Show>
    </div>
  )
}
export function App() {
  return (
    <section id="root">
      <h1 id="title">parent</h1>
      <Child label={signals.label} open={signals.open} />
      <aside id="sibling-a">a</aside>
    </section>
  )
}`,
  },
  {
    name: 'show-with-component',
    purpose: 'a component in a Show branch',
    categories: ['baseline'],
    target: 'dom',
    expectCleanDiagnostics: true,
    source: `import { Show, createSignal } from '@zeus-js/zeus'
function Leaf(props) { return <em id="leaf">{props.text}</em> }
export function App() {
  const [open] = createSignal(true)
  return <div id="r"><Show when={open()}><Leaf text="a" /></Show></div>
}`,
  },
  {
    name: 'adjacent-text',
    purpose: 'two dynamic texts around a Show',
    categories: ['baseline'],
    target: 'dom',
    expectCleanDiagnostics: true,
    source: `import { Show, createSignal } from '@zeus-js/zeus'
export function App() {
  const [a] = createSignal(0)
  const [b] = createSignal(1)
  const [open] = createSignal(true)
  return <div id="r"><span>{a()}</span><Show when={open()}><b>x</b></Show><span>{b()}</span></div>
}`,
  },
  {
    name: 'for-with-index',
    purpose: 'a keyed list with an index accessor',
    categories: ['baseline'],
    target: 'dom',
    expectCleanDiagnostics: true,
    source: `import { For, createSignal } from '@zeus-js/zeus'
export function App() {
  const [items] = createSignal([1, 2, 3])
  return <For each={items()}>{(item, index) => <li>{index()}: {item}</li>}</For>
}`,
  },
  {
    name: 'nested-hydration-ssr',
    purpose: 'the same tree compiled for the server',
    categories: ['baseline'],
    target: 'ssr',
    expectCleanDiagnostics: true,
    source: `import { Show, createSignal } from '@zeus-js/zeus'
const signals = (() => {
  const [label, setLabel] = createSignal('child label')
  const [open, setOpen] = createSignal(true)
  return { label, setLabel, open, setOpen }
})()
function Grandchild(props) {
  return <em id="grandchild">{props.text}</em>
}
function Child(props) {
  return (
    <div id="child">
      <span id="child-label">{props.label()}</span>
      <Show when={props.open()}><Grandchild text="deep" /></Show>
    </div>
  )
}
export function App() {
  return (
    <section id="root">
      <h1 id="title">parent</h1>
      <Child label={signals.label} open={signals.open} />
    </section>
  )
}`,
  },
  {
    name: 'chinese-source-map',
    purpose:
      'Chinese text, an emoji surrogate pair, and dynamic expressions locate back to exact UTF-16 positions',
    categories: ['chinese'],
    target: 'dom',
    expectCleanDiagnostics: true,
    requiredCodeSnippets: ['中文标题', '你好，世界：', '🌟 中文提示'],
    mapProbes: [
      {
        generated: "props.value + '附加中文'",
        original: "props.value + '附加中文'",
      },
      { generated: 'note()', original: 'note()' },
    ],
    source: `import { createSignal } from '@zeus-js/zeus'
export function App(props: { value: string; emoji?: string }) {
  const [note] = createSignal('🌟 中文提示')
  return (
    <article title="中文标题">
      <p>你好，世界：{props.value} 与 {note()}</p>
      <p>前缀🥳{props.value + '附加中文'}</p>
    </article>
  )
}
`,
  },
  {
    name: 'nested-conditional',
    purpose:
      'nested Show branches and a nested conditional expression keep exact source map locations',
    categories: ['nested-conditional'],
    target: 'dom',
    expectCleanDiagnostics: true,
    requiredCodeSnippets: [
      '外层关闭',
      '内层关闭',
      "outer() && inner() ? '同时开启' : props.label",
    ],
    mapProbes: [
      {
        generated: "outer() && inner() ? '同时开启' : props.label",
        original: "outer() && inner() ? '同时开启' : props.label",
      },
    ],
    source: `import { Show, createSignal } from '@zeus-js/zeus'
export function App(props: { label: string }) {
  const [outer] = createSignal(true)
  const [inner] = createSignal(false)
  return (
    <section>
      <Show when={outer()} fallback={<p>外层关闭</p>}>
        <Show when={inner()} fallback={<p>内层关闭</p>}>
          <p>{outer() && inner() ? '同时开启' : props.label}</p>
        </Show>
      </Show>
    </section>
  )
}
`,
  },
  {
    name: 'named-slots',
    purpose:
      'defineElement with Host and named/default Slot children keeps slot names and source locations',
    categories: ['named-slots'],
    target: 'dom',
    expectCleanDiagnostics: true,
    requiredCodeSnippets: [
      '$zeusCreateSlot("title"',
      '$zeusCreateSlot("body")',
      '$zeusCreateSlot(undefined)',
    ],
    requiredHydrationKinds: ['root', 'component', 'element'],
    mapProbes: [
      { generated: '"title"', original: 'name="title"' },
      { generated: '"body"', original: 'name="body"' },
    ],
    source: NAMED_SLOTS_SOURCE,
  },
  {
    name: 'named-slots-ssr',
    purpose:
      'the named/default slot tree compiled for SSR with hydration markers and source locations',
    categories: ['named-slots', 'ssr-hydration'],
    target: 'ssr',
    expectCleanDiagnostics: true,
    requiredCodeSnippets: [
      '$zeusSsrSlot({name: "title"',
      '$zeusSsrSlot({name: "body"',
      '$zeusSsrSlot({})',
    ],
    requiredHydrationKinds: ['root', 'component', 'element'],
    mapProbes: [
      { generated: '"title"', original: 'name="title"' },
      { generated: '"body"', original: 'name="body"' },
    ],
    source: NAMED_SLOTS_SOURCE,
  },
  {
    name: 'ssr-hydration-takeover',
    purpose:
      'SSR output with Show, For, hydration markers and a non-empty hydration plan, plus generated-column mapping after Chinese text',
    categories: ['ssr-hydration'],
    target: 'ssr',
    expectCleanDiagnostics: true,
    requiredCodeSnippets: [
      '$zeusHydrationMarker("c1.root")',
      '$zeusSsrShow(',
      '$zeusSsrFor(',
      '$zeusSsrStatic("服务端渲染")',
    ],
    requiredHydrationKinds: ['root', 'element', 'show', 'for', 'text'],
    mapProbes: [
      { generated: 'data.open()', original: 'data.open()' },
      { generated: 'item.label', original: 'item.label' },
    ],
    source: `import { Show, For, createSignal } from '@zeus-js/zeus'
const data = (() => {
  const [open, setOpen] = createSignal(true)
  const [items, setItems] = createSignal([{ id: 1, label: '甲' }, { id: 2, label: '乙' }])
  return { open, setOpen, items, setItems }
})()
export function App() {
  return (
    <main id="app" data-ready="true">
      <h1>服务端渲染</h1>
      <Show when={data.open()} fallback={<p>已关闭</p>}>
        <ul>
          <For each={data.items()}>{item => <li data-id={item.id}>{item.label}</li>}</For>
        </ul>
      </Show>
    </main>
  )
}
`,
  },
]

export function auditFixtureCatalog(fixtures: readonly Fixture[]): string[] {
  const issues: string[] = []
  const seenNames = new Set<string>()

  for (const fixture of fixtures) {
    if (seenNames.has(fixture.name)) {
      issues.push(`duplicate fixture name "${fixture.name}"`)
    }
    seenNames.add(fixture.name)
    for (const probe of fixture.mapProbes ?? []) {
      const occurrences = findOccurrences(fixture.source, probe.original)
      if (occurrences.length !== 1) {
        issues.push(
          `fixture "${fixture.name}" probe ${JSON.stringify(probe.original)} occurs ${occurrences.length} time(s) in source, expected exactly 1`,
        )
      }
    }
  }

  for (const category of REQUIRED_FIXTURE_CATEGORIES) {
    if (!fixtures.some(fixture => fixture.categories.includes(category))) {
      issues.push(`missing fixture category "${category}"`)
    }
  }

  for (const category of ['chinese', 'nested-conditional'] as const) {
    const covered = fixtures.some(
      fixture =>
        fixture.categories.includes(category) &&
        (fixture.mapProbes?.length ?? 0) > 0,
    )
    if (!covered) {
      issues.push(
        `fixture category "${category}" has no source map lookup probe`,
      )
    }
  }

  return issues
}
