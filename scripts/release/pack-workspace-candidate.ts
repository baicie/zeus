/**
 * Packs one workspace package and validates the bytes that will be installed.
 *
 * The create-zeus matrix and the cross-repository Demo use the same workspace
 * tarballs. Keeping the checks here means "the candidate was packed" has one
 * meaning in both paths: the manifest names the expected package and version,
 * no workspace protocol survived, and every required file is in the archive.
 */
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'

import type { PackageManifest } from './create-zeus-candidate-matrix'

export interface PackedWorkspaceCandidate {
  readonly name: string
  readonly version: string
  /** Absolute archive path. Callers that move the archive must make it portable. */
  readonly file: string
  readonly sha256: string
}

export interface PackWorkspaceCandidateOptions {
  readonly archives: string
  /**
   * Files that must be present inside the tarball, relative to the package
   * root. Exports are always checked separately.
   */
  readonly requiredFiles?: readonly string[]
  /**
   * Dependencies the packed manifest must still declare. This is how a plugin
   * proves that its transitive compiler package was not silently dropped.
   */
  readonly requiredDependencies?: readonly string[]
}

interface PnpmPackResult {
  readonly name: string
  readonly version: string
  readonly filename: string
  readonly files: ReadonlyArray<{ readonly path: string }>
}

/**
 * Packs a workspace package with `pnpm pack` and validates its contents.
 *
 * The returned path is absolute because existing create-zeus consumers pass it
 * directly to pnpm. The Demo preparation layer converts it to a path relative
 * to the manifest root before uploading the artifact.
 */
