import { describe, expect, it } from 'vitest'

import {
  classifyChangeEvidence,
  diffSnapshotExports,
  exportedSymbols,
  formatApiSnapshotGuidance,
  snapshotIdentity,
} from '../check-api-snapshots'

const SNAPSHOT = `# @zeus-js/zeus (main) API Snapshot

> Do not edit manually.

\`\`\`ts
export declare function template<T extends Node = Node>(html: string): T
export interface HostProps {
  shadow?: boolean
}
export type JSXValue = string | Node
export {
  Accessor,
  Setter,
  type SlotProps,
  createSignal as signal,
} from '@zeus-js/runtime-dom'
declare function internalHelper(): void
\`\`\`
`

describe('exportedSymbols', () => {
  it('collects declared and re-exported names, not internals', () => {
    expect(exportedSymbols(SNAPSHOT)).toEqual([
      'Accessor',
      'HostProps',
      'JSXValue',
      'Setter',
      'SlotProps',
      'signal',
      'template',
    ])
  })

  it('ignores duplicate declarations', () => {
    const snapshot = 'export declare function a(): void\nexport { a, a }\n'
    expect(exportedSymbols(snapshot)).toEqual(['a'])
  })
})

describe('snapshotIdentity', () => {
  it('reads the package and subpath from the snapshot heading', () => {
    expect(snapshotIdentity('ignored.md', SNAPSHOT)).toEqual({
      packageName: '@zeus-js/zeus',
      subpath: 'main',
    })
  })

  it('falls back to the filename when there is no heading', () => {
    expect(
      snapshotIdentity('docs/api/snapshots/runtime-dom.jsx.api.md', ''),
    ).toEqual({ packageName: '@zeus-js/runtime-dom', subpath: 'jsx' })
  })
})

describe('diffSnapshotExports', () => {
  it('reports added and removed exports in sorted order', () => {
    const before =
      'export declare function oldApi(): void\nexport interface Kept {}\n'
    const after =
      'export declare function newApi(): string\nexport declare function anotherApi(): void\nexport interface Kept {}\n'
    expect(
      diffSnapshotExports(
        'docs/api/snapshots/zeus.main.api.md',
        `# @zeus-js/zeus (main) API Snapshot\n\n${before}`,
        `# @zeus-js/zeus (main) API Snapshot\n\n${after}`,
      ),
    ).toEqual({
      path: 'docs/api/snapshots/zeus.main.api.md',
      packageName: '@zeus-js/zeus',
      subpath: 'main',
      added: ['anotherApi', 'newApi'],
      removed: ['oldApi'],
    })
  })

  it('reports no symbol delta for a formatting-only change', () => {
    const delta = diffSnapshotExports(
      'docs/api/snapshots/zeus.main.api.md',
      '# @zeus-js/zeus (main) API Snapshot\nexport interface Kept {\n  a: string\n}\n',
      '# @zeus-js/zeus (main) API Snapshot\nexport interface Kept {\n  a: number\n}\n',
    )
    expect(delta.added).toEqual([])
    expect(delta.removed).toEqual([])
  })
})

describe('classifyChangeEvidence', () => {
  it('detects changesets, tests and docs while excluding snapshots', () => {
    expect(
      classifyChangeEvidence([
        'docs/api/snapshots/zeus.main.api.md',
        '.changeset/kind-lions-smile.md',
        'packages/core/zeus/src/index.ts',
        'scripts/api/__tests__/check-api-snapshots.spec.ts',
        'docs/api/stability.md',
      ]),
    ).toEqual({ purpose: true, tests: true, docs: true })
  })

  it('does not count snapshots or source-only edits as evidence', () => {
    expect(
      classifyChangeEvidence([
        'docs/api/snapshots/zeus.main.api.md',
        'packages/core/zeus/src/index.ts',
      ]),
    ).toEqual({ purpose: false, tests: false, docs: false })
  })

  it('normalizes Windows separators without replaceAll', () => {
    expect(
      classifyChangeEvidence([
        'docs\\api\\snapshots\\zeus.main.api.md',
        '.changeset\\kind-lions-smile.md',
        'scripts\\api\\__tests__\\x.spec.ts',
        'docs\\api\\stability.md',
      ]),
    ).toEqual({ purpose: true, tests: true, docs: true })
  })
})

describe('formatApiSnapshotGuidance', () => {
  it('names the changed exports and the required purpose/tests/docs', () => {
    const guidance = formatApiSnapshotGuidance(
      [
        {
          path: 'docs/api/snapshots/zeus.main.api.md',
          packageName: '@zeus-js/zeus',
          subpath: 'main',
          added: ['HostProps'],
          removed: ['LegacyProps'],
        },
      ],
      { purpose: true, tests: false, docs: true },
    )

    expect(guidance).toContain(
      '@zeus-js/zeus (main): added HostProps; removed LegacyProps',
    )
    expect(guidance).toContain('purpose (changeset): found')
    expect(guidance).toContain('tests: missing')
    expect(guidance).toContain('documentation: found')
    expect(guidance).toContain('Purpose — a changeset')
    expect(guidance).toContain('Tests — a unit, type or runtime test')
    expect(guidance).toContain('Documentation — update docs/api/stability.md')
  })

  it('explains a change with no export symbol delta', () => {
    const guidance = formatApiSnapshotGuidance([
      {
        path: 'docs/api/snapshots/zeus.main.api.md',
        packageName: '@zeus-js/zeus',
        subpath: 'main',
        added: [],
        removed: [],
      },
    ])
    expect(guidance).toContain(
      'no exported symbol added or removed (declaration/format change only)',
    )
  })
})
