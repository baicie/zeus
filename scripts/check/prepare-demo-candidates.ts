/**
 * Packs the Core packages the cross-repository Demo actually installs.
 *
 * This is deliberately a separate profile from the create-zeus candidate. The
 * scaffold candidate proves the public release group; the Demo needs that group
 * plus three independently versioned packages and only the Linux x64 native
 * package. The manifest uses relative archive paths so it can be uploaded by
 * one workflow job and installed by another.
 *
 * Run after `pnpm build`, `pnpm build-dts`, the Linux x64 native build, and the
 * WASM build.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

import {
  assertCandidateInputsBuilt,
  discoverWorkspacePackages,
} from '../release/create-zeus-candidate-matrix'
import {
  packWorkspaceCandidate,
  portableArchivePath,
} from '../release/pack-workspace-candidate'
import { zeusFixedPackages } from '../release.config'

import type { WorkspacePackage } from '../release/create-zeus-candidate-matrix'

export const DEMO_CORE_CANDIDATE_SCHEMA = 'zeus.demo-core-candidate/v1'
export const DEMO_NATIVE_TARGET = 'x86_64-unknown-linux-gnu'
export const DEMO_CORE_REPOSITORY = 'baicie/zeus'

const LINUX_X64_PACKAGE = '@zeus-js/compiler-native-linux-x64-gnu'
const NATIVE_PLATFORM_PREFIX = '@zeus-js/compiler-native-'

/**
 * The three packages that have their own version line in the Demo profile.
 *
 * `devtools-consumer` is not in the fixed group but Admin imports it directly.
 * `compiler-wasm` is Playground's browser compiler, and `vite-plugin` is the
 * build-time compiler host for all three applications.
 */
const DEMO_ONLY_PACKAGES = [
  '@zeus-js/compiler-wasm',
  '@zeus-js/devtools-consumer',
  '@zeus-js/vite-plugin',
] as const

const REQUIRED_FILES: Readonly<Record<string, readonly string[]>> = {
  [LINUX_X64_PACKAGE]: ['zeus-compiler-native.linux-x64-gnu.node'],
  '@zeus-js/compiler-wasm': ['index.js', 'worker.js', 'zeus-compiler.wasm'],
  '@zeus-js/devtools-consumer': [
    'dist/consumer.esm-bundler.js',
    'dist/consumer.d.ts',
  ],
  '@zeus-js/vite-plugin': [
    'dist/vite-plugin.esm-bundler.js',
    'dist/vite-plugin.d.ts',
  ],
}

const REQUIRED_DEPENDENCIES: Readonly<Record<string, readonly string[]>> = {
  '@zeus-js/vite-plugin': ['@zeus-js/compiler-native'],
}

export interface DemoCoreCandidatePackage {
  readonly name: string
  readonly version: string
  readonly repository: string
  readonly commit: string
  readonly file: string
  readonly sha256: string
}

export interface DemoCoreCandidateDocument {
  readonly schema: typeof DEMO_CORE_CANDIDATE_SCHEMA
  readonly repository: typeof DEMO_CORE_REPOSITORY
  readonly sourceCommit: string
  readonly coreVersion: string
  readonly target: typeof DEMO_NATIVE_TARGET
  readonly toolchain: {
    readonly node: string
    readonly pnpm: string
    readonly rust: string
  }
  readonly packages: readonly DemoCoreCandidatePackage[]
}

/**
 * The fixed release group minus six unavailable native platforms, plus the
 * packages consumed directly by the Demo applications.
 */
export function demoCandidatePackageNames(
  fixedPackages: readonly string[] = zeusFixedPackages,
): string[] {
  const selected = fixedPackages.filter(
    name =>
      !name.startsWith(NATIVE_PLATFORM_PREFIX) || name === LINUX_X64_PACKAGE,
  )
  const names = [...selected, ...DEMO_ONLY_PACKAGES]
  if (new Set(names).size !== names.length) {
    throw new Error('Demo candidate package list contains duplicates')
  }
  return names
}

/**
 * Fixed-group packages must share the Core version; the three packages with
 * independent release lines must not be forced to it.
 */
export function assertDemoCandidateVersions(
  names: readonly string[],
  versions: ReadonlyMap<string, string>,
  coreVersion: string,
): void {
  for (const name of names) {
    const version = versions.get(name)
    if (!version) throw new Error(`Demo candidate package is missing: ${name}`)
    if (
      !DEMO_ONLY_PACKAGES.includes(
        name as (typeof DEMO_ONLY_PACKAGES)[number],
      ) &&
      version !== coreVersion
    ) {
      throw new Error(`${name} version ${version} != Core ${coreVersion}`)
    }
  }
}

/**
 * Builds the portable manifest. It is a pure function so the path and
 * determinism properties can be tested without a full Core build.
 */
export function buildDemoCandidateDocument(input: {
  readonly base: string
  readonly sourceCommit: string
  readonly coreVersion: string
  readonly toolchain: DemoCoreCandidateDocument['toolchain']
  readonly packages: ReadonlyArray<{
    readonly name: string
    readonly version: string
    readonly file: string
    readonly sha256: string
  }>
}): DemoCoreCandidateDocument {
  assertFullSha(input.sourceCommit, 'sourceCommit')
  const packages = [...input.packages]
    .sort((left, right) => left.name.localeCompare(right.name))
    .map(entry => {
      if (!/^[0-9a-f]{64}$/.test(entry.sha256)) {
        throw new Error(`${entry.name} has no sha256 digest`)
      }
      return {
        name: entry.name,
        version: entry.version,
        repository: DEMO_CORE_REPOSITORY,
        commit: input.sourceCommit,
        file: portableArchivePath(entry.file, input.base),
        sha256: entry.sha256,
      }
    })

  return {
    schema: DEMO_CORE_CANDIDATE_SCHEMA,
    repository: DEMO_CORE_REPOSITORY,
    sourceCommit: input.sourceCommit,
    coreVersion: input.coreVersion,
    target: DEMO_NATIVE_TARGET,
    toolchain: input.toolchain,
    packages,
  }
}