export function packWorkspaceCandidate(
  directory: string,
  name: string,
  options: PackWorkspaceCandidateOptions,
): PackedWorkspaceCandidate {
  const archives = path.resolve(options.archives)
  fs.mkdirSync(archives, { recursive: true })

  const before = new Set(fs.readdirSync(archives))
  const packed = parsePnpmPackOutput(
    run('pnpm', ['pack', '--pack-destination', archives, '--json'], directory),
  )
  if (packed.name !== name) {
    throw new Error(`packed ${packed.name}, expected ${name}`)
  }

  const file = path.isAbsolute(packed.filename)
    ? packed.filename
    : path.join(directory, packed.filename)
  if (!fs.existsSync(file)) {
    throw new Error(`pnpm pack did not produce ${file}`)
  }

  const created = fs
    .readdirSync(archives)
    .filter(entry => entry.endsWith('.tgz') && !before.has(entry))
  if (created.length !== 1) {
    throw new Error(`expected one tarball for ${name}, got ${created.length}`)
  }

  const archiveFiles = new Set(
    run('tar', ['-tzf', file], archives)
      .split('\n')
      .map(entry => entry.trim().replace(/\/$/, ''))
      .filter(Boolean)
      .map(entry => entry.replace(/^package\//, '')),
  )
  const packedManifest = JSON.parse(
    run('tar', ['-xOf', file, 'package/package.json'], archives),
  ) as PackageManifest

  validatePackedManifest(packedManifest, {
    name: packed.name,
    version: packed.version,
    files: archiveFiles,
    requiredFiles: options.requiredFiles,
    requiredDependencies: options.requiredDependencies,
  })

  return {
    name: packed.name,
    version: packed.version,
    file,
    sha256: sha256File(file),
  }
}

/**
 * Extracts the JSON document from `pnpm pack --json`.
 *
 * pnpm still prints lifecycle banners for packages with a `prepack` script
 * before the JSON result, so the output is not always valid JSON on its own.
 * Scan for a `{` that parses to the end of the output instead of assuming the
 * first byte is the document.
 */
export function parsePnpmPackOutput(output: string): PnpmPackResult {
  for (
    let index = output.indexOf('{');
    index !== -1;
    index = output.indexOf('{', index + 1)
  ) {
    try {
      const parsed = JSON.parse(output.slice(index)) as PnpmPackResult
      if (
        parsed &&
        typeof parsed.name === 'string' &&
        typeof parsed.version === 'string' &&
        typeof parsed.filename === 'string' &&
        Array.isArray(parsed.files)
      ) {
        return parsed
      }
    } catch {
      // A brace from a lifecycle banner is not the JSON result; keep looking.
    }
  }
  throw new Error('pnpm pack did not print a JSON result')
}

/**
 * Validates a packed manifest against the archive that contains it.
 *
 * This is exported so the Demo candidate unit tests can prove the failure
 * modes without building the whole Core tree.
 */
export function validatePackedManifest(
  manifest: PackageManifest,
  expected: {
    readonly name: string
    readonly version: string
    readonly files: ReadonlySet<string>
    readonly requiredFiles?: readonly string[]
    readonly requiredDependencies?: readonly string[]
  },
): void {
  if (
    manifest.name !== expected.name ||
    manifest.version !== expected.version
  ) {
    throw new Error(
      `packed manifest mismatch for ${expected.name}: got ${manifest.name}@${manifest.version}`,
    )
  }

  for (const dependency of dependencySpecs(manifest)) {
    if (
      dependency.startsWith('workspace:') ||
      dependency.startsWith('catalog:') ||
      dependency.startsWith('file:')
    ) {
      throw new Error(
        `${expected.name} packed manifest still contains ${dependency}`,
      )
    }
  }

  for (const target of exportTargets(manifest.exports)) {
    const relative = target.replace(/^\.\//, '')
    if (!expected.files.has(relative)) {
      throw new Error(
        `${expected.name} packed manifest exports missing ${relative}`,
      )
    }
  }

  for (const required of expected.requiredFiles ?? []) {
    if (!expected.files.has(required)) {
      throw new Error(`${expected.name} tarball is missing ${required}`)
    }
  }

  for (const dependency of expected.requiredDependencies ?? []) {
    const declared = {
      ...(manifest.dependencies ?? {}),
      ...(manifest.optionalDependencies ?? {}),
      ...(manifest.peerDependencies ?? {}),
    }
    if (!declared[dependency]) {
      throw new Error(
        `${expected.name} packed manifest is missing dependency ${dependency}`,
      )
    }
  }
}

/**
 * Converts an archive inside `base` to a forward-slash path that survives an
 * artifact upload/download round trip.
 */
export function portableArchivePath(file: string, base: string): string {
  const relative = path.relative(path.resolve(base), path.resolve(file))
  if (
    relative === '' ||
    relative === '..' ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative)
  ) {
    throw new Error(
      `${file} is outside ${base}; the candidate artifact must contain its archives`,
    )
  }
  return relative.replace(/\\/g, '/')
}

export function sha256File(file: string): string {
  return createHash('sha256').update(fs.readFileSync(file)).digest('hex')
}

export function dependencySpecs(manifest: PackageManifest): string[] {
  return ['dependencies', 'optionalDependencies', 'peerDependencies'].flatMap(
    field => Object.values(manifest[field] ?? {}),
  )
}

export function exportTargets(
  value: unknown,
  targets: Set<string> = new Set(),
): string[] {
  if (typeof value === 'string') {
    if (value.startsWith('./') && !value.includes('*')) targets.add(value)
    return [...targets]
  }
  if (Array.isArray(value)) {
    for (const item of value) exportTargets(item, targets)
    return [...targets]
  }
  if (value && typeof value === 'object') {
    for (const item of Object.values(value)) exportTargets(item, targets)
  }
  return [...targets]
}

function run(command: string, args: string[], cwd: string): string {
  const shell = process.platform === 'win32' && command !== process.execPath
  const finalArgs = shell
    ? args.map(argument =>
        /[\s"]/u.test(argument)
          ? `"${argument.replace(/"/g, '\\"')}"`
          : argument,
      )
    : args
  return execFileSync(command, finalArgs, {
    cwd,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
    shell,
  })
}
