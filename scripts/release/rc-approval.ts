/**
 * Cross-platform CI evidence contract.
 *
 * This module previously also validated a v1 RC approval document tied to the
 * `rc-approval.yml` workflow and the `RC Approval` environment. Both were
 * removed with the solo-maintainer `zeus.release-policy/v2`: a release is now
 * authorised from its tag, CI evidence and pairing record by
 * `release-authorization.ts`, not by a human approval artifact. Keeping the
 * approval contract here would require an artifact and an environment that do
 * not exist.
 *
 * What remains is the contract the readiness and audit checks still consume:
 * a digest-bound, commit-bound record of the Linux and Windows CI evidence.
 */
import { createHash } from 'node:crypto'

export const CROSS_PLATFORM_SCHEMA = 'zeus.cross-platform-evidence/v1' as const

export const REQUIRED_PLATFORMS = ['linux', 'win32'] as const
export type RequiredPlatform = (typeof REQUIRED_PLATFORMS)[number]

/**
 * Test categories that must be present in the evidence for every platform.
 * A compiler build alone is not cross-platform product evidence.
 */
export const REQUIRED_PLATFORM_TESTS = [
  'typecheck',
  'build',
  'create-zeus',
  'native-build',
] as const

/** Tolerated clock skew when comparing timestamps. */
export const MAX_CLOCK_SKEW_MS = 5 * 60 * 1000

const SHA256 = /^sha256:[0-9a-f]{64}$/i
const ISO_TIMESTAMP =
  /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(?:\.\d+)?(?:Z|[+-]\d{2}:\d{2})$/

export interface CrossPlatformJobEvidence {
  readonly name: string
  readonly id: string
  readonly conclusion: 'success'
  readonly tested: readonly string[]
}

export interface CrossPlatformArtifactEvidence {
  readonly name: string
  readonly id: string
  readonly digest: string
}

export interface CrossPlatformPlatformEvidence {
  readonly status: 'PASS'
  readonly jobs: readonly CrossPlatformJobEvidence[]
  readonly artifacts: readonly CrossPlatformArtifactEvidence[]
  readonly tested: readonly string[]
  readonly sourceSha: string
  readonly headSha: string
  readonly completedAt: string
}

export interface CrossPlatformEvidenceDocument {
  readonly schema: typeof CROSS_PLATFORM_SCHEMA
  readonly commit: string
  readonly workflow: string
  readonly workflowPath: string
  readonly workflowId: string
  readonly runId: string
  readonly runAttempt: string
  readonly event: string
  readonly platforms: Record<RequiredPlatform, CrossPlatformPlatformEvidence>
  readonly digest: string
}

export interface RcApprovalValidation {
  readonly approved: boolean
  readonly errors: readonly string[]
}

/** Deterministic JSON used for every digest in this module. */
export function canonicalJson(value: unknown): string {
  return JSON.stringify(sortValue(value))
}

function sortValue(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(sortValue)
  if (value && typeof value === 'object') {
    const record = value as Record<string, unknown>
    const sorted: Record<string, unknown> = {}
    for (const key of Object.keys(record).sort()) {
      sorted[key] = sortValue(record[key])
    }
    return sorted
  }
  return value
}

export function digestValue(value: unknown): string {
  return `sha256:${createHash('sha256')
    .update(canonicalJson(value))
    .digest('hex')}`
}

/** Digest of a cross-platform document without its own `digest` field. */
export function crossPlatformDigest(document: unknown): string {
  if (!isRecord(document)) return digestValue(document)
  const { digest: _digest, ...rest } = document
  return digestValue(rest)
}

export function validateCrossPlatformEvidence(
  document: unknown,
  context: {
    readonly commit: string
    readonly now?: number
    readonly maxAgeHours?: number
  },
): RcApprovalValidation & { readonly digest?: string } {
  if (!isRecord(document)) {
    return {
      approved: false,
      errors: ['cross-platform evidence must be an object'],
    }
  }
  const errors: string[] = []
  if (document.schema !== CROSS_PLATFORM_SCHEMA) {
    errors.push(`cross-platform schema must be ${CROSS_PLATFORM_SCHEMA}`)
  }
  if (document.commit !== context.commit) {
    errors.push('cross-platform commit does not match the Core commit')
  }
  if (typeof document.workflow !== 'string' || document.workflow.length === 0) {
    errors.push('cross-platform workflow must be a non-empty string')
  }
  if (document.workflowPath !== '.github/workflows/ci.yml') {
    errors.push('cross-platform workflowPath must be .github/workflows/ci.yml')
  }
  if (!isNumericId(document.workflowId)) {
    errors.push('cross-platform workflowId must be numeric')
  }
  if (!isNumericId(document.runId)) {
    errors.push('cross-platform runId must be numeric')
  }
  if (!isNumericId(document.runAttempt)) {
    errors.push('cross-platform runAttempt must be numeric')
  }
  if (document.event !== 'push' && document.event !== 'workflow_dispatch') {
    errors.push('cross-platform event must be push or workflow_dispatch')
  }

  const platforms = isRecord(document.platforms)
    ? document.platforms
    : undefined
  if (!platforms) {
    errors.push('cross-platform platforms must be an object')
  } else {
    const keys = Object.keys(platforms).sort()
    if (keys.length !== REQUIRED_PLATFORMS.length) {
      errors.push(
        'cross-platform platforms must contain exactly linux and win32',
      )
    }
    for (const platform of REQUIRED_PLATFORMS) {
      const entry = platforms[platform]
      if (!isRecord(entry)) {
        errors.push(`cross-platform platforms.${platform} is missing`)
        continue
      }
      errors.push(...validatePlatformEntry(entry, platform, context))
    }
  }

  if (errors.length === 0) {
    const expected = crossPlatformDigest(document)
    if (document.digest !== expected) {
      errors.push('cross-platform digest does not match the document contents')
    }
  }

  return {
    approved: errors.length === 0,
    errors,
    ...(errors.length === 0 ? { digest: crossPlatformDigest(document) } : {}),
  }
}

