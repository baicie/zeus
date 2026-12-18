import { describe, expect, it } from 'vitest'

import {
  FIXTURES,
  REQUIRED_FIXTURE_CATEGORIES,
  auditFixtureCatalog,
  type Fixture,
} from '../compiler-parity-fixtures'
import {
  decodeMappings,
  decodeSourceMap,
  findOccurrences,
  lookupOriginalPosition,
  positionAt,
  verifySourceMapProbes,
} from '../compiler-parity-sourcemap'

const BASE64 =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function encodeVlq(value: number): string {
  let vlq = value < 0 ? (-value << 1) | 1 : value << 1
  let encoded = ''
  do {
    let digit = vlq & 31
    vlq >>>= 5
    if (vlq > 0) digit |= 32
    encoded += BASE64[digit]
  } while (vlq > 0)
  return encoded
}

interface MappingEntry {
  readonly generatedLine: number
  readonly generatedColumn: number
  readonly originalLine: number
  readonly originalColumn: number
}

function makeSourceMap(entries: readonly MappingEntry[]): {
  version: 3
  mappings: string
} {
  const sorted = [...entries].sort(
    (a, b) =>
      a.generatedLine - b.generatedLine ||
      a.generatedColumn - b.generatedColumn,
  )
  const maxLine = sorted.reduce(
    (max, entry) => Math.max(max, entry.generatedLine),
    0,
  )
  const lines: string[] = []
  let originalLine = 0
  let originalColumn = 0
  let cursor = 0

  for (let line = 0; line <= maxLine; line++) {
    let generatedColumn = 0
    const parts: string[] = []
    while (cursor < sorted.length && sorted[cursor].generatedLine === line) {
      const entry = sorted[cursor]
      parts.push(
        [
          entry.generatedColumn - generatedColumn,
          0,
          entry.originalLine - originalLine,
          entry.originalColumn - originalColumn,
        ]
          .map(encodeVlq)
          .join(''),
      )
      generatedColumn = entry.generatedColumn
      originalLine = entry.originalLine
      originalColumn = entry.originalColumn
      cursor++
    }
    lines.push(parts.join(','))
  }

  return { version: 3, mappings: lines.join(';') }
}

describe('compiler parity source map lookup', () => {
  it('measures columns as UTF-16 code units, including CJK and emoji', () => {
    const text = '第一行\r\n前缀🥳{props.value}\n尾'
    const expressionOffset = text.indexOf('props.value')
    expect(positionAt(text, expressionOffset)).toEqual({
      line: 1,
      column: '前缀🥳{'.length,
    })
    expect('前缀🥳{'.length).toBe(5)
    expect(positionAt(text, text.indexOf('尾'))).toEqual({
      line: 2,
      column: 0,
    })
  })

  it('decodes deltas across lines and selects the mapping at or before a column', () => {
    const standard = decodeMappings('AAAA;AACA')
    expect(standard[0]).toEqual([
      {
        generatedLine: 0,
        generatedColumn: 0,
        sourceIndex: 0,
        originalLine: 0,
        originalColumn: 0,
      },
    ])
    expect(standard[1]).toEqual([
      {
        generatedLine: 1,
        generatedColumn: 0,
        sourceIndex: 0,
        originalLine: 1,
        originalColumn: 0,
      },
    ])

    const map = decodeSourceMap(
      makeSourceMap([
        {
          generatedLine: 0,
          generatedColumn: 0,
          originalLine: 0,
          originalColumn: 0,
        },
        {
          generatedLine: 0,
          generatedColumn: 12,
          originalLine: 3,
          originalColumn: 4,
        },
        {
          generatedLine: 1,
          generatedColumn: 0,
          originalLine: 2,
          originalColumn: 9,
        },
        {
          generatedLine: 1,
          generatedColumn: 6,
          originalLine: 1,
          originalColumn: 2,
        },
      ]),
    )

    expect(lookupOriginalPosition(map, 0, 0)).toEqual({
      sourceIndex: 0,
      line: 0,
      column: 0,
    })
    expect(lookupOriginalPosition(map, 0, 11)).toEqual({
      sourceIndex: 0,
      line: 0,
      column: 0,
    })
    expect(lookupOriginalPosition(map, 0, 12)).toEqual({
      sourceIndex: 0,
      line: 3,
      column: 4,
    })
    expect(lookupOriginalPosition(map, 1, 6)).toEqual({
      sourceIndex: 0,
      line: 1,
      column: 2,
    })
    expect(lookupOriginalPosition(map, 0, -1)).toBeNull()
    expect(lookupOriginalPosition(map, 2, 0)).toBeNull()
  })

  it('verifies the Chinese/emoji expression through a real generated lookup', () => {
    const fixture = FIXTURES.find(entry => entry.name === 'chinese-source-map')
    expect(fixture).toBeDefined()
    const probes = fixture!.mapProbes ?? []
    const [expression] = probes
    const sourceOffset = findOccurrences(
      fixture!.source,
      expression.original,
    )[0]
    const expected = positionAt(fixture!.source, sourceOffset)
    expect(expected).toEqual({ line: 6, column: 14 })

    const generated =
      'const $zeusBindText = () => ("中文🥳" + (' +
      expression.generated +
      '));\n'
    const generatedOffset = generated.indexOf(expression.generated)
    const generatedPosition = positionAt(generated, generatedOffset)
    const generatedPrefix = 'const $zeusBindText = () => ("中文🥳" + ('
    expect(generatedPosition).toEqual({
      line: 0,
      column: generatedPrefix.length,
    })
    expect(generatedPrefix.length).toBe(39)

    const map = makeSourceMap([
      {
        generatedLine: 0,
        generatedColumn: 0,
        originalLine: 0,
        originalColumn: 0,
      },
      {
        generatedLine: 0,
        generatedColumn: generatedPosition.column,
        originalLine: expected.line,
        originalColumn: expected.column,
      },
    ])
    const verified = verifySourceMapProbes(map, generated, fixture!.source, [
      expression,
    ])
    expect(verified.ok).toBe(true)
    expect(verified.checked).toBe(1)
    expect(verified.detail).toContain(
      `generated 0:${generatedPrefix.length} -> source 6:14`,
    )

    const wrongMap = makeSourceMap([
      {
        generatedLine: 0,
        generatedColumn: generatedPosition.column,
        originalLine: expected.line,
        originalColumn: expected.column - 1,
      },
    ])
    const failed = verifySourceMapProbes(wrongMap, generated, fixture!.source, [
      expression,
    ])
    expect(failed.ok).toBe(false)
    expect(failed.detail).toContain('mapped to 6:13, expected 6:14')
  })

  it('verifies the nested conditional expression at its exact source position', () => {
    const fixture = FIXTURES.find(entry => entry.name === 'nested-conditional')
    expect(fixture).toBeDefined()
    const probe = fixture!.mapProbes![0]
    const sourceOffset = findOccurrences(fixture!.source, probe.original)[0]
    const expected = positionAt(fixture!.source, sourceOffset)
    expect(expected).toEqual({ line: 8, column: 14 })

    const generated = `$zeusBindText($zeusText, () => (${probe.generated}));\n`
    const generatedPosition = positionAt(
      generated,
      generated.indexOf(probe.generated),
    )
    const map = makeSourceMap([
      {
        generatedLine: 0,
        generatedColumn: 0,
        originalLine: 0,
        originalColumn: 0,
      },
      {
        generatedLine: generatedPosition.line,
        generatedColumn: generatedPosition.column,
        originalLine: expected.line,
        originalColumn: expected.column,
      },
    ])

    const verified = verifySourceMapProbes(
      map,
      generated,
      fixture!.source,
      fixture!.mapProbes!,
    )
    expect(verified.ok).toBe(true)
    expect(verified.detail).toContain('-> source 8:14')
  })
})

