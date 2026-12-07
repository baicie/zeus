/**
 * RC9 qualification evidence: validation, a fail-closed reducer, and registry
 * classification.
 *
 * ## Why this is not a report formatter
 *
 * Every rule here exists because a *nearly correct* record can otherwise become a
 * green status: a missing id, a required assertion that did not pass, a note saying
 * "not run", a source SHA that is not a SHA, or a duplicate record that shadows a
 * failure. The reducer never upgrades: the only path to PASS is every required record
 * present, every required assertion passed, and no disqualifying note.
 *
 * ## Registry states are four, and UNKNOWN is not NOT_FOUND
 *
 * A network error, an auth failure or an unreadable body cannot prove a version is
 * absent. Treating those as NOT_FOUND is how an unverified candidate becomes
 * "ready". `UNKNOWN` stays `UNKNOWN` and blocks the gate.
 */

import { execFile } from 'node:child_process'
import { readFileSync } from 'node:fs'
import path from 'node:path'
import process from 'node:process'
import { pathToFileURL } from 'node:url'
import { promisify } from 'node:util'

export const RC9_EVIDENCE_SCHEMA = 'zeus.rc9.evidence/v1'

export type Verdict = 'PASS' | 'FAIL' | 'PARTIAL' | 'NOT_RUN' | 'SKIP'
export type Platform = 'macos' | 'windows' | 'linux' | 'node' | 'rust'

export interface EvidenceAssertion {
  readonly id: string
  readonly required: boolean
  readonly passed: boolean
  readonly message?: string
}

export interface EvidenceRecord {
  readonly schema: typeof RC9_EVIDENCE_SCHEMA
  readonly id: string
  readonly gate: string
  readonly scenario: string
  readonly verdict: Verdict
  readonly sourceCommit: string
  readonly testedTree: string
  readonly platform: Platform
  readonly runId: string
  readonly attempt: number
  readonly assertions: readonly EvidenceAssertion[]
  readonly notes?: readonly string[]
}

const VERDICTS: readonly Verdict[] = [
  'PASS',
  'FAIL',
  'PARTIAL',
  'NOT_RUN',
  'SKIP',
]
const PLATFORMS: readonly Platform[] = [
  'macos',
  'windows',
  'linux',
  'node',
  'rust',
]
const SHA40 = /^[0-9a-f]{40}$/

/** Notes that make a record unusable no matter what its verdict field says. */
const DISQUALIFYING_NOTE = /not run|missing|unknown|secret unavailable/i

const isRecord = (value: unknown): value is Record<string, unknown> =>
  value !== null && typeof value === 'object' && !Array.isArray(value)

/**
 * Validate one record. Returns every problem, not the first, so the caller can log
 * what a hand-edited file got wrong without a second run.
 */
