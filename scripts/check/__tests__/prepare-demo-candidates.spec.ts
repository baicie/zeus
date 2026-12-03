import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
  parsePnpmPackOutput,
  portableArchivePath,
  sha256File,
  validatePackedManifest,
} from '../../release/pack-workspace-candidate'
import {
  assertDemoCandidateVersions,
  buildDemoCandidateDocument,
  demoCandidatePackageNames,
} from '../prepare-demo-candidates'

const temporaryDirectories: string[] = []

function temporaryDirectory(): string {
  const directory = fs.mkdtempSync(
    path.join(os.tmpdir(), 'zeus-demo-candidate-'),
  )
  temporaryDirectories.push(directory)
  return directory
}

afterEach(() => {
  for (const directory of temporaryDirectories.splice(0)) {
    fs.rmSync(directory, { recursive: true, force: true })
  }
})

describe('Demo Core package profile', () => {
  it('keeps only the Linux x64 native package and adds Demo consumers', () => {
    const names = demoCandidatePackageNames()
    const native = names.filter(name =>
      name.startsWith('@zeus-js/compiler-native-'),
    )

    expect(native).toEqual(['@zeus-js/compiler-native-linux-x64-gnu'])
    expect(names).toContain('@zeus-js/compiler-native')
    expect(names).toContain('@zeus-js/vite-plugin')
    expect(names).toContain('@zeus-js/compiler-wasm')
    expect(names).toContain('@zeus-js/devtools-consumer')
    expect(new Set(names).size).toBe(names.length)
  })

  it('allows independent versions but requires the fixed group to match Core', () => {
    const names = demoCandidatePackageNames()
    const versions = new Map(names.map(name => [name, '0.2.0-rc.9']))
    versions.set('@zeus-js/vite-plugin', '0.0.6')
    versions.set('@zeus-js/compiler-wasm', '0.1.1-beta.20')
    versions.set('@zeus-js/devtools-consumer', '0.1.1-beta.15')

    expect(() =>
      assertDemoCandidateVersions(names, versions, '0.2.0-rc.9'),
    ).not.toThrow()

    versions.set('@zeus-js/zeus', '0.2.0-rc.8')
    expect(() =>
      assertDemoCandidateVersions(names, versions, '0.2.0-rc.9'),
    ).toThrow(/@zeus-js\/zeus version 0\.2\.0-rc\.8/)

    versions.delete('@zeus-js/zeus')
    expect(() =>
      assertDemoCandidateVersions(names, versions, '0.2.0-rc.9'),
    ).toThrow(/missing/)
  })
})

describe('portable manifest', () => {
  it('sorts packages and records relative archives with digests', () => {
    const base = temporaryDirectory()
    const digestA = 'a'.repeat(64)
    const digestB = 'b'.repeat(64)
    const input = {
      base,
      sourceCommit: 'c'.repeat(40),
      coreVersion: '0.2.0-rc.9',
      toolchain: { node: 'v24.16.0', pnpm: '10.33.4', rust: '1.95.0' },
      packages: [
        {
          name: '@zeus-js/zeus',
          version: '0.2.0-rc.9',
          file: path.join(base, 'archives', 'zeus.tgz'),
          sha256: digestB,
        },
        {
          name: '@zeus-js/compiler-wasm',
          version: '0.1.1-beta.20',
          file: path.join(base, 'archives', 'wasm.tgz'),
          sha256: digestA,
        },
      ],
    }

    const first = buildDemoCandidateDocument(input)
    const second = buildDemoCandidateDocument({
      ...input,
      packages: [...input.packages].reverse(),
    })

    expect(first).toEqual(second)
    expect(first.packages.map(entry => entry.name)).toEqual([
      '@zeus-js/compiler-wasm',
      '@zeus-js/zeus',
    ])
    expect(first.packages[0]?.file).toBe('archives/wasm.tgz')
    expect(first.packages[0]?.sha256).toBe(digestA)
    expect(first.packages[0]?.repository).toBe('baicie/zeus')
    expect(first.packages[0]?.commit).toBe(input.sourceCommit)
  })

  it('refuses an archive outside the artifact root and an empty digest', () => {
    const base = temporaryDirectory()
    expect(() =>
      portableArchivePath(path.join(base, '..', 'outside.tgz'), base),
    ).toThrow(/outside/)
    expect(() =>
      buildDemoCandidateDocument({
        base,
        sourceCommit: 'c'.repeat(40),
        coreVersion: '0.2.0-rc.9',
        toolchain: { node: 'v24.16.0', pnpm: '10.33.4', rust: '1.95.0' },
        packages: [
          {
            name: '@zeus-js/zeus',
            version: '0.2.0-rc.9',
            file: path.join(base, 'archives', 'zeus.tgz'),
            sha256: '',
          },
        ],
      }),
    ).toThrow(/sha256/)
  })

  it('hashes the actual bytes that will be installed', () => {
    const base = temporaryDirectory()
    const file = path.join(base, 'candidate.tgz')
    fs.writeFileSync(file, 'candidate bytes')
    expect(sha256File(file)).toBe(
      '732d058fadd90c70f22429227ab5d9c74919217099efe737aa46835ce3a60856',
    )
  })
})

