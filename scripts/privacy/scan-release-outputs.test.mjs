import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { test } from 'node:test'

import {
  integrity,
  runMode,
  sha256,
  verifyPublishedArtifacts,
} from './scan-release-outputs.mjs'

const scanner = path.resolve(import.meta.dirname, 'check-artifacts.mjs')

function makeRoot(t) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zeus-privacy-outputs-'))
  t.after(() => fs.rmSync(root, { recursive: true, force: true }))
  execFileSync('git', ['init', '-q'], { cwd: root, stdio: 'pipe' })
  return root
}

function write(root, relative, content) {
  const abs = path.join(root, relative)
  fs.mkdirSync(path.dirname(abs), { recursive: true })
  fs.writeFileSync(
    abs,
    typeof content === 'string'
      ? content
      : `${JSON.stringify(content, null, 2)}\n`,
  )
  return abs
}

function writePackage(
  root,
  domain,
  directory,
  { name, version = '1.0.0', prepack = false },
) {
  const manifest = { name, version, files: ['dist'] }
  if (prepack) {
    manifest.scripts = {
      prepack:
        "node -e \"require('fs').writeFileSync('dist/prepack.txt','from-prepack')\"",
    }
  }
  write(
    root,
    path.join('packages', domain, directory, 'dist', 'index.js'),
    'export const value = 1\n',
  )
  write(
    root,
    path.join('packages', domain, directory, 'package.json'),
    manifest,
  )
  return path.join(root, 'packages', domain, directory)
}

function writeFixedConfig(root, names) {
  write(
    root,
    'scripts/release.config.ts',
    `export const zeusFixedPackages = ${JSON.stringify(names)}\n`,
  )
}

function tarballEntries(tarball) {
  return execFileSync('tar', ['-tzf', tarball], { encoding: 'utf8' }).split(
    '\n',
  )
}

function packTarball(root, packageDir, destinationRel) {
  const destination = path.join(root, destinationRel)
  fs.mkdirSync(destination, { recursive: true })
  execFileSync('pnpm', ['pack', '--pack-destination', destination], {
    cwd: packageDir,
    stdio: 'pipe',
  })
  const created = fs
    .readdirSync(destination)
    .filter(file => file.endsWith('.tgz'))
  assert.equal(created.length, 1)
  return path.join(destination, created[0])
}

function makeCoreFixture(t) {
  const root = makeRoot(t)
  const packageDir = writePackage(root, 'core', 'demo', {
    name: '@zeus-js/demo',
    version: '2.0.0',
  })
  const tarball = packTarball(
    root,
    packageDir,
    'temp/create-zeus-candidate/archives',
  )
  const digest = sha256(fs.readFileSync(tarball))
  write(root, 'temp/create-zeus-candidate/prepare.json', {
    archives: path.join(root, 'temp/create-zeus-candidate/archives'),
    packages: [
      {
        name: '@zeus-js/demo',
        version: '2.0.0',
        file: path.basename(tarball),
        sha256: digest,
      },
    ],
  })
  write(root, 'temp/create-zeus-candidate/candidates.json', {
    packages: [
      {
        name: '@zeus-js/demo',
        version: '2.0.0',
        file: tarball,
        sha256: digest,
      },
    ],
  })
  write(root, 'temp/create-zeus-candidate/report.json', { ok: true })
  for (const relative of [
    'temp/release/tarballs.json',
    'temp/release/ui-pairing.json',
    'temp/release/release-authorization.json',
    'temp/sbom/zeus.cdx.json',
  ]) {
    write(root, relative, { ok: true })
  }
  return { root, tarball }
}

function makeBootstrapFixture(t) {
  const root = makeRoot(t)
  const names = ['@zeus-js/alpha', '@zeus-js/beta']
  writeFixedConfig(root, names)
  writePackage(root, 'core', 'alpha', { name: names[0], prepack: true })
  writePackage(root, 'core', 'beta', { name: names[1], prepack: true })
  for (const relative of [
    'temp/release/tarballs.json',
    'temp/release/ui-pairing.json',
    'temp/release/release-authorization.json',
    'temp/sbom/zeus.cdx.json',
  ]) {
    write(root, relative, { ok: true })
  }
  return { root }
}

test('core 模式校验 prepare.json 摘要并用 --expect/--record 记录扫描清单', t => {
  const { root, tarball } = makeCoreFixture(t)
  const result = runMode('core', [], { root, scanner })

  assert.equal(
    result.manifestPath,
    'temp/privacy-release-outputs/core/publish-manifest.json',
  )
  const expected = JSON.parse(
    fs.readFileSync(path.join(root, result.expectedManifestPath), 'utf8'),
  )
  const record = JSON.parse(
    fs.readFileSync(path.join(root, result.recordManifestPath), 'utf8'),
  )
  assert.equal(Object.keys(expected.files).length, 8)
  assert.equal(record.files.length, 8)
  for (const entry of record.files) {
    assert.equal(expected.files[entry.path], entry.sha256)
  }
  assert.equal(result.manifest.artifacts.length, 1)
  const artifact = result.manifest.artifacts[0]
  assert.equal(
    artifact.tarball.replaceAll(path.sep, '/'),
    path.relative(root, tarball).replaceAll(path.sep, '/'),
  )
  assert.equal(artifact.sha256, sha256(fs.readFileSync(tarball)))
  assert.equal(artifact.integrity, integrity(fs.readFileSync(tarball)))
  assert.equal(
    result.manifest.recordManifest,
    'temp/privacy-release-outputs/core/record.json',
  )
})