export function validateEvidenceRecord(
  input: unknown,
): { ok: true; record: EvidenceRecord } | { ok: false; problems: string[] } {
  const problems: string[] = []
  if (!isRecord(input))
    return { ok: false, problems: ['record is not an object'] }
  const string = (key: string) => {
    const value = input[key]
    if (typeof value !== 'string' || value.trim() === '') {
      problems.push(`${key} must be a non-empty string`)
      return ''
    }
    return value
  }
  if (input.schema !== RC9_EVIDENCE_SCHEMA) {
    problems.push(`schema must be ${RC9_EVIDENCE_SCHEMA}`)
  }
  const id = string('id')
  string('gate')
  string('scenario')
  string('runId')
  const verdict = string('verdict') as Verdict
  if (!VERDICTS.includes(verdict))
    problems.push(`verdict ${verdict} is not allowed`)
  const platform = string('platform') as Platform
  if (!PLATFORMS.includes(platform))
    problems.push(`platform ${platform} is not allowed`)
  const sourceCommit = string('sourceCommit')
  const testedTree = string('testedTree')
  if (!SHA40.test(sourceCommit))
    problems.push('sourceCommit must be 40 lowercase hex')
  if (!SHA40.test(testedTree))
    problems.push('testedTree must be 40 lowercase hex')
  const attempt = input.attempt
  if (
    typeof attempt !== 'number' ||
    !Number.isInteger(attempt) ||
    attempt < 1
  ) {
    problems.push('attempt must be a positive integer')
  }
  const assertions: EvidenceAssertion[] = []
  if (!Array.isArray(input.assertions) || input.assertions.length === 0) {
    problems.push('assertions must be a non-empty array')
  } else {
    input.assertions.forEach((assertion, index) => {
      if (!isRecord(assertion)) {
        problems.push(`assertions[${index}] is not an object`)
        return
      }
      if (typeof assertion.id !== 'string' || assertion.id === '') {
        problems.push(`assertions[${index}].id must be a non-empty string`)
      }
      if (typeof assertion.required !== 'boolean') {
        problems.push(`assertions[${index}].required must be a boolean`)
      }
      if (typeof assertion.passed !== 'boolean') {
        problems.push(`assertions[${index}].passed must be a boolean`)
      }
      assertions.push(assertion as unknown as EvidenceAssertion)
    })
  }
  if (input.notes !== undefined) {
    if (
      !Array.isArray(input.notes) ||
      input.notes.some(note => typeof note !== 'string')
    ) {
      problems.push('notes must be an array of strings')
    }
  }
  if (problems.length > 0) return { ok: false, problems }
  return {
    ok: true,
    record: {
      schema: RC9_EVIDENCE_SCHEMA,
      id,
      gate: input.gate as string,
      scenario: input.scenario as string,
      verdict,
      sourceCommit,
      testedTree,
      platform,
      runId: input.runId as string,
      attempt: attempt as number,
      assertions,
      notes: (input.notes as string[] | undefined) ?? [],
    },
  }
}

export interface Reduction {
  readonly verdict: Verdict
  /** `RELEASE_READY_FOR_AUTHORIZATION` is the ceiling; nothing here publishes. */
  readonly status: 'RELEASE_READY_FOR_AUTHORIZATION' | 'NO_GO'
  readonly blockers: readonly string[]
}

/**
 * Reduce the required evidence ids to one verdict.
 *
 * Precedence is FAIL > NOT_RUN > PARTIAL > PASS. A duplicate id is a failure even if
 * both copies pass: the second copy could hide the first one's failure in any reader
 * that indexes by id without checking.
 */
export function reduceEvidence(
  inputs: readonly unknown[],
  requiredIds: readonly string[],
): Reduction {
  const blockers: string[] = []
  const records = new Map<string, EvidenceRecord>()
  for (const [index, input] of inputs.entries()) {
    const validated = validateEvidenceRecord(input)
    if (!validated.ok) {
      blockers.push(`record ${index}: ${validated.problems.join('; ')}`)
      continue
    }
    const { record } = validated
    if (records.has(record.id)) {
      blockers.push(`duplicate id ${record.id}`)
      continue
    }
    records.set(record.id, record)
  }
  if (blockers.length > 0) {
    return { verdict: 'FAIL', status: 'NO_GO', blockers }
  }

  let sawNotRun = false
  let sawPartial = false
  let sawFail = false
  for (const id of requiredIds) {
    const record = records.get(id)
    if (!record) {
      sawNotRun = true
      blockers.push(`missing required record ${id}`)
      continue
    }
    if (record.verdict === 'FAIL') {
      sawFail = true
      blockers.push(`${id}: FAIL`)
      continue
    }
    if (record.verdict === 'NOT_RUN') {
      sawNotRun = true
      blockers.push(`${id}: NOT_RUN`)
      continue
    }
    if (record.verdict === 'SKIP') {
      // Only an optional capability may skip; this reducer only sees required ids.
      sawFail = true
      blockers.push(`${id}: SKIP is not allowed for a required id`)
      continue
    }
    if (record.verdict === 'PARTIAL') sawPartial = true
    const failedAssertion = record.assertions.find(
      assertion => assertion.required && !assertion.passed,
    )
    if (failedAssertion) {
      sawFail = true
      blockers.push(`${id}: required assertion ${failedAssertion.id} failed`)
    }
    const note = (record.notes ?? []).find(text =>
      DISQUALIFYING_NOTE.test(text),
    )
    if (note) {
      sawFail = true
      blockers.push(`${id}: disqualifying note "${note}"`)
    }
  }
  if (sawFail) return { verdict: 'FAIL', status: 'NO_GO', blockers }
  if (sawNotRun) return { verdict: 'NOT_RUN', status: 'NO_GO', blockers }
  if (sawPartial) return { verdict: 'PARTIAL', status: 'NO_GO', blockers }
  return {
    verdict: 'PASS',
    status: 'RELEASE_READY_FOR_AUTHORIZATION',
    blockers,
  }
}

