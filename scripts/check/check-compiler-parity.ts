/**
 * Native and WebAssembly compilers must agree (R24 TASK 31).
 *
 * Both hosts run the same Rust compiler, so any difference in what they emit is
 * a defect in one of the two bindings — not a design choice. The failure this
 * check was written for is the nested-hydration fixture: the compiled code and
 * the hydration plan both have to be identical, or a browser running the WASM
 * build would hydrate a tree the native build never produced.
 *
 * ## What "identical" means here
 *
 * The generated **code** is compared byte for byte. The **hydration plan** and
 * **diagnostics** are compared as JSON values with keys sorted, because key
 * order is not part of a JSON value: measured on this fixture, the two hosts
 * produce plans whose keys come out in different orders and whose contents are
 * the same. Comparing serialised strings would report a difference that a
 * consumer cannot observe and that nobody should fix by reordering a struct.
 *
 * The SourceMap is compared the same way, and that decision is recorded rather
 * than left implicit — R22 found the same key-order difference there and it was
 * briefly mistaken for a semantic one.
 *
 * ## The fixture set
 *
 * Each entry is a shape this project has had a defect in or a question about:
 * the nested-hydration tree, a Show with a component branch, adjacent dynamic
 * text, and a For. Newer entries cover Chinese text and UTF-16 columns,
 * nested conditionals, named slots, and SSR hydration takeover. A parity
 * check over one trivial component would pass while the interesting paths
 * diverged.
 *
 * ## Source Map locations
 *
 * Comparing the two hosts' `map` JSON only proves they agree with each other.
 * Fixtures with `mapProbes` additionally decode the emitted Source Map v3 and
 * look up every generated occurrence's line/column (UTF-16 code units) to
 * assert that it resolves to the expected original source line/column.
 *
 * ```text
 * pnpm check:compiler-parity
 * ```
 */
import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import { createRequire } from 'node:module'
import path from 'node:path'

import {
  FIXTURES,
  auditFixtureCatalog,
  type Fixture,
} from './compiler-parity-fixtures'
import { verifySourceMapProbes } from './compiler-parity-sourcemap'

const root = path.resolve(import.meta.dirname, '../..')
const output = path.join(root, 'temp/compiler-parity')
const require = createRequire(import.meta.url)

interface TransformResult {
  code: string
  diagnostics: unknown
  hydrationPlan: unknown
  map?: unknown
}
interface Compiler {
  transformModule: (
    options: Record<string, unknown>,
  ) => TransformResult | Promise<TransformResult>
}

const native = require(
  path.join(root, 'packages/compiler/compiler-native'),
) as Compiler

async function loadWasm(): Promise<Compiler> {
  const mod = (await import(
    path.join(root, 'packages/compiler/compiler-wasm/index.js')
  )) as { loadCompiler: (bytes: Uint8Array) => Promise<Compiler> }
  return mod.loadCompiler(
    fs.readFileSync(
      path.join(root, 'packages/compiler/compiler-wasm/zeus-compiler.wasm'),
    ),
  )
}

/**
 * A JSON value with object keys sorted, recursively.
 *
 * Keys are not ordered in JSON, so two hosts that marshal the same struct in a
 * different field order produce the same value. Comparing the serialised form
 * would call that a difference.
 */
function canonical(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(canonical)
  if (value && typeof value === 'object') {
    return Object.fromEntries(
      Object.entries(value as Record<string, unknown>)
        .sort(([a], [b]) => (a < b ? -1 : a > b ? 1 : 0))
        .map(([key, entry]) => [key, canonical(entry)]),
    )
  }
  return value
}

