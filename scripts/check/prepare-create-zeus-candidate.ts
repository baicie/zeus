/**
 * Prepares the isolated tarball registry used by the create-zeus candidate
 * matrix. It packs the Core release group once, validates the packed
 * manifests, writes `candidates.json`, and injects the Core candidate
 * overrides into the paired UI checkout before the UI is installed/built.
 *
 * Run after Core `pnpm build` and `pnpm build-dts` and after building the host
 * native binary. The final matrix reads the same archives, so the UI and every
 * template resolve the exact same Core tarballs even when the UI pins an
 * unpublished RC.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { parseArgs } from 'node:util'

import {
  assertCandidateInputsBuilt,
  assertCurrentNativeBinary,
  discoverWorkspacePackages,
  toFileSpec,
} from '../release/create-zeus-candidate-matrix'
import { packWorkspaceCandidate } from '../release/pack-workspace-candidate'
import { zeusFixedPackages } from '../release.config'

import type { PackageManifest } from '../release/create-zeus-candidate-matrix'

const root = path.resolve(import.meta.dirname, '../..')
const output = path.join(root, 'temp/create-zeus-candidate')
const { values } = parseArgs({
  options: {
    'ui-root': { type: 'string' },
    archives: { type: 'string' },
  },
})
const archives = values.archives
  ? path.resolve(root, values.archives)
  : path.join(os.tmpdir(), 'zeus-create-zeus-candidate-archives')
const uiRoot = values['ui-root']
  ? path.resolve(root, values['ui-root'])
  : undefined
const sourceCommit = execFileSync('git', ['rev-parse', 'HEAD'], {
  cwd: root,
  encoding: 'utf8',
}).trim()
const coreVersion = (
  JSON.parse(
    fs.readFileSync(path.join(root, 'packages/core/zeus/package.json'), 'utf8'),
  ) as {
    version: string
  }
).version

fs.rmSync(archives, { recursive: true, force: true })
fs.mkdirSync(archives, { recursive: true })
fs.mkdirSync(output, { recursive: true })

assertCandidateInputsBuilt(root)
assertCurrentNativeBinary(root)

const packages = discoverWorkspacePackages(root)
const candidateNames = [...zeusFixedPackages, '@zeus-js/vite-plugin']
const entries = candidateNames.map(name => {
  const workspacePackage = packages.get(name)
  if (!workspacePackage) {
    throw new Error(`candidate Core package directory is missing: ${name}`)
  }
  if (
    name !== '@zeus-js/vite-plugin' &&
    workspacePackage.version !== coreVersion
  ) {
    throw new Error(
      `${name} version ${workspacePackage.version} != Core ${coreVersion}`,
    )
  }
  return packCandidate(workspacePackage.directory, name)
})

function portablePath(file: string): string {
  return path.relative(root, path.resolve(file)).split(path.sep).join('/')
}

const candidates = {
  schema: 'zeus.create-zeus-candidate-archives/v1',
  sourceCommit,
  coreVersion,
  vitePluginVersion: packages.get('@zeus-js/vite-plugin')!.version,
  packages: entries.map(entry => ({
    ...entry,
    file: portablePath(entry.file),
  })),
}
fs.writeFileSync(
  path.join(output, 'candidates.json'),
  `${JSON.stringify(candidates, null, 2)}\n`,
)

let uiOverridesWritten = false
if (uiRoot) {
  const manifestPath = path.join(uiRoot, 'package.json')
  const manifest = JSON.parse(
    fs.readFileSync(manifestPath, 'utf8'),
  ) as PackageManifest
  const pnpm = isRecord(manifest.pnpm) ? manifest.pnpm : {}
  const overrides = isRecord(pnpm.overrides)
    ? (pnpm.overrides as Record<string, string>)
    : {}
  for (const entry of entries) {
    if (entry.name.startsWith('@zeus-js/')) {
      overrides[entry.name] = toFileSpec(entry.file)
    }
  }
  manifest.pnpm = { ...pnpm, overrides }
  fs.writeFileSync(manifestPath, `${JSON.stringify(manifest, null, 2)}\n`)
  uiOverridesWritten = true
}

fs.writeFileSync(
  path.join(output, 'prepare.json'),
  `${JSON.stringify(
    {
      schema: 'zeus.create-zeus-candidate-prepare/v1',
      sourceCommit,
      coreVersion,
      platform: process.platform,
      arch: process.arch,
      archives: portablePath(archives),
      uiOverridesWritten,
      packages: entries.map(entry => ({
        name: entry.name,
        version: entry.version,
        file: path.basename(entry.file),
        sha256: entry.sha256,
      })),
    },
    null,
    2,
  )}\n`,
)

function packCandidate(
  directory: string,
  name: string,
): { name: string; version: string; file: string; sha256: string } {
  return packWorkspaceCandidate(directory, name, { archives })
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}
