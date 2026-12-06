/**
 * The one-way RC candidate manifest: identities, bytes and protocol digests.
 *
 * ## Why one-way
 *
 * A manifest names tarballs by digest. It must not name *itself* by digest, or
 * writing the digest would change the bytes it hashes. The evidence index is the
 * place that references the manifest digest; this file only produces the input
 * for that step (design §8.1).
 *
 * ## What is checked, and what is not
 *
 * Generation hashes real files. Verification re-hashes them, so a manifest that
 * was edited after packing fails even when every field is still present. It also
 * rejects the two cross-repository confusions the design calls out: a Core
 * artifact attributed to a different commit, and a Terminal that consumed a
 * different UI commit than the one the manifest names.
 *
 * Protocol digests are only recomputed when the caller supplies the schema root.
 * Without it the format is still checked, because the UI repository may not be
 * checked out beside Core; claiming a recomputation that did not happen would be
 * worse than recording the gap.
 */
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

export const RC_CANDIDATE_SCHEMA = 'zeus.rc-candidate/v1'

/** Files whose bytes the schema digest covers, in a fixed order. */
export const SCHEMA_SNAPSHOT_FILES = [
  'agent_to_renderer.json',
  'common_types.json',
  'basic-catalog.json',
  'catalog.json',
] as const

export interface CandidateArtifactInput {
  readonly name: string
  readonly version: string
  /** Path relative to the manifest root. */
  readonly tarball: string
}

export interface CandidateSpec {
  readonly candidate: string
  readonly core: {
    readonly commit: string
    readonly version: string
    readonly artifacts: readonly CandidateArtifactInput[]
  }
  readonly ui: {
    readonly commit: string
    readonly version: string
    readonly packages: readonly CandidateArtifactInput[]
  }
  readonly terminal: {
    readonly commit: string
    readonly consumedUiCommit: string
    /** Optional lockfile path, relative to the manifest root. */
    readonly lockfile?: string
  }
  readonly protocol: {
    readonly a2uiUpstreamCommit: string
    /** Optional UI schema snapshot directory. */
    readonly schemaRoot?: string
  }
  readonly evidence: {
    readonly scenarios: readonly string[]
    /** Optional evidence index file. */
    readonly index?: string
  }
}

export interface CandidateArtifact {
  readonly name: string
  readonly version: string
  readonly tarball: string
  readonly integrity: string
  readonly sha256: string
  readonly sourceCommit: string
}

export interface RcCandidateManifest {
  readonly schema: typeof RC_CANDIDATE_SCHEMA
  readonly candidate: string
  readonly core: {
    readonly commit: string
    readonly version: string
    readonly artifacts: readonly CandidateArtifact[]
  }
  readonly ui: {
    readonly commit: string
    readonly version: string
    readonly packages: readonly CandidateArtifact[]
  }
  readonly terminal: {
    readonly commit: string
    readonly lockfileDigest: string
    readonly consumedUiCommit: string
  }
  readonly protocol: {
    readonly a2uiUpstreamCommit: string
    readonly schemaDigest: string
    readonly catalogDigest: string
  }
  readonly evidence: {
    readonly scenarios: readonly string[]
    readonly indexDigest: string
  }
}

export interface ManifestFinding {
  readonly field: string
  readonly message: string
}

export interface GenerateOptions {
  /** Directory every relative path in the spec is resolved against. */
  readonly root: string
}

const COMMIT = /^[0-9a-f]{40}$/
const SHA256 = /^[0-9a-f]{64}$/

export function sha256Hex(bytes: Uint8Array): string {
  return createHash('sha256').update(bytes).digest('hex')
}

export function integrityOf(bytes: Uint8Array): string {
  return `sha512-${createHash('sha512').update(bytes).digest('base64')}`
}

/** Sort object keys recursively so a digest does not depend on insertion order. */
export function canonicalJson(value: unknown): string {
  if (value === null || typeof value !== 'object') return JSON.stringify(value)
  if (Array.isArray(value)) return `[${value.map(canonicalJson).join(',')}]`
  const record = value as Record<string, unknown>
  const keys = Object.keys(record).sort()
  return `{${keys
    .map(key => `${JSON.stringify(key)}:${canonicalJson(record[key])}`)
    .join(',')}}`
}

export function manifestDigest(manifest: RcCandidateManifest): string {
  return sha256Hex(Buffer.from(canonicalJson(manifest), 'utf8'))
}

