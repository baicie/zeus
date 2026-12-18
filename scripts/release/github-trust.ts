/**
 * GitHub Actions run metadata for CI evidence collection.
 *
 * `fetchRunSnapshot` reads one workflow run with its jobs and artifacts in a
 * single shape, so the cross-platform evidence collector can derive its
 * document from real GitHub metadata instead of hand-written strings.
 *
 * The v1 approval machinery that once shared this module — fetching a
 * `workflow_dispatch` approval run, selecting `rc-approval` artifacts and
 * verifying its attestation — was removed with `zeus.release-policy/v2`.
 * Release authorisation now comes from the tag and CI evidence via
 * `release-authorization.ts`; there is no approval artifact to fetch.
 */
import { execFileSync } from 'node:child_process'

export interface CommandResult {
  readonly status: number
  readonly stdout: string
  readonly stderr: string
}

export type CommandRunner = (
  file: string,
  args: readonly string[],
  options?: { readonly env?: NodeJS.ProcessEnv },
) => CommandResult

export const defaultCommandRunner: CommandRunner = (file, args, options) => {
  try {
    const result = execFileSync(file, [...args], {
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      ...(options?.env ? { env: options.env } : {}),
    })
    return { status: 0, stdout: result, stderr: '' }
  } catch (error) {
    const failure = error as {
      status?: number | null
      stdout?: string | Buffer
      stderr?: string | Buffer
    }
    return {
      status: typeof failure.status === 'number' ? failure.status : 1,
      stdout: String(failure.stdout ?? ''),
      stderr: String(failure.stderr ?? ''),
    }
  }
}

export interface WorkflowRunSnapshot {
  readonly run: Record<string, unknown>
  readonly jobs: readonly unknown[]
  readonly artifacts: readonly unknown[]
}

export function fetchRunSnapshot(input: {
  readonly repository: string
  readonly runId: string
  readonly run?: CommandRunner
}): { snapshot?: WorkflowRunSnapshot; errors: readonly string[] } {
  const exec = input.run ?? defaultCommandRunner
  const errors: string[] = []
  const run = ghJson(
    exec,
    ['api', `repos/${input.repository}/actions/runs/${input.runId}`],
    'workflow run',
    errors,
  )
  const jobs = ghJson(
    exec,
    ['api', `repos/${input.repository}/actions/runs/${input.runId}/jobs`],
    'workflow run jobs',
    errors,
  )
  const artifacts = ghJson(
    exec,
    ['api', `repos/${input.repository}/actions/runs/${input.runId}/artifacts`],
    'workflow run artifacts',
    errors,
  )
  if (errors.length > 0 || !run) return { errors }
  return {
    errors: [],
    snapshot: {
      run,
      jobs: Array.isArray(jobs?.jobs) ? jobs.jobs : [],
      artifacts: Array.isArray(artifacts?.artifacts) ? artifacts.artifacts : [],
    },
  }
}

function ghJson(
  exec: CommandRunner,
  args: readonly string[],
  label: string,
  errors: string[],
): Record<string, unknown> | undefined {
  const result = exec('gh', args)
  if (result.status !== 0) {
    errors.push(
      `${label} cannot be fetched: ${result.stderr.trim() || `exit ${result.status}`}`,
    )
    return undefined
  }
  try {
    const parsed = JSON.parse(result.stdout) as unknown
    if (!isRecord(parsed)) {
      errors.push(`${label} response is not a JSON object`)
      return undefined
    }
    return parsed
  } catch {
    errors.push(`${label} response is not valid JSON`)
    return undefined
  }
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