describe('packed tarball validation', () => {
  const manifest = {
    name: '@zeus-js/compiler-wasm',
    version: '0.1.1-beta.20',
    exports: {
      '.': { default: './index.js' },
      './zeus-compiler.wasm': './zeus-compiler.wasm',
    },
    dependencies: { example: '1.0.0' },
  }

  it('checks required files, exports and required dependencies', () => {
    expect(() =>
      validatePackedManifest(manifest, {
        name: '@zeus-js/compiler-wasm',
        version: '0.1.1-beta.20',
        files: new Set(['index.js', 'zeus-compiler.wasm']),
        requiredFiles: ['zeus-compiler.wasm'],
      }),
    ).not.toThrow()
  })

  it('fails when a required file is absent from the tarball', () => {
    expect(() =>
      validatePackedManifest(manifest, {
        name: '@zeus-js/compiler-wasm',
        version: '0.1.1-beta.20',
        files: new Set(['index.js']),
        requiredFiles: ['zeus-compiler.wasm'],
      }),
    ).toThrow(/missing zeus-compiler\.wasm/)
  })

  it('fails on workspace protocol, missing export and missing dependency', () => {
    expect(() =>
      validatePackedManifest(
        {
          ...manifest,
          dependencies: { example: 'workspace:*' },
        },
        {
          name: '@zeus-js/compiler-wasm',
          version: '0.1.1-beta.20',
          files: new Set(['index.js', 'zeus-compiler.wasm']),
        },
      ),
    ).toThrow(/workspace:/)

    expect(() =>
      validatePackedManifest(manifest, {
        name: '@zeus-js/compiler-wasm',
        version: '0.1.1-beta.20',
        files: new Set(['zeus-compiler.wasm']),
      }),
    ).toThrow(/exports missing index\.js/)

    expect(() =>
      validatePackedManifest(manifest, {
        name: '@zeus-js/compiler-wasm',
        version: '0.1.1-beta.20',
        files: new Set(['index.js', 'zeus-compiler.wasm']),
        requiredDependencies: ['@zeus-js/compiler-native'],
      }),
    ).toThrow(/missing dependency @zeus-js\/compiler-native/)
  })
})

describe('pnpm pack output', () => {
  it('ignores lifecycle banners printed before the JSON result', () => {
    const result = parsePnpmPackOutput(`
> @zeus-js/compiler-wasm@0.1.1-beta.20 prepack /workspace/packages/compiler/compiler-wasm
> node scripts/build.mjs

{
  "name": "@zeus-js/compiler-wasm",
  "version": "0.1.1-beta.20",
  "filename": "/tmp/zeus-js-compiler-wasm-0.1.1-beta.20.tgz",
  "files": [{ "path": "index.js" }]
}
`)

    expect(result.name).toBe('@zeus-js/compiler-wasm')
    expect(result.version).toBe('0.1.1-beta.20')
    expect(result.filename).toBe('/tmp/zeus-js-compiler-wasm-0.1.1-beta.20.tgz')
  })

  it('rejects output without a pack result', () => {
    expect(() => parsePnpmPackOutput('> prepack\nno result\n')).toThrow(
      /did not print a JSON result/,
    )
  })
})