describe('compiler parity fixture catalog', () => {
  it('covers Chinese, nested conditionals, named slots and SSR hydration', () => {
    expect(auditFixtureCatalog(FIXTURES)).toEqual([])
    for (const category of REQUIRED_FIXTURE_CATEGORIES) {
      expect(
        FIXTURES.some(fixture => fixture.categories.includes(category)),
      ).toBe(true)
    }

    const chinese = FIXTURES.find(fixture =>
      fixture.categories.includes('chinese'),
    )
    expect(chinese?.target).toBe('dom')
    expect(chinese?.mapProbes?.length).toBeGreaterThan(0)
    expect(chinese?.source).toContain('中文')
    expect(chinese?.source).toContain('🥳')

    const nested = FIXTURES.find(fixture =>
      fixture.categories.includes('nested-conditional'),
    )
    expect(nested?.source).toContain('<Show')
    expect(nested?.mapProbes?.length).toBeGreaterThan(0)

    const namedSlots = FIXTURES.filter(fixture =>
      fixture.categories.includes('named-slots'),
    )
    expect(
      namedSlots.some(
        fixture =>
          fixture.target === 'dom' &&
          (fixture.requiredCodeSnippets ?? []).some(snippet =>
            snippet.includes('$zeusCreateSlot("title"'),
          ),
      ),
    ).toBe(true)
    expect(
      namedSlots.some(
        fixture =>
          fixture.target === 'ssr' &&
          (fixture.requiredCodeSnippets ?? []).some(snippet =>
            snippet.includes('$zeusSsrSlot({name: "title"'),
          ),
      ),
    ).toBe(true)

    const takeover = FIXTURES.find(
      fixture => fixture.name === 'ssr-hydration-takeover',
    )
    expect(takeover?.target).toBe('ssr')
    expect(takeover?.requiredHydrationKinds).toEqual(
      expect.arrayContaining(['root', 'show', 'for', 'text']),
    )
  })

  it('reports a missing required category and an ambiguous probe', () => {
    const missing = auditFixtureCatalog(
      FIXTURES.filter(fixture => fixture.name !== 'chinese-source-map'),
    )
    expect(missing).toContain('missing fixture category "chinese"')

    const ambiguous: Fixture = {
      name: 'ambiguous-probe',
      purpose: 'test-only fixture with a repeated original expression',
      categories: ['baseline'],
      target: 'dom',
      expectCleanDiagnostics: true,
      source: 'value\nvalue\n',
      mapProbes: [{ generated: 'value', original: 'value' }],
    }
    const issues = auditFixtureCatalog([...FIXTURES, ambiguous])
    expect(issues.some(issue => issue.includes('ambiguous-probe'))).toBe(true)
  })
})