export type RegistryClass =
  | 'PUBLISHED_MATCH'
  | 'PUBLISHED_MISMATCH'
  | 'NOT_FOUND'
  | 'UNKNOWN'

export interface CandidateArtifact {
  readonly name: string
  readonly version: string
  readonly integrity: string
}

export interface RegistryObservation {
  readonly found: boolean
  readonly version?: string
  readonly integrity?: string
  readonly error?: string
}

/**
 * Classify one registry observation against the candidate.
 *
 * A missing integrity on either side is `UNKNOWN`, not a match: the version number is
 * not the artifact, and a digest-less comparison is exactly the check ADR-RC9-002
 * rejects.
 */
export function classifyRegistry(
  candidate: CandidateArtifact,
  observed: RegistryObservation,
): RegistryClass {
  if (observed.error) return 'UNKNOWN'
  if (!observed.found) return 'NOT_FOUND'
  if (observed.version !== candidate.version) return 'PUBLISHED_MISMATCH'
  if (!observed.integrity || !candidate.integrity) return 'UNKNOWN'
  return observed.integrity === candidate.integrity
    ? 'PUBLISHED_MATCH'
    : 'PUBLISHED_MISMATCH'
}

/** Read-only registry probe for an inventory of exact versions. */
export async function probeRegistry(
  inventory: readonly CandidateArtifact[],
  options: { registry?: string } = {},
): Promise<
  Array<{
    artifact: CandidateArtifact
    classification: RegistryClass
    detail: string
  }>
> {
  const registry = options.registry ?? 'https://registry.npmjs.org'
  const run = promisify(execFile)
  const results: Array<{
    artifact: CandidateArtifact
    classification: RegistryClass
    detail: string
  }> = []
  for (const artifact of inventory) {
    try {
      const { stdout } = await run(
        'npm',
        [
          'view',
          `${artifact.name}@${artifact.version}`,
          'version',
          'dist.integrity',
          '--json',
          `--registry=${registry}`,
        ],
        { timeout: 30_000 },
      )
      const body = JSON.parse(stdout) as {
        version?: string
        'dist.integrity'?: string
      }
      results.push({
        artifact,
        classification: classifyRegistry(artifact, {
          found: true,
          version: body.version,
          integrity: body['dist.integrity'],
        }),
        detail: `version=${body.version ?? 'missing'}`,
      })
    } catch (error) {
      const text = error instanceof Error ? error.message : String(error)
      const notFound = /E404|404 Not Found|is not in this registry/i.test(text)
      results.push({
        artifact,
        classification: notFound ? 'NOT_FOUND' : 'UNKNOWN',
        detail: text.slice(0, 160),
      })
    }
  }
  return results
}

async function main(): Promise<void> {
  const [command, file, required] = process.argv.slice(2)
  if (!command || !file) {
    console.error(
      'usage: tsx scripts/release/rc9-evidence-reducer.ts reduce <records.json> <id,id>\n' +
        '       tsx scripts/release/rc9-evidence-reducer.ts probe <inventory.json>',
    )
    process.exitCode = 2
    return
  }
  const parsed = JSON.parse(readFileSync(path.resolve(file), 'utf8')) as unknown
  if (command === 'reduce') {
    const result = reduceEvidence(
      parsed as unknown[],
      (required ?? '').split(',').filter(Boolean),
    )
    console.log(JSON.stringify(result, null, 2))
    if (result.status !== 'RELEASE_READY_FOR_AUTHORIZATION')
      process.exitCode = 1
    return
  }
  if (command === 'probe') {
    const results = await probeRegistry(parsed as CandidateArtifact[])
    console.log(JSON.stringify(results, null, 2))
    if (
      results.some(
        entry =>
          entry.classification !== 'PUBLISHED_MATCH' &&
          entry.classification !== 'NOT_FOUND',
      )
    ) {
      process.exitCode = 1
    }
    return
  }
  console.error(`unknown command ${command}`)
  process.exitCode = 2
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  void main()
}