function main(): void {
  const root = path.resolve(import.meta.dirname, '../..')
  const { values } = parseArgs({
    options: {
      archives: { type: 'string' },
      out: { type: 'string' },
      help: { type: 'boolean' },
    },
  })

  if (values.help) {
    console.log(
      'Usage: tsx scripts/check/prepare-demo-candidates.ts --archives <dir> --out <manifest.json>',
    )
    return
  }
  if (!values.out) throw new Error('--out is required')
  if (process.platform !== 'linux' || process.arch !== 'x64') {
    throw new Error(
      `Demo Core candidates target ${DEMO_NATIVE_TARGET}; build them on Linux x64`,
    )
  }

  const out = path.resolve(root, values.out)
  const archives = path.resolve(
    root,
    values.archives ?? path.join(path.dirname(out), 'archives'),
  )
  assertSafeOutputs(root, archives, out)
  fs.rmSync(archives, { recursive: true, force: true })
  fs.mkdirSync(archives, { recursive: true })
  fs.mkdirSync(path.dirname(out), { recursive: true })

  assertCandidateInputsBuilt(root)

  const workspacePackages = discoverWorkspacePackages(root)
  const names = demoCandidatePackageNames()
  const corePackage = requiredPackage(workspacePackages, '@zeus-js/zeus')
  const coreVersion = corePackage.version
  const sourceCommit = git(root, ['rev-parse', 'HEAD'])
  assertFullSha(sourceCommit, 'HEAD')

  assertDemoCandidateVersions(
    names,
    new Map(
      [...workspacePackages.values()].map(workspacePackage => [
        workspacePackage.name,
        workspacePackage.version,
      ]),
    ),
    coreVersion,
  )

  const entries = names.map(name => {
    const workspacePackage = requiredPackage(workspacePackages, name)
    return packWorkspaceCandidate(workspacePackage.directory, name, {
      archives,
      requiredFiles: REQUIRED_FILES[name],
      requiredDependencies: REQUIRED_DEPENDENCIES[name],
    })
  })

  const document = buildDemoCandidateDocument({
    base: path.dirname(out),
    sourceCommit,
    coreVersion,
    toolchain: readToolchain(root),
    packages: entries,
  })
  fs.writeFileSync(out, `${JSON.stringify(document, null, 2)}\n`)

  console.log(
    `[demo-core-candidate] ${document.packages.length} packages -> ${path.relative(root, out)}`,
  )
}

function requiredPackage(
  packages: ReadonlyMap<string, WorkspacePackage>,
  name: string,
): WorkspacePackage {
  const workspacePackage = packages.get(name)
  if (!workspacePackage) {
    throw new Error(
      `Demo candidate package is missing from the workspace: ${name}`,
    )
  }
  return workspacePackage
}

function readToolchain(root: string): DemoCoreCandidateDocument['toolchain'] {
  const manifest = JSON.parse(
    fs.readFileSync(path.join(root, 'package.json'), 'utf8'),
  ) as { packageManager?: string }
  const pnpm = manifest.packageManager?.match(/^pnpm@(.+)$/)?.[1]
  if (!pnpm) throw new Error('package.json does not pin pnpm')

  let rust = 'unknown'
  const rustToolchain = path.join(root, 'rust-toolchain.toml')
  if (fs.existsSync(rustToolchain)) {
    rust =
      /^\s*channel\s*=\s*"([^"]+)"/m.exec(
        fs.readFileSync(rustToolchain, 'utf8'),
      )?.[1] ?? rust
  }

  return { node: process.version, pnpm, rust }
}

function assertSafeOutputs(root: string, archives: string, out: string): void {
  const forbidden = new Set([
    path.parse(root).root,
    path.resolve(root),
    path.resolve(root, 'packages'),
  ])
  if (forbidden.has(archives)) {
    throw new Error(`refusing to replace unsafe archives path ${archives}`)
  }
  if (path.resolve(out) === archives) {
    throw new Error(
      '--out must name a manifest file, not the archives directory',
    )
  }
  const relativeOut = path.relative(archives, path.resolve(out))
  if (
    relativeOut &&
    !relativeOut.startsWith(`..${path.sep}`) &&
    relativeOut !== '..' &&
    !path.isAbsolute(relativeOut)
  ) {
    throw new Error('--out cannot be inside the archives directory')
  }
  portableArchivePath(path.join(archives, 'placeholder.tgz'), path.dirname(out))
}

function assertFullSha(value: string, label: string): void {
  if (!/^[0-9a-f]{40}$/.test(value)) {
    throw new Error(`${label} is not a full 40-character SHA`)
  }
}

function git(root: string, args: string[]): string {
  return execFileSync('git', args, { cwd: root, encoding: 'utf8' }).trim()
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(process.argv[1]).href
) {
  try {
    main()
  } catch (error) {
    console.error(error instanceof Error ? error.message : error)
    process.exit(1)
  }
}