function hydrationPlanKinds(plan: unknown): Set<string> | null {
  if (!plan || typeof plan !== 'object') return null
  const components = (plan as { components?: unknown }).components
  if (!Array.isArray(components) || components.length === 0) return null
  const kinds = new Set<string>()
  for (const component of components) {
    if (!component || typeof component !== 'object') continue
    const nodes = (component as { nodes?: unknown }).nodes
    if (!Array.isArray(nodes)) continue
    for (const node of nodes) {
      if (!node || typeof node !== 'object') continue
      const kind = (node as { kind?: unknown }).kind
      if (typeof kind === 'string') kinds.add(kind)
    }
  }
  return kinds
}

function fixtureContractIssues(
  result: TransformResult,
  fixture: Fixture,
): string[] {
  const issues: string[] = []
  if (
    fixture.expectCleanDiagnostics &&
    !(Array.isArray(result.diagnostics) && result.diagnostics.length === 0)
  ) {
    issues.push(
      `diagnostics were expected to be empty, got ${JSON.stringify(result.diagnostics)}`,
    )
  }
  for (const snippet of fixture.requiredCodeSnippets ?? []) {
    if (!result.code.includes(snippet)) {
      issues.push(`emitted code is missing ${JSON.stringify(snippet)}`)
    }
  }
  const requiredKinds = fixture.requiredHydrationKinds ?? []
  if (requiredKinds.length > 0) {
    const kinds = hydrationPlanKinds(result.hydrationPlan)
    if (!kinds || kinds.size === 0) {
      issues.push(
        `hydrationPlan is missing or has no nodes: ${JSON.stringify(result.hydrationPlan)}`,
      )
    } else {
      const missing = requiredKinds.filter(kind => !kinds.has(kind))
      if (missing.length > 0) {
        issues.push(
          `hydrationPlan is missing kind(s) ${missing.join(', ')}; got ${[...kinds].sort().join(', ')}`,
        )
      }
    }
  }
  return issues
}

const wasm = await loadWasm()
fs.mkdirSync(output, { recursive: true })

interface Row {
  readonly fixture: string
  readonly check: string
  readonly status: 'passed' | 'failed'
  readonly detail?: string
  readonly evidence?: string
}
const rows: Row[] = []

const record = (
  fixture: string,
  check: string,
  equal: boolean,
  detail?: string,
  evidence?: string,
): void => {
  rows.push({
    fixture,
    check,
    status: equal ? 'passed' : 'failed',
    detail,
    evidence,
  })
}

const catalogIssues = auditFixtureCatalog(FIXTURES)
record(
  '<catalog>',
  'fixtureCatalog',
  catalogIssues.length === 0,
  catalogIssues.length === 0 ? undefined : catalogIssues.join('; '),
)

