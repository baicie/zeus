/**
 * The candidate manifest is an input to evidence and rollback, so its tests are
 * about the ways it can be *nearly* right: a field present but empty, a digest
 * that matches itself and not the file, and a Terminal that consumed a different
 * UI commit than the one recorded.
 */
import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
  RC_CANDIDATE_SCHEMA,
  SCHEMA_SNAPSHOT_FILES,
  canonicalJson,
  generateManifest,
  manifestDigest,
  protocolDigests,
  verifyManifest,
  type CandidateSpec,
  type RcCandidateManifest,
} from '../rc-candidate-manifest'

const CORE = '1'.repeat(40)
const UI = '2'.repeat(40)
const TERMINAL = '3'.repeat(40)
const UPSTREAM = '07cedd297cea06a0c0a6ce29469e222b893884c9'

const directories: string[] = []

function fixture() {
  const root = mkdtempSync(path.join(os.tmpdir(), 'zeus-rc-candidate-'))
  directories.push(root)
  mkdirSync(path.join(root, 'tarballs'), { recursive: true })
  mkdirSync(path.join(root, 'schema'), { recursive: true })
  mkdirSync(path.join(root, 'evidence'), { recursive: true })
  writeFileSync(path.join(root, 'tarballs/core.tgz'), 'core-bytes')
  writeFileSync(path.join(root, 'tarballs/ui.tgz'), 'ui-bytes')
  writeFileSync(path.join(root, 'pnpm-lock.yaml'), 'lockfile-v1\n')
  writeFileSync(path.join(root, 'evidence/index.json'), '{"scenarios":[]}')
  for (const name of SCHEMA_SNAPSHOT_FILES) {
    writeFileSync(
      path.join(root, 'schema', name),
      `{"file":${JSON.stringify(name)}}`,
    )
  }
  return root
}

function spec(): CandidateSpec {
  return {
    candidate: 'rc-2026-12-06-test',
    core: {
      commit: CORE,
      version: '0.2.0-rc.9',
      artifacts: [
        {
          name: '@zeus-js/zeus',
          version: '0.2.0-rc.9',
          tarball: 'tarballs/core.tgz',
        },
      ],
    },
    ui: {
      commit: UI,
      version: '0.2.0-rc.8',
      packages: [
        {
          name: '@zeus-web/genui',
          version: '0.2.0-rc.8',
          tarball: 'tarballs/ui.tgz',
        },
      ],
    },
    terminal: {
      commit: TERMINAL,
      consumedUiCommit: UI,
      lockfile: 'pnpm-lock.yaml',
    },
    protocol: {
      a2uiUpstreamCommit: UPSTREAM,
      schemaRoot: 'schema',
    },
    evidence: {
      scenarios: ['L01', 'O01'],
      index: 'evidence/index.json',
    },
  }
}

function generated(): { manifest: RcCandidateManifest; root: string } {
  const root = fixture()
  return { manifest: generateManifest(spec(), { root }), root }
}

afterEach(() => {
  while (directories.length > 0) {
    rmSync(directories.pop() as string, { recursive: true, force: true })
  }
})

describe('generation', () => {
  it('hashes the real bytes and binds each artifact to its repository commit', () => {
    const { manifest, root } = generated()
    expect(manifest.schema).toBe(RC_CANDIDATE_SCHEMA)
    expect(manifest.core.artifacts[0]?.sourceCommit).toBe(CORE)
    expect(manifest.ui.packages[0]?.sourceCommit).toBe(UI)
    expect(manifest.core.artifacts[0]?.integrity).toMatch(/^sha512-/)
    expect(manifest.core.artifacts[0]?.sha256).toMatch(/^[0-9a-f]{64}$/)
    expect(manifest.terminal.lockfileDigest).toMatch(/^[0-9a-f]{64}$/)
    expect(manifest.evidence.indexDigest).toMatch(/^[0-9a-f]{64}$/)
    expect(verifyManifest(manifest, { root })).toEqual([])
  })

  it('recomputes the protocol digests from the snapshot that is present', () => {
    const { manifest, root } = generated()
    const expected = protocolDigests(path.join(root, 'schema'))
    expect(manifest.protocol.schemaDigest).toBe(expected.schemaDigest)
    expect(manifest.protocol.catalogDigest).toBe(expected.catalogDigest)
    expect(
      verifyManifest(manifest, { root, schemaRoot: path.join(root, 'schema') }),
    ).toEqual([])
  })

  it('does not put its own digest into its own bytes', () => {
    const { manifest } = generated()
    const before = manifestDigest(manifest)
    const clone = JSON.parse(JSON.stringify(manifest))
    expect(manifestDigest(clone)).toBe(before)
    expect(canonicalJson({ b: 1, a: 2 })).toBe(canonicalJson({ a: 2, b: 1 }))
  })
})