function validatePlatformEntry(
  entry: Record<string, unknown>,
  platform: RequiredPlatform,
  context: {
    readonly commit: string
    readonly now?: number
    readonly maxAgeHours?: number
  },
): string[] {
  const errors: string[] = []
  if (entry.status !== 'PASS') {
    errors.push(`cross-platform ${platform} status must be PASS`)
  }
  if (entry.sourceSha !== context.commit) {
    errors.push(`cross-platform ${platform} sourceSha does not match`)
  }
  if (entry.headSha !== context.commit) {
    errors.push(`cross-platform ${platform} headSha does not match`)
  }
  const completedAt = parseTimestamp(entry.completedAt)
  const now = context.now ?? Date.now()
  const maxAgeHours = context.maxAgeHours ?? 168
  if (completedAt === undefined) {
    errors.push(`cross-platform ${platform} completedAt is invalid`)
  } else if (completedAt > now + MAX_CLOCK_SKEW_MS) {
    errors.push(`cross-platform ${platform} completedAt is in the future`)
  } else if (now - completedAt > maxAgeHours * 60 * 60 * 1000) {
    errors.push(`cross-platform ${platform} evidence is stale`)
  }

  const jobs = Array.isArray(entry.jobs) ? entry.jobs : []
  if (jobs.length === 0) {
    errors.push(`cross-platform ${platform} jobs must not be empty`)
  }
  const tested = new Set<string>()
  for (const [index, job] of jobs.entries()) {
    if (!isRecord(job)) {
      errors.push(`cross-platform ${platform} jobs[${index}] must be an object`)
      continue
    }
    if (typeof job.name !== 'string' || job.name.length === 0) {
      errors.push(`cross-platform ${platform} jobs[${index}].name is missing`)
    }
    if (!isNumericId(job.id)) {
      errors.push(
        `cross-platform ${platform} jobs[${index}].id must be numeric`,
      )
    }
    if (job.conclusion !== 'success') {
      errors.push(
        `cross-platform ${platform} jobs[${index}].conclusion must be success`,
      )
    }
    if (!Array.isArray(job.tested) || job.tested.length === 0) {
      errors.push(`cross-platform ${platform} jobs[${index}].tested is empty`)
    } else {
      for (const name of job.tested) {
        if (typeof name === 'string') tested.add(name)
        else
          errors.push(
            `cross-platform ${platform} tested values must be strings`,
          )
      }
    }
  }
  for (const required of REQUIRED_PLATFORM_TESTS) {
    if (!tested.has(required)) {
      errors.push(`cross-platform ${platform} is missing the ${required} test`)
    }
  }

  const artifacts = Array.isArray(entry.artifacts) ? entry.artifacts : []
  if (artifacts.length === 0) {
    errors.push(`cross-platform ${platform} artifacts must not be empty`)
  }
  for (const [index, artifact] of artifacts.entries()) {
    if (!isRecord(artifact)) {
      errors.push(
        `cross-platform ${platform} artifacts[${index}] must be an object`,
      )
      continue
    }
    if (typeof artifact.name !== 'string' || artifact.name.length === 0) {
      errors.push(
        `cross-platform ${platform} artifacts[${index}].name is missing`,
      )
    }
    if (!isNumericId(artifact.id)) {
      errors.push(
        `cross-platform ${platform} artifacts[${index}].id must be numeric`,
      )
    }
    if (typeof artifact.digest !== 'string' || !SHA256.test(artifact.digest)) {
      errors.push(
        `cross-platform ${platform} artifacts[${index}].digest must be sha256:<64 hex>`,
      )
    }
  }
  return errors
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function isNumericId(value: unknown): boolean {
  if (typeof value === 'number') return Number.isInteger(value) && value >= 0
  return typeof value === 'string' && /^\d+$/.test(value)
}

function parseTimestamp(value: unknown): number | undefined {
  if (typeof value !== 'string' || !ISO_TIMESTAMP.test(value)) return undefined
  const parsed = Date.parse(value)
  return Number.isFinite(parsed) ? parsed : undefined
}