for (const fixture of FIXTURES) {
  const options = {
    source: fixture.source,
    filename: `${fixture.name}.tsx`,
    target: fixture.target,
    runtimeModule:
      fixture.target === 'ssr'
        ? '@zeus-js/runtime-ssr'
        : '@zeus-js/runtime-dom',
    delegateEvents: false,
    sourceMap: true,
    hmr: false,
    autoHydrate: true,
  }
  const fromNative = (await native.transformModule(options)) as TransformResult
  const fromWasm = (await wasm.transformModule(options)) as TransformResult

  record(
    fixture.name,
    'code',
    fromNative.code === fromWasm.code,
    fromNative.code === fromWasm.code
      ? undefined
      : 'the two hosts emitted different JavaScript',
  )
  // The detail is only carried on failure, so a passing run prints just the
  // checks. Passing the explanation unconditionally made every green row print
  // "the plans differ", which reads as a contradiction.
  const planEqual =
    JSON.stringify(canonical(fromNative.hydrationPlan)) ===
    JSON.stringify(canonical(fromWasm.hydrationPlan))
  record(
    fixture.name,
    'hydrationPlan',
    planEqual,
    planEqual
      ? undefined
      : 'the hydration plans differ as JSON values, not just in key order',
  )
  const diagnosticsEqual =
    JSON.stringify(canonical(fromNative.diagnostics)) ===
    JSON.stringify(canonical(fromWasm.diagnostics))
  record(
    fixture.name,
    'diagnostics',
    diagnosticsEqual,
    diagnosticsEqual ? undefined : 'the diagnostics differ as JSON values',
  )
  const nativeHasMap = fromNative.map != null
  const wasmHasMap = fromWasm.map != null
  const mapEqual =
    nativeHasMap &&
    wasmHasMap &&
    JSON.stringify(canonical(fromNative.map)) ===
      JSON.stringify(canonical(fromWasm.map))
  record(
    fixture.name,
    'sourceMap',
    mapEqual,
    mapEqual
      ? undefined
      : !nativeHasMap || !wasmHasMap
        ? `source map missing (native: ${nativeHasMap}, wasm: ${wasmHasMap})`
        : 'the source maps differ as JSON values, not just in key order',
  )

  const contractIssues = [
    ...fixtureContractIssues(fromNative, fixture).map(
      issue => `native: ${issue}`,
    ),
    ...fixtureContractIssues(fromWasm, fixture).map(issue => `wasm: ${issue}`),
  ]
  record(
    fixture.name,
    'fixtureContract',
    contractIssues.length === 0,
    contractIssues.length === 0 ? undefined : contractIssues.join('; '),
  )

  const probes = fixture.mapProbes ?? []
  if (probes.length > 0) {
    const probeFailures: string[] = []
    const probeEvidence: string[] = []
    for (const [host, result] of [
      ['native', fromNative],
      ['wasm', fromWasm],
    ] as const) {
      try {
        const verification = verifySourceMapProbes(
          result.map,
          result.code,
          fixture.source,
          probes,
        )
        if (verification.ok) {
          probeEvidence.push(`${host}: ${verification.detail}`)
        } else {
          probeFailures.push(`${host}: ${verification.detail}`)
        }
      } catch (error) {
        probeFailures.push(
          `${host}: ${error instanceof Error ? error.message : String(error)}`,
        )
      }
    }
    record(
      fixture.name,
      'sourceMapLookup',
      probeFailures.length === 0,
      probeFailures.length === 0 ? undefined : probeFailures.join('; '),
      probeFailures.length === 0 ? probeEvidence.join(' | ') : undefined,
    )
  }
}

for (const row of rows) {
  console.log(
    `  ${row.status === 'passed' ? 'ok  ' : 'FAIL'} ${row.fixture}: ${row.check}`,
  )
  if (row.detail) console.log(`       ${row.detail}`)
  if (row.evidence) console.log(`       ${row.evidence}`)
}

const failures = rows.filter(row => row.status !== 'passed')
const sha = execFileSync('git', ['rev-parse', 'HEAD'], {
  cwd: root,
  encoding: 'utf8',
}).trim()
fs.writeFileSync(
  path.join(output, 'report.json'),
  `${JSON.stringify(
    {
      measuredAt: new Date().toISOString(),
      sourceCommit: sha,
      node: process.version,
      note:
        'Plans, diagnostics and maps are compared as sorted JSON values: key ' +
        'order is not part of a JSON value, and the two hosts marshal the same ' +
        'struct in different field orders. Fixtures with mapProbes additionally ' +
        'decode mappings and look up generated line/column (UTF-16 code units) ' +
        'against the expected source line/column.',
      fixtures: FIXTURES.map(entry => ({
        name: entry.name,
        purpose: entry.purpose,
        target: entry.target,
        categories: [...entry.categories],
        mapProbes:
          entry.mapProbes?.map(probe => ({
            generated: probe.generated,
            original: probe.original,
          })) ?? [],
      })),
      rows,
      passed: failures.length === 0,
    },
    null,
    2,
  )}\n`,
)

console.log(
  `\nCompiler parity: ${rows.length - failures.length}/${rows.length} check(s) passed across ${FIXTURES.length} fixture(s)`,
)
assert.equal(
  failures.length,
  0,
  `the two hosts disagree on ${failures.map(row => `${row.fixture}/${row.check}`).join(', ')}`,
)