test('core 模式拒绝 prepare.json sha256 与 tarball 不一致', t => {
  const { root } = makeCoreFixture(t)
  const preparePath = path.join(root, 'temp/create-zeus-candidate/prepare.json')
  const prepare = JSON.parse(fs.readFileSync(preparePath, 'utf8'))
  prepare.packages[0].sha256 = '0'.repeat(64)
  fs.writeFileSync(preparePath, `${JSON.stringify(prepare, null, 2)}\n`)

  assert.throws(
    () => runMode('core', [], { root, scanner }),
    /摘要与 prepare\.json 不一致/,
  )
})

test('缺件、未知模式与缺参 fail-closed', t => {
  const root = makeRoot(t)
  assert.throws(() => runMode('unknown', [], { root, scanner }), /未知模式/)
  assert.throws(
    () => runMode('devtools', [], { root, scanner }),
    /devtools 模式需要 release ref 参数/,
  )
  assert.throws(
    () => runMode('reports', ['temp/missing.json'], { root, scanner }),
    /应存在的发布制品缺失/,
  )
  assert.throws(
    () => runMode('core', [], { root, scanner }),
    /应存在的发布制品缺失/,
  )
})

test('reports 模式扫描显式报告并记录清单', t => {
  const root = makeRoot(t)
  write(root, 'temp/release/ui-pairing.json', { ok: true })
  const result = runMode('reports', ['temp/release/ui-pairing.json'], {
    root,
    scanner,
  })
  assert.equal(result.manifest.reports.length, 1)
  const record = JSON.parse(
    fs.readFileSync(path.join(root, result.recordManifestPath), 'utf8'),
  )
  assert.equal(record.files.length, 1)
  assert.equal(record.files[0].path, 'temp/release/ui-pairing.json')
})

test('bootstrap 模式用 pnpm pack（含 prepack 产物）打包全部固定包并扫描', t => {
  const { root } = makeBootstrapFixture(t)
  const result = runMode('core-bootstrap', [], { root, scanner })

  assert.equal(result.manifest.artifacts.length, 2)
  for (const artifact of result.manifest.artifacts) {
    const tarball = path.join(root, artifact.tarball)
    assert.ok(
      artifact.tarball.startsWith(
        'temp/privacy-release-outputs/core-bootstrap/packed/',
      ),
    )
    assert.ok(
      tarballEntries(tarball).includes('package/dist/prepack.txt'),
      `prepack 产物未进入 ${artifact.name} 的扫描 tarball`,
    )
  }
  const record = JSON.parse(
    fs.readFileSync(path.join(root, result.recordManifestPath), 'utf8'),
  )
  assert.equal(record.files.length, 6)
})

test('bootstrap 模式在固定包目录缺失时失败', t => {
  const root = makeRoot(t)
  writeFixedConfig(root, ['@zeus-js/alpha', '@zeus-js/missing'])
  writePackage(root, 'core', 'alpha', { name: '@zeus-js/alpha' })
  for (const relative of [
    'temp/release/tarballs.json',
    'temp/release/ui-pairing.json',
    'temp/release/release-authorization.json',
    'temp/sbom/zeus.cdx.json',
  ]) {
    write(root, relative, { ok: true })
  }
  assert.throws(
    () => runMode('core-bootstrap', [], { root, scanner }),
    /找不到发布包目录/,
  )
})

test('devtools 模式用 pnpm pack 打包并包含 prepack 产物', t => {
  const root = makeRoot(t)
  writePackage(root, 'tooling', 'vite-plugin', {
    name: '@zeus-js/vite-plugin',
    version: '1.2.3',
    prepack: true,
  })
  const result = runMode('devtools', ['vite-plugin@1.2.3'], { root, scanner })
  assert.equal(result.manifest.artifacts.length, 1)
  const artifact = result.manifest.artifacts[0]
  assert.equal(artifact.name, '@zeus-js/vite-plugin')
  assert.equal(artifact.version, '1.2.3')
  assert.ok(
    tarballEntries(path.join(root, artifact.tarball)).includes(
      'package/dist/prepack.txt',
    ),
  )
})

test('verify-published 校验 registry dist.integrity 与扫描 tarball 的 sha512 SRI', t => {
  const { root } = makeBootstrapFixture(t)
  const result = runMode('core-bootstrap', [], { root, scanner })
  const manifest = result.manifest
  const expected = new Map(
    manifest.artifacts.map(artifact => [
      `${artifact.name}@${artifact.version}`,
      artifact.integrity,
    ]),
  )
  assert.equal(
    verifyPublishedArtifacts(root, manifest, {
      lookupIntegrity: spec => expected.get(spec),
    }),
    2,
  )

  const mismatch = new Map(expected)
  const first = manifest.artifacts[0]
  mismatch.set(`${first.name}@${first.version}`, 'sha512-wrong')
  assert.throws(
    () =>
      verifyPublishedArtifacts(root, manifest, {
        lookupIntegrity: spec => mismatch.get(spec),
      }),
    /已发布 tarball 摘要与扫描 tarball 不一致/,
  )

  fs.appendFileSync(path.join(root, manifest.artifacts[1].tarball), 'tampered')
  assert.throws(
    () =>
      verifyPublishedArtifacts(root, manifest, {
        lookupIntegrity: spec => expected.get(spec),
      }),
    /本地 tarball 在扫描后发生变化/,
  )
})
