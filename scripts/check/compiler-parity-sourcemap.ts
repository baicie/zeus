/**
 * Source Map v3 lookup for the compiler parity check.
 *
 * Comparing the two hosts' `map` values proves they agree with each other,
 * but not that a generated line/column resolves to the right source
 * expression. These helpers decode the real `mappings` payload and perform a
 * greatest-lower-bound lookup, the same search browser tooling uses.
 *
 * Source Map v3 columns are UTF-16 code unit offsets, which is what
 * JavaScript string indices and `length` already count. Chinese characters
 * and emoji therefore exercise the same column arithmetic browsers use.
 */

export interface SourceMapPosition {
  readonly line: number
  readonly column: number
}

export interface MappingSegment {
  readonly generatedLine: number
  readonly generatedColumn: number
  readonly sourceIndex: number
  readonly originalLine: number
  readonly originalColumn: number
}

export interface DecodedSourceMap {
  readonly lines: readonly (readonly MappingSegment[])[]
}

export interface SourceMapProbe {
  readonly generated: string
  readonly original: string
}

export interface SourceMapProbeVerification {
  readonly ok: boolean
  readonly checked: number
  readonly detail: string
}

export interface OriginalPosition {
  readonly sourceIndex: number
  readonly line: number
  readonly column: number
}

const BASE64 =
  'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789+/'

function decodeVlq(segment: string): number[] {
  const values: number[] = []
  let value = 0
  let shift = 0
  for (const character of segment) {
    const digit = BASE64.indexOf(character)
    if (digit === -1) {
      throw new Error(`invalid Base64 VLQ character "${character}"`)
    }
    const continuation = (digit & 32) !== 0
    value += (digit & 31) << shift
    if (continuation) {
      shift += 5
      continue
    }
    const negative = (value & 1) === 1
    const magnitude = value >> 1
    values.push(negative ? -magnitude : magnitude)
    value = 0
    shift = 0
  }
  if (shift !== 0) {
    throw new Error(`truncated Base64 VLQ segment "${segment}"`)
  }
  return values
}

export function positionAt(text: string, offset: number): SourceMapPosition {
  if (!Number.isInteger(offset) || offset < 0 || offset > text.length) {
    throw new RangeError(
      `offset ${offset} is outside text length ${text.length}`,
    )
  }
  const prefix = text.slice(0, offset)
  let line = 0
  for (
    let newline = prefix.indexOf('\n');
    newline !== -1;
    newline = prefix.indexOf('\n', newline + 1)
  ) {
    line++
  }
  return { line, column: offset - prefix.lastIndexOf('\n') - 1 }
}

export function findOccurrences(text: string, needle: string): number[] {
  if (needle.length === 0) {
    throw new Error('search needle must not be empty')
  }
  const offsets: number[] = []
  let cursor = 0
  while (cursor <= text.length - needle.length) {
    const found = text.indexOf(needle, cursor)
    if (found === -1) break
    offsets.push(found)
    cursor = found + needle.length
  }
  return offsets
}

export function decodeMappings(
  mappings: string,
): readonly (readonly MappingSegment[])[] {
  let sourceIndex = 0
  let originalLine = 0
  let originalColumn = 0

  return mappings.split(';').map((line, generatedLine) => {
    if (line.length === 0) return []
    let generatedColumn = 0
    const segments: MappingSegment[] = []
    for (const encoded of line.split(',')) {
      const fields = decodeVlq(encoded)
      if (fields.length !== 1 && fields.length !== 4 && fields.length !== 5) {
        throw new Error(
          `invalid source map segment "${encoded}" with ${fields.length} field(s)`,
        )
      }
      generatedColumn += fields[0]
      if (fields.length === 1) continue
      sourceIndex += fields[1]
      originalLine += fields[2]
      originalColumn += fields[3]
      segments.push({
        generatedLine,
        generatedColumn,
        sourceIndex,
        originalLine,
        originalColumn,
      })
    }
    return segments
  })
}

export function decodeSourceMap(map: unknown): DecodedSourceMap {
  if (!map || typeof map !== 'object') {
    throw new Error('source map is missing or not an object')
  }
  const candidate = map as Record<string, unknown>
  if (candidate.version !== 3) {
    throw new Error(
      `unsupported source map version ${String(candidate.version)}`,
    )
  }
  if (typeof candidate.mappings !== 'string') {
    throw new Error('source map has no mappings string')
  }
  return { lines: decodeMappings(candidate.mappings) }
}

export function lookupOriginalPosition(
  decoded: DecodedSourceMap,
  generatedLine: number,
  generatedColumn: number,
): OriginalPosition | null {
  const segments = decoded.lines[generatedLine] ?? []
  let match: MappingSegment | null = null
  for (const segment of segments) {
    if (
      segment.generatedColumn <= generatedColumn &&
      (match === null || segment.generatedColumn >= match.generatedColumn)
    ) {
      match = segment
    }
  }
  return match
    ? {
        sourceIndex: match.sourceIndex,
        line: match.originalLine,
        column: match.originalColumn,
      }
    : null
}

export function verifySourceMapProbes(
  map: unknown,
  generatedCode: string,
  source: string,
  probes: readonly SourceMapProbe[],
): SourceMapProbeVerification {
  const decoded = decodeSourceMap(map)
  const failures: string[] = []
  const summaries: string[] = []
  let checked = 0

  for (const probe of probes) {
    const originalOffsets = findOccurrences(source, probe.original)
    if (originalOffsets.length !== 1) {
      failures.push(
        `probe ${JSON.stringify(probe.original)} occurs ${originalOffsets.length} time(s) in fixture source, expected exactly 1`,
      )
      continue
    }
    const expected = positionAt(source, originalOffsets[0])
    const generatedOffsets = findOccurrences(generatedCode, probe.generated)
    if (generatedOffsets.length === 0) {
      failures.push(
        `generated expression ${JSON.stringify(probe.generated)} was not found in emitted code`,
      )
      continue
    }

    let mapped = 0
    for (const offset of generatedOffsets) {
      checked++
      const generated = positionAt(generatedCode, offset)
      const actual = lookupOriginalPosition(
        decoded,
        generated.line,
        generated.column,
      )
      if (!actual) {
        failures.push(
          `${JSON.stringify(probe.generated)} at generated ${generated.line}:${generated.column} has no mapping`,
        )
        continue
      }
      if (actual.line !== expected.line || actual.column !== expected.column) {
        failures.push(
          `${JSON.stringify(probe.generated)} at generated ${generated.line}:${generated.column} mapped to ${actual.line}:${actual.column}, expected ${expected.line}:${expected.column}`,
        )
        continue
      }
      mapped++
    }

    if (mapped === generatedOffsets.length) {
      const first = positionAt(generatedCode, generatedOffsets[0])
      summaries.push(
        `${JSON.stringify(probe.generated)} generated ${first.line}:${first.column} -> source ${expected.line}:${expected.column} (${generatedOffsets.length} occurrence(s))`,
      )
    }
  }

  return {
    ok: failures.length === 0 && checked > 0,
    checked,
    detail: failures.length > 0 ? failures.join('; ') : summaries.join('; '),
  }
}