/**
 * The schema digest is a map from file name to file digest.
 *
 * Hashing the concatenation instead would make a rename and a content change
 * indistinguishable to a reader. The map is canonicalised, so file-system order
 * never enters the digest.
 */
export function protocolDigests(schemaRoot: string): {
  schemaDigest: string
  catalogDigest: string
} {
  const files: Record<string, string> = {}
  for (const name of SCHEMA_SNAPSHOT_FILES) {
    const file = path.join(schemaRoot, name)
    files[name] = sha256Hex(fs.readFileSync(file))
  }
  const catalog = path.join(schemaRoot, 'catalog.json')
  return {
    schemaDigest: sha256Hex(Buffer.from(canonicalJson(files), 'utf8')),
    catalogDigest: sha256Hex(fs.readFileSync(catalog)),
  }
}

export function generateManifest(
  spec: CandidateSpec,
  options: GenerateOptions,
): RcCandidateManifest {
  const root = path.resolve(options.root)
  const artifact = (
    input: CandidateArtifactInput,
    sourceCommit: string,
  ): CandidateArtifact => {
    const file = path.resolve(root, input.tarball)
    if (!fs.existsSync(file)) {
      throw new Error(`tarball does not exist: ${input.tarball}`)
    }
    const bytes = fs.readFileSync(file)
    return {
      name: input.name,
      version: input.version,
      tarball: input.tarball,
      integrity: integrityOf(bytes),
      sha256: sha256Hex(bytes),
      sourceCommit,
    }
  }

  if (!spec.terminal.lockfile) {
    throw new Error('terminal.lockfile is required to compute lockfileDigest')
  }
  const lockfile = path.resolve(root, spec.terminal.lockfile)
  if (!fs.existsSync(lockfile)) {
    throw new Error(`lockfile does not exist: ${spec.terminal.lockfile}`)
  }

  const protocol = spec.protocol.schemaRoot
    ? protocolDigests(path.resolve(root, spec.protocol.schemaRoot))
    : { schemaDigest: '', catalogDigest: '' }
  const evidenceIndex = spec.evidence.index
  const indexFile = evidenceIndex ? path.resolve(root, evidenceIndex) : null
  if (indexFile !== null && !fs.existsSync(indexFile)) {
    throw new Error(`evidence index does not exist: ${evidenceIndex}`)
  }

  return {
    schema: RC_CANDIDATE_SCHEMA,
    candidate: spec.candidate,
    core: {
      commit: spec.core.commit,
      version: spec.core.version,
      artifacts: spec.core.artifacts.map(item =>
        artifact(item, spec.core.commit),
      ),
    },
    ui: {
      commit: spec.ui.commit,
      version: spec.ui.version,
      packages: spec.ui.packages.map(item => artifact(item, spec.ui.commit)),
    },
    terminal: {
      commit: spec.terminal.commit,
      lockfileDigest: sha256Hex(fs.readFileSync(lockfile)),
      consumedUiCommit: spec.terminal.consumedUiCommit,
    },
    protocol: {
      a2uiUpstreamCommit: spec.protocol.a2uiUpstreamCommit,
      schemaDigest: protocol.schemaDigest,
      catalogDigest: protocol.catalogDigest,
    },
    evidence: {
      scenarios: [...spec.evidence.scenarios],
      indexDigest: indexFile ? sha256Hex(fs.readFileSync(indexFile)) : '',
    },
  }
}

