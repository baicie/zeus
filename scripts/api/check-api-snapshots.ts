/**
 * Checks that generated API snapshots are committed.
 *
 * A snapshot diff is a review prompt, not a proof of stability: an exported
 * declaration changed, and the change still needs a purpose, tests and
 * documentation. This check names the added/removed exports per snapshot and
 * prints the evidence the change must carry, so the failure is actionable
 * instead of a generic "commit the snapshots" message.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'

export interface SnapshotIdentity {
  readonly packageName: string
  readonly subpath: string
}

export interface SnapshotExportDelta extends SnapshotIdentity {
  readonly path: string
  readonly added: readonly string[]
  readonly removed: readonly string[]
}

export interface ChangeEvidence {
  readonly purpose: boolean
  readonly tests: boolean
  readonly docs: boolean
}

/** Identity from the snapshot heading, falling back to its filename. */
export function snapshotIdentity(
  filePath: string,
  content: string,
): SnapshotIdentity {
  const heading = /^# (.+?) \((.+?)\) API Snapshot$/m.exec(content)
  if (heading) {
    return { packageName: heading[1]!, subpath: heading[2]! }
  }
  const base = path.basename(filePath).replace(/\.api\.md$/, '')
  const dot = base.indexOf('.')
  const name = dot === -1 ? base : base.slice(0, dot)
  const subpath = dot === -1 ? 'main' : base.slice(dot + 1)
  return { packageName: `@zeus-js/${name}`, subpath }
}

function addExportNames(target: Set<string>, segment: string): void {
  for (const part of segment.split(',')) {
    const cleaned = part.trim().replace(/^type\s+/, '')
    if (!cleaned) continue
    const alias = /^([A-Za-z_$][\w$]*)\s+as\s+([A-Za-z_$][\w$]*)$/.exec(cleaned)
    const name = alias ? alias[2]! : cleaned
    if (/^[A-Za-z_$][\w$]*$/.test(name)) target.add(name)
  }
}

