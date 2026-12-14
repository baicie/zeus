import { execFile } from 'node:child_process'

import { describe, expect, it, vi } from 'vitest'

import {
  RC9_EVIDENCE_SCHEMA,
  classifyRegistry,
  probeRegistry,
  reduceEvidence,
  validateEvidenceRecord,
  type EvidenceRecord,
} from '../rc9-evidence-reducer'

vi.mock('node:child_process', () => ({ execFile: vi.fn() }))

const SHA = '1'.repeat(40)

function record(overrides: Partial<EvidenceRecord> = {}): EvidenceRecord {
  return {
    schema: RC9_EVIDENCE_SCHEMA,
    id: 'G1',
    gate: 'G1',
    scenario: 'core audit',
    verdict: 'PASS',
    sourceCommit: SHA,
    testedTree: SHA,
    platform: 'node',
    runId: 'run-1',
    attempt: 1,
    assertions: [{ id: 'audit-high-zero', required: true, passed: true }],
    notes: [],
    ...overrides,
  }
}

describe('evidence validation', () => {
  it('accepts a complete record', () => {
    expect(validateEvidenceRecord(record()).ok).toBe(true)
  })

  it('rejects a short source commit and an empty assertion list', () => {
    const result = validateEvidenceRecord(
      record({ sourceCommit: 'abc', assertions: [] }),
    )
    expect(result.ok).toBe(false)
    if (!result.ok) {
      expect(result.problems.join(' ')).toMatch(/sourceCommit/)
      expect(result.problems.join(' ')).toMatch(/assertions/)
    }
  })
})

describe('the reducer is fail-closed', () => {
  it('returns NOT_RUN when a required record is missing', () => {
    const result = reduceEvidence([record()], ['G1', 'G4'])
    expect(result.verdict).toBe('NOT_RUN')
    expect(result.status).toBe('NO_GO')
    expect(result.blockers.join(' ')).toMatch(/missing required record G4/)
  })

  it('returns FAIL for a FAIL verdict', () => {
    const result = reduceEvidence([record({ verdict: 'FAIL' })], ['G1'])
    expect(result.verdict).toBe('FAIL')
    expect(result.status).toBe('NO_GO')
  })

  it('returns PARTIAL for a partial record, not PASS', () => {
    const result = reduceEvidence([record({ verdict: 'PARTIAL' })], ['G1'])
    expect(result.verdict).toBe('PARTIAL')
    expect(result.status).toBe('NO_GO')
  })

  it('fails when a required assertion did not pass, even if the verdict says PASS', () => {
    const result = reduceEvidence(
      [
        record({
          assertions: [
            { id: 'audit-high-zero', required: true, passed: false },
          ],
        }),
      ],
      ['G1'],
    )
    expect(result.verdict).toBe('FAIL')
    expect(result.blockers.join(' ')).toMatch(/required assertion/)
  })

  it('fails on a disqualifying note even when the verdict says PASS', () => {
    for (const note of [
      'not run: no endpoint',
      'registry state unknown',
      'secret unavailable',
      'missing screenshot',
    ]) {
      const result = reduceEvidence([record({ notes: [note] })], ['G1'])
      expect(result.verdict, note).toBe('FAIL')
    }
  })

  it('fails on a duplicate id rather than letting one copy win', () => {
    const result = reduceEvidence(
      [record(), record({ verdict: 'FAIL' })],
      ['G1'],
    )
    expect(result.verdict).toBe('FAIL')
    expect(result.blockers.join(' ')).toMatch(/duplicate id G1/)
  })

  it('fails on an invalid record instead of skipping it', () => {
    const result = reduceEvidence([record({ testedTree: 'nope' })], ['G1'])
    expect(result.verdict).toBe('FAIL')
    expect(result.status).toBe('NO_GO')
  })

  it('only returns READY when every required record is a clean PASS', () => {
    const result = reduceEvidence(
      [record(), record({ id: 'G2', gate: 'G2' })],
      ['G1', 'G2'],
    )
    expect(result.verdict).toBe('PASS')
    expect(result.status).toBe('RELEASE_READY_FOR_AUTHORIZATION')
  })
})

describe('registry classification never guesses', () => {
  const candidate = {
    name: '@zeus-js/zeus',
    version: '0.2.0-rc.9',
    integrity: 'sha512-AAA',
  }

  it('matches only the same version and integrity', () => {
    expect(
      classifyRegistry(candidate, {
        found: true,
        version: '0.2.0-rc.9',
        integrity: 'sha512-AAA',
      }),
    ).toBe('PUBLISHED_MATCH')
    expect(
      classifyRegistry(candidate, {
        found: true,
        version: '0.2.0-rc.9',
        integrity: 'sha512-BBB',
      }),
    ).toBe('PUBLISHED_MISMATCH')
    expect(
      classifyRegistry(candidate, {
        found: true,
        version: '0.2.0-rc.8',
        integrity: 'sha512-AAA',
      }),
    ).toBe('PUBLISHED_MISMATCH')
  })

  it('separates a known 404 from an unreadable registry', () => {
    expect(classifyRegistry(candidate, { found: false })).toBe('NOT_FOUND')
    expect(
      classifyRegistry(candidate, { found: false, error: 'ETIMEDOUT' }),
    ).toBe('UNKNOWN')
    expect(
      classifyRegistry(candidate, { found: true, version: '0.2.0-rc.9' }),
    ).toBe('UNKNOWN')
  })

  it.each([
    ['ETIMEDOUT', 'UNKNOWN'],
    ['E403 Forbidden', 'UNKNOWN'],
    ['E404 Not Found', 'NOT_FOUND'],
  ])('classifies npm failure %s as %s', async (message, classification) => {
    vi.mocked(execFile).mockImplementationOnce(() => {
      throw new Error(message)
    })
    expect(await probeRegistry([candidate])).toEqual([
      { artifact: candidate, classification, detail: message },
    ])
  })
})