export interface VerifyOptions {
  readonly root: string
  /** Recompute protocol digests from this schema snapshot directory. */
  readonly schemaRoot?: string
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function stringField(
  record: Record<string, unknown>,
  key: string,
  field: string,
  findings: ManifestFinding[],
): string | null {
  const value = record[key]
  if (typeof value !== 'string' || value === '') {
    findings.push({
      field: `${field}.${key}`,
      message: 'must be a non-empty string',
    })
    return null
  }
  return value
}

function artifactFindings(
  value: unknown,
  field: string,
  sourceCommit: string,
  root: string,
  findings: ManifestFinding[],
): void {
  if (!Array.isArray(value) || value.length === 0) {
    findings.push({ field, message: 'must be a non-empty array' })
    return
  }
  value.forEach((entry, index) => {
    const at = `${field}[${index}]`
    if (!isRecord(entry)) {
      findings.push({ field: at, message: 'must be an object' })
      return
    }
    const name = stringField(entry, 'name', at, findings)
    stringField(entry, 'version', at, findings)
    const tarball = stringField(entry, 'tarball', at, findings)
    const integrity = stringField(entry, 'integrity', at, findings)
    const sha256 = stringField(entry, 'sha256', at, findings)
    const declaredSource = stringField(entry, 'sourceCommit', at, findings)
    if (declaredSource !== null && declaredSource !== sourceCommit) {
      findings.push({
        field: `${at}.sourceCommit`,
        message: `must equal the repository commit ${sourceCommit}`,
      })
    }
    if (sha256 !== null && !SHA256.test(sha256)) {
      findings.push({
        field: `${at}.sha256`,
        message: 'must be a sha256 hex digest',
      })
    }
    if (integrity !== null && !integrity.startsWith('sha512-')) {
      findings.push({
        field: `${at}.integrity`,
        message: 'must be an npm sha512 integrity',
      })
    }
    if (tarball === null) return
    const file = path.resolve(root, tarball)
    if (!fs.existsSync(file)) {
      findings.push({
        field: `${at}.tarball`,
        message: `does not exist: ${tarball}`,
      })
      return
    }
    const bytes = fs.readFileSync(file)
    if (sha256 !== null && sha256 !== sha256Hex(bytes)) {
      findings.push({
        field: `${at}.sha256`,
        message: `does not match ${name ?? tarball}`,
      })
    }
    if (integrity !== null && integrity !== integrityOf(bytes)) {
      findings.push({
        field: `${at}.integrity`,
        message: `does not match ${name ?? tarball}`,
      })
    }
  })
}

export function verifyManifest(
  manifest: unknown,
  options: VerifyOptions,
): ManifestFinding[] {
  const findings: ManifestFinding[] = []
  if (!isRecord(manifest)) {
    return [{ field: 'manifest', message: 'must be an object' }]
  }
  if (manifest.schema !== RC_CANDIDATE_SCHEMA) {
    findings.push({
      field: 'schema',
      message: `must be ${RC_CANDIDATE_SCHEMA}`,
    })
  }
  stringField(manifest, 'candidate', 'manifest', findings)

  const checkRepo = (key: 'core' | 'ui' | 'terminal') => {
    const value = manifest[key]
    if (!isRecord(value)) {
      findings.push({ field: key, message: 'must be an object' })
      return null
    }
    const commit = stringField(value, 'commit', key, findings)
    if (commit !== null && !COMMIT.test(commit)) {
      findings.push({
        field: `${key}.commit`,
        message: 'must be a full git sha',
      })
    }
    return value
  }

  const core = checkRepo('core')
  const ui = checkRepo('ui')
  const terminal = checkRepo('terminal')
  const root = path.resolve(options.root)

  if (core) {
    stringField(core, 'version', 'core', findings)
    artifactFindings(
      core.artifacts,
      'core.artifacts',
      typeof core.commit === 'string' ? core.commit : '',
      root,
      findings,
    )
  }
  if (ui) {
    stringField(ui, 'version', 'ui', findings)
    artifactFindings(
      ui.packages,
      'ui.packages',
      typeof ui.commit === 'string' ? ui.commit : '',
      root,
      findings,
    )
  }
  if (terminal) {
    const lockfileDigest = stringField(
      terminal,
      'lockfileDigest',
      'terminal',
      findings,
    )
    if (lockfileDigest !== null && !SHA256.test(lockfileDigest)) {
      findings.push({
        field: 'terminal.lockfileDigest',
        message: 'must be a sha256 hex digest',
      })
    }
    const consumed = stringField(
      terminal,
      'consumedUiCommit',
      'terminal',
      findings,
    )
    if (consumed !== null && !COMMIT.test(consumed)) {
      findings.push({
        field: 'terminal.consumedUiCommit',
        message: 'must be a full git sha',
      })
    }
    if (
      consumed !== null &&
      ui &&
      typeof ui.commit === 'string' &&
      consumed !== ui.commit
    ) {
      findings.push({
        field: 'terminal.consumedUiCommit',
        message: `must equal ui.commit (${ui.commit})`,
      })
    }
  }

  const protocol = manifest.protocol
  if (!isRecord(protocol)) {
    findings.push({ field: 'protocol', message: 'must be an object' })
  } else {
    const upstream = stringField(
      protocol,
      'a2uiUpstreamCommit',
      'protocol',
      findings,
    )
    if (upstream !== null && !COMMIT.test(upstream)) {
      findings.push({
        field: 'protocol.a2uiUpstreamCommit',
        message: 'must be a full git sha',
      })
    }
    const schemaDigest = stringField(
      protocol,
      'schemaDigest',
      'protocol',
      findings,
    )
    const catalogDigest = stringField(
      protocol,
      'catalogDigest',
      'protocol',
      findings,
    )
    for (const [key, value] of [
      ['schemaDigest', schemaDigest],
      ['catalogDigest', catalogDigest],
    ] as const) {
      if (value !== null && !SHA256.test(value)) {
        findings.push({
          field: `protocol.${key}`,
          message: 'must be a sha256 hex digest',
        })
      }
    }
    if (options.schemaRoot) {
      const expected = protocolDigests(path.resolve(options.schemaRoot))
      if (schemaDigest !== null && schemaDigest !== expected.schemaDigest) {
        findings.push({
          field: 'protocol.schemaDigest',
          message: 'does not match the supplied schema snapshot',
        })
      }
      if (catalogDigest !== null && catalogDigest !== expected.catalogDigest) {
        findings.push({
          field: 'protocol.catalogDigest',
          message: 'does not match the supplied catalog',
        })
      }
    }
  }

  const evidence = manifest.evidence
  if (!isRecord(evidence)) {
    findings.push({ field: 'evidence', message: 'must be an object' })
  } else {
    if (
      !Array.isArray(evidence.scenarios) ||
      evidence.scenarios.length === 0 ||
      evidence.scenarios.some(item => typeof item !== 'string' || item === '')
    ) {
      findings.push({
        field: 'evidence.scenarios',
        message: 'must be a non-empty array of scenario ids',
      })
    }
    const indexDigest = stringField(
      evidence,
      'indexDigest',
      'evidence',
      findings,
    )
    if (indexDigest !== null && !SHA256.test(indexDigest)) {
      findings.push({
        field: 'evidence.indexDigest',
        message: 'must be a sha256 hex digest',
      })
    }
  }

  return findings
}

export function formatFindings(findings: readonly ManifestFinding[]): string {
  return findings.map(item => `${item.field}: ${item.message}`).join('\n')
}

async function main(): Promise<void> {
  const { values, positionals } = parseArgs({
    allowPositionals: true,
    options: {
      spec: { type: 'string' },
      manifest: { type: 'string' },
      root: { type: 'string', default: '.' },
      out: { type: 'string' },
      'schema-root': { type: 'string' },
    },
  })
  const command = positionals[0]
  if (command === 'generate') {
    if (!values.spec) throw new Error('generate needs --spec <json>')
    const spec = JSON.parse(
      fs.readFileSync(path.resolve(values.root, values.spec), 'utf8'),
    ) as CandidateSpec
    const manifest = generateManifest(spec, { root: values.root })
    const findings = verifyManifest(manifest, {
      root: values.root,
      schemaRoot: values['schema-root']
        ? path.resolve(values.root, values['schema-root'])
        : undefined,
    })
    if (findings.length > 0) {
      throw new Error(
        `generated manifest is invalid:\n${formatFindings(findings)}`,
      )
    }
    const output = values.out ?? `temp/${spec.candidate}.json`
    fs.mkdirSync(path.dirname(path.resolve(output)), { recursive: true })
    fs.writeFileSync(
      path.resolve(output),
      `${JSON.stringify(manifest, null, 2)}\n`,
    )
    console.log(`wrote ${output}`)
    console.log(`manifest digest: ${manifestDigest(manifest)}`)
    return
  }
  if (command === 'verify') {
    if (!values.manifest) throw new Error('verify needs --manifest <json>')
    const manifest = JSON.parse(
      fs.readFileSync(path.resolve(values.root, values.manifest), 'utf8'),
    )
    const findings = verifyManifest(manifest, {
      root: values.root,
      schemaRoot: values['schema-root']
        ? path.resolve(values.root, values['schema-root'])
        : undefined,
    })
    if (findings.length > 0) {
      console.error(formatFindings(findings))
      process.exit(1)
    }
    console.log(
      `manifest verified; digest ${manifestDigest(manifest as RcCandidateManifest)}`,
    )
    return
  }
  throw new Error('usage: rc-candidate-manifest <generate|verify> [options]')
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  await main()
}
