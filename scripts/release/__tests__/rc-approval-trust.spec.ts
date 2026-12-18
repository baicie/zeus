import { describe, expect, it } from 'vitest'

import { collectCrossPlatformEvidence } from '../collect-cross-platform-evidence'
import { fetchRunSnapshot, type CommandRunner } from '../github-trust'
import { sha } from './rc-evidence-fixtures'

const CORE = 'a'.repeat(40)

function jobs() {
  return [
    {
      id: 1,
      name: 'lint-and-check',
      conclusion: 'success',
      completed_at: new Date().toISOString(),
    },
    {
      id: 2,
      name: 'packed-consumers',
      conclusion: 'success',
      completed_at: new Date().toISOString(),
    },
    {
      id: 3,
      name: 'create-zeus-candidates (ubuntu-latest, x86_64-unknown-linux-gnu)',
      conclusion: 'success',
      completed_at: new Date().toISOString(),
    },
    {
      id: 4,
      name: 'create-zeus-candidates (windows-latest, x86_64-pc-windows-msvc)',
      conclusion: 'success',
      completed_at: new Date().toISOString(),
    },
  ]
}

function artifacts() {
  return [
    {
      id: 11,
      name: 'create-zeus-candidate-ubuntu-latest',
      digest: sha('linux'),
      expired: false,
    },
    {
      id: 12,
      name: 'create-zeus-candidate-windows-latest',
      digest: sha('windows'),
      expired: false,
    },
  ]
}

function collect(
  overrides: Partial<Parameters<typeof collectCrossPlatformEvidence>[0]> = {},
) {
  return collectCrossPlatformEvidence({
    commit: CORE,
    workflow: 'CI',
    workflowPath: '.github/workflows/ci.yml',
    workflowId: '100',
    runId: '200',
    runAttempt: '1',
    event: 'push',
    jobs: jobs(),
    artifacts: artifacts(),
    ...overrides,
  })
}

describe('collectCrossPlatformEvidence', () => {
  it('builds a digest-bound document from real run metadata', () => {
    const result = collect()
    expect(result.errors).toEqual([])
    expect(result.document?.platforms.linux.tested).toContain('create-zeus')
    expect(result.document?.platforms.win32.artifacts[0]?.digest).toBe(
      sha('windows'),
    )
  })

  it('rejects a Windows job that did not run', () => {
    const result = collect({
      jobs: jobs().filter(job => job.id !== 4),
    })
    expect(result.errors).toContain(
      'cross-platform win32 is missing the create-zeus-candidates job',
    )
  })

  it('rejects a failed job conclusion', () => {
    const result = collect({
      jobs: jobs().map(job =>
        job.id === 2 ? { ...job, conclusion: 'failure' } : job,
      ),
    })
    expect(result.errors).toContain(
      'cross-platform linux packed-consumers conclusion is failure',
    )
  })

  it('rejects an artifact without a digest', () => {
    const result = collect({
      artifacts: artifacts().map(artifact =>
        artifact.id === 12 ? { ...artifact, digest: '' } : artifact,
      ),
    })
    expect(result.errors).toContain(
      'cross-platform win32 artifact create-zeus-candidate-windows-latest has no sha256 digest',
    )
  })

  it('rejects an expired artifact', () => {
    const result = collect({
      artifacts: artifacts().map(artifact =>
        artifact.id === 11 ? { ...artifact, expired: true } : artifact,
      ),
    })
    expect(result.errors).toContain(
      'cross-platform linux artifact create-zeus-candidate-ubuntu-latest has expired',
    )
  })

  it('rejects a missing required test category', () => {
    const result = collect({
      jobs: jobs()
        .map(job =>
          job.id === 1
            ? { ...job, name: 'lint-and-check', conclusion: 'success' }
            : job,
        )
        .filter(job => job.id !== 3 && job.id !== 4),
    })
    expect(result.errors).toContain(
      'cross-platform linux does not cover the create-zeus test',
    )
  })
})

describe('fetchRunSnapshot', () => {
  const runner =
    (responses: Record<string, unknown>): CommandRunner =>
    (_file, args) => {
      const path = args.join(' ')
      const body = responses[path]
      if (body === undefined) {
        return { status: 1, stdout: '', stderr: 'not found' }
      }
      return { status: 0, stdout: JSON.stringify(body), stderr: '' }
    }

  it('reads the run, jobs and artifacts in one snapshot', () => {
    const result = fetchRunSnapshot({
      repository: 'baicie/zeus',
      runId: '300',
      run: runner({
        'api repos/baicie/zeus/actions/runs/300': {
          id: 300,
          head_sha: CORE,
          workflow_id: 99,
        },
        'api repos/baicie/zeus/actions/runs/300/jobs': {
          jobs: [{ id: 1, name: 'lint-and-check', conclusion: 'success' }],
        },
        'api repos/baicie/zeus/actions/runs/300/artifacts': {
          artifacts: [
            {
              id: 30,
              name: 'create-zeus-candidate-ubuntu-latest',
              digest: sha('linux'),
              expired: false,
            },
          ],
        },
      }),
    })
    expect(result.errors).toEqual([])
    expect(result.snapshot?.run.head_sha).toBe(CORE)
    expect(result.snapshot?.jobs).toHaveLength(1)
    expect(result.snapshot?.artifacts).toHaveLength(1)
  })

  it('fails closed when the GitHub API is unavailable', () => {
    const result = fetchRunSnapshot({
      repository: 'baicie/zeus',
      runId: '300',
      run: runner({}),
    })
    expect(result.snapshot).toBeUndefined()
    expect(result.errors.length).toBeGreaterThan(0)
  })

  it('treats missing jobs or artifacts arrays as empty', () => {
    const result = fetchRunSnapshot({
      repository: 'baicie/zeus',
      runId: '300',
      run: runner({
        'api repos/baicie/zeus/actions/runs/300': { id: 300 },
        'api repos/baicie/zeus/actions/runs/300/jobs': {},
        'api repos/baicie/zeus/actions/runs/300/artifacts': {},
      }),
    })
    expect(result.errors).toEqual([])
    expect(result.snapshot?.jobs).toEqual([])
    expect(result.snapshot?.artifacts).toEqual([])
  })
})