describe('verification', () => {
  it('names a missing required field', () => {
    const { manifest, root } = generated()
    delete (manifest.core as { version?: string }).version
    expect(
      verifyManifest(manifest, { root }).map(item => item.field),
    ).toContain('core.version')
  })

  it('rejects a digest that no longer matches the tarball', () => {
    const { manifest, root } = generated()
    writeFileSync(path.join(root, 'tarballs/core.tgz'), 'replaced')
    const findings = verifyManifest(manifest, { root })
    expect(findings.map(item => item.field)).toEqual(
      expect.arrayContaining([
        'core.artifacts[0].sha256',
        'core.artifacts[0].integrity',
      ]),
    )
  })

  it('rejects a Terminal that consumed a different UI commit', () => {
    const { manifest, root } = generated()
    const edited = {
      ...manifest,
      terminal: { ...manifest.terminal, consumedUiCommit: '4'.repeat(40) },
    }
    expect(verifyManifest(edited, { root })).toEqual([
      {
        field: 'terminal.consumedUiCommit',
        message: `must equal ui.commit (${UI})`,
      },
    ])
  })

  it('rejects a missing artifact instead of trusting its recorded digest', () => {
    const { manifest, root } = generated()
    rmSync(path.join(root, 'tarballs/ui.tgz'))
    expect(verifyManifest(manifest, { root })).toEqual([
      {
        field: 'ui.packages[0].tarball',
        message: 'does not exist: tarballs/ui.tgz',
      },
    ])
  })

  it('rejects a Core artifact attributed to another commit', () => {
    const { manifest, root } = generated()
    ;(manifest.core.artifacts[0] as { sourceCommit: string }).sourceCommit =
      '5'.repeat(40)
    expect(
      verifyManifest(manifest, { root }).map(item => item.field),
    ).toContain('core.artifacts[0].sourceCommit')
  })

  it('rejects a protocol digest that disagrees with the supplied snapshot', () => {
    const { manifest, root } = generated()
    writeFileSync(path.join(root, 'schema/catalog.json'), '{"changed":true}')
    const findings = verifyManifest(manifest, {
      root,
      schemaRoot: path.join(root, 'schema'),
    })
    expect(findings.map(item => item.field)).toEqual(
      expect.arrayContaining([
        'protocol.schemaDigest',
        'protocol.catalogDigest',
      ]),
    )
  })
})

describe('generation refuses inputs it cannot attest', () => {
  it('fails when a named tarball does not exist', () => {
    const root = fixture()
    const input = spec()
    const edited = {
      ...input,
      ui: {
        ...input.ui,
        packages: [
          {
            name: '@zeus-web/genui',
            version: '0.2.0-rc.8',
            tarball: 'tarballs/none.tgz',
          },
        ],
      },
    }
    expect(() => generateManifest(edited, { root })).toThrow(
      'tarball does not exist: tarballs/none.tgz',
    )
  })

  it('fails when the terminal lockfile is absent', () => {
    const root = fixture()
    expect(() =>
      generateManifest(
        {
          ...spec(),
          terminal: { commit: TERMINAL, consumedUiCommit: UI },
        },
        { root },
      ),
    ).toThrow('terminal.lockfile is required')
  })
})