/** Exported symbol names declared by one API snapshot document. */
export function exportedSymbols(snapshot: string): string[] {
  const symbols = new Set<string>()
  let inExportBlock = false

  for (const rawLine of snapshot.split('\n')) {
    const line = rawLine.trim()
    if (!inExportBlock) {
      const blockStart = /^export\s+(?:type\s+)?\{/.exec(line)
      if (blockStart) {
        const rest = line.slice(blockStart[0].length)
        const close = rest.indexOf('}')
        if (close !== -1) {
          addExportNames(symbols, rest.slice(0, close))
        } else {
          inExportBlock = true
          addExportNames(symbols, rest)
        }
        continue
      }

      const declared =
        /^export\s+declare\s+(?:function|const|let|var|class)\s+([A-Za-z_$][\w$]*)/.exec(
          line,
        ) ??
        /^export\s+(?:interface|type|enum|class|namespace)\s+([A-Za-z_$][\w$]*)/.exec(
          line,
        )
      if (declared) symbols.add(declared[1]!)
      continue
    }

    const close = line.indexOf('}')
    const segment = close === -1 ? line : line.slice(0, close)
    addExportNames(symbols, segment)
    if (close !== -1) inExportBlock = false
  }

  return [...symbols].sort()
}

/** Exported declarations added or removed between two snapshot revisions. */
export function diffSnapshotExports(
  filePath: string,
  before: string,
  after: string,
): SnapshotExportDelta {
  const beforeSymbols = new Set(exportedSymbols(before))
  const afterSymbols = new Set(exportedSymbols(after))
  const identity = snapshotIdentity(filePath, after || before)
  return {
    path: filePath,
    ...identity,
    added: [...afterSymbols].filter(name => !beforeSymbols.has(name)).sort(),
    removed: [...beforeSymbols].filter(name => !afterSymbols.has(name)).sort(),
  }
}

function isSnapshotPath(file: string): boolean {
  const normalized = file.split('\\').join('/')
  return (
    normalized.startsWith('docs/api/snapshots/') &&
    normalized.endsWith('.api.md')
  )
}

/** Which kinds of review evidence accompany the changed files. */
export function classifyChangeEvidence(
  paths: readonly string[],
): ChangeEvidence {
  let purpose = false
  let tests = false
  let docs = false
  for (const raw of paths) {
    const file = raw.split('\\').join('/')
    if (isSnapshotPath(file)) continue
    if (
      file.startsWith('.changeset/') &&
      file.endsWith('.md') &&
      path.basename(file) !== 'README.md'
    ) {
      purpose = true
    }
    if (
      /(^|\/)__tests__\//.test(file) ||
      /\.(spec|test)\.[cm]?[jt]sx?$/.test(file)
    ) {
      tests = true
    }
    if (
      (file.startsWith('docs/') && file.endsWith('.md')) ||
      path.basename(file) === 'README.md'
    ) {
      docs = true
    }
  }
  return { purpose, tests, docs }
}

function mark(found: boolean): string {
  return found ? 'found' : 'missing'
}

/** The actionable message printed when a snapshot diff is uncommitted. */
export function formatApiSnapshotGuidance(
  deltas: readonly SnapshotExportDelta[],
  evidence?: ChangeEvidence,
): string {
  const lines = [
    'Public API snapshot changed (unstaged).',
    '',
    'Changed entries:',
  ]
  for (const delta of deltas) {
    const parts: string[] = []
    if (delta.added.length > 0) parts.push(`added ${delta.added.join(', ')}`)
    if (delta.removed.length > 0) {
      parts.push(`removed ${delta.removed.join(', ')}`)
    }
    lines.push(
      `  - ${delta.packageName} (${delta.subpath}): ${
        parts.length > 0
          ? parts.join('; ')
          : 'no exported symbol added or removed (declaration/format change only)'
      }`,
    )
  }
  lines.push('')
  if (evidence) {
    lines.push('Accompanying changes in the working tree:')
    lines.push(`  - purpose (changeset): ${mark(evidence.purpose)}`)
    lines.push(`  - tests: ${mark(evidence.tests)}`)
    lines.push(`  - documentation: ${mark(evidence.docs)}`)
    lines.push('')
  }
  lines.push(
    'For every exported API change, the same change must include:',
    '  1. Purpose — a changeset (.changeset/*.md) or PR description saying why the',
    '     export is added or removed and its stability tier (docs/api/stability.md).',
    '  2. Tests — a unit, type or runtime test covering the new or removed behavior;',
    '     Web Components changes also need attribute/property, lifecycle and slot/reflection coverage.',
    '  3. Documentation — update docs/api/stability.md or the relevant guide when the',
    '     public contract or its boundary changes.',
    '',
    'Then stage the regenerated docs/api/snapshots/ files and commit them with that evidence.',
    'See docs/rfcs/RFC-009-beta-stability.md.',
  )
  return lines.join('\n')
}

function git(args: readonly string[], cwd: string): string {
  return execFileSync('git', [...args], { cwd, encoding: 'utf-8' })
}

function splitLines(output: string): string[] {
  return output
    .split('\n')
    .map(line => line.trim())
    .filter(Boolean)
}

function readIndexFile(cwd: string, file: string): string {
  try {
    return git(['show', `:${file}`], cwd)
  } catch {
    return ''
  }
}

function readWorkingTreeFile(cwd: string, file: string): string {
  try {
    return fs.readFileSync(path.join(cwd, file), 'utf-8')
  } catch {
    return ''
  }
}

function changedWorkingTreeFiles(cwd: string): string[] {
  const tracked = splitLines(git(['diff', '--name-only', 'HEAD'], cwd))
  const untracked = splitLines(
    git(['ls-files', '--others', '--exclude-standard'], cwd),
  )
  return [...new Set([...tracked, ...untracked])]
}

function main(): void {
  const cwd = process.cwd()

  // Guard against running outside a git work tree.
  try {
    git(['rev-parse', '--is-inside-work-tree'], cwd)
  } catch {
    console.error('Not inside a git work tree. Skipping API snapshot check.')
    return
  }

  try {
    execFileSync('pnpm', ['api:snapshot'], { cwd, stdio: 'inherit' })

    // Compare the working tree against the index.
    //
    // This intentionally allows staged-only snapshot changes during local
    // development, but fails on any newly generated unstaged modification,
    // deletion, rename, or type change.
    const unstagedFiles = splitLines(
      git(['diff', '--name-only', '--', 'docs/api/snapshots'], cwd),
    )
    // `git diff` does not include untracked files, so check them separately.
    const untrackedFiles = splitLines(
      git(
        [
          'ls-files',
          '--others',
          '--exclude-standard',
          '--',
          'docs/api/snapshots',
        ],
        cwd,
      ),
    )
    const changedSnapshots = [...new Set([...unstagedFiles, ...untrackedFiles])]

    if (changedSnapshots.length === 0) {
      console.log('API snapshots are up to date.')
      return
    }

    const deltas = changedSnapshots
      .filter(isSnapshotPath)
      .map(file =>
        diffSnapshotExports(
          file,
          readIndexFile(cwd, file),
          readWorkingTreeFile(cwd, file),
        ),
      )
    const evidence = classifyChangeEvidence(changedWorkingTreeFiles(cwd))

    console.error('')
    console.error(formatApiSnapshotGuidance(deltas, evidence))
    console.error('')
    console.error(
      git(['status', '--porcelain', '--', 'docs/api/snapshots'], cwd),
    )
    const diff = git(['diff', '--', 'docs/api/snapshots'], cwd)
    if (diff.trim()) console.error(diff)
    process.exitCode = 1
  } catch (err) {
    console.error(err)
    process.exitCode = 1
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main()
}
