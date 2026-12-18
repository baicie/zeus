import { describe, expect, it } from 'vitest'

import {
  crossPlatformDigest,
  digestValue,
  validateCrossPlatformEvidence,
} from '../rc-approval'
import { CORE, crossPlatformEvidence, sha } from './rc-evidence-fixtures'

describe('validateCrossPlatformEvidence', () => {
  it('accepts a digest-bound document', () => {
    const result = validateCrossPlatformEvidence(crossPlatformEvidence(), {
      commit: CORE,
    })
    expect(result.errors).toEqual([])
  })

  it('rejects a tampered digest', () => {
    const document = crossPlatformEvidence()
    const result = validateCrossPlatformEvidence(
      { ...document, digest: sha('tampered') },
      { commit: CORE },
    )
    expect(result.errors).toContain(
      'cross-platform digest does not match the document contents',
    )
  })

  it('rejects a NOT_RUN platform and a missing required test', () => {
    const document = crossPlatformEvidence()
    const platforms = document.platforms as Record<string, unknown>
    const win32 = platforms.win32 as Record<string, unknown>
    const next = {
      ...document,
      platforms: {
        ...platforms,
        win32: {
          ...win32,
          status: 'NOT_RUN',
          tested: ['build'],
          jobs: (win32.jobs as Array<Record<string, unknown>>).map(job => ({
            ...job,
            tested: ['build'],
          })),
        },
      },
    }
    const result = validateCrossPlatformEvidence(
      { ...next, digest: crossPlatformDigest({ ...next, digest: undefined }) },
      { commit: CORE },
    )
    expect(result.errors).toContain('cross-platform win32 status must be PASS')
    expect(result.errors).toContain(
      'cross-platform win32 is missing the typecheck test',
    )
  })

  it('rejects a document bound to another commit', () => {
    const result = validateCrossPlatformEvidence(crossPlatformEvidence(), {
      commit: 'c'.repeat(40),
    })
    expect(result.errors).toContain(
      'cross-platform commit does not match the Core commit',
    )
  })

  it('rejects a stale document', () => {
    const document = crossPlatformEvidence()
    const platforms = document.platforms as Record<string, unknown>
    const linux = platforms.linux as Record<string, unknown>
    const next = {
      ...document,
      platforms: {
        ...platforms,
        linux: {
          ...linux,
          completedAt: new Date(
            Date.now() - 30 * 24 * 60 * 60 * 1000,
          ).toISOString(),
        },
      },
    }
    const result = validateCrossPlatformEvidence(
      { ...next, digest: crossPlatformDigest({ ...next, digest: undefined }) },
      { commit: CORE },
    )
    expect(result.errors).toContain('cross-platform linux evidence is stale')
  })
})

describe('digest helpers', () => {
  it('is independent of object key order', () => {
    expect(digestValue({ a: 1, b: { c: 2, d: 3 } })).toBe(
      digestValue({ b: { d: 3, c: 2 }, a: 1 }),
    )
  })

  it('excludes the digest field itself', () => {
    const document = crossPlatformEvidence()
    expect(crossPlatformDigest(document)).toBe(document.digest)
    expect(
      crossPlatformDigest({ ...document, digest: 'sha256:whatever' }),
    ).toBe(document.digest)
  })
})
