import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

import { createZeusUiVersion } from '../release/create-zeus-versions'
import { zeusFixedPackages } from '../release.config'

interface PackageJson {
  name?: string
  version?: string
  private?: boolean
  dependencies?: Record<string, string>
  devDependencies?: Record<string, string>
  peerDependencies?: Record<string, string>
  optionalDependencies?: Record<string, string>
}

export interface CheckZeusPackageVersionsOptions {
  root?: string
  uiVersion?: string
  packageRoots?: string[]
  fixedPackages?: string[]
  rootVersionPackage?: string
  requiredFixedPackageRoots?: string[]
}

export interface PackageVersionProblem {
  type:
    | 'root-version-package-missing'
    | 'missing-from-fixed-release-group'
    | 'fixed-package-not-found'
    | 'version-mismatch'
    | 'template-pin-mismatch'
  packageName: string
  version?: string
  expectedVersion?: string
  file?: string
}

export interface CheckZeusPackageVersionsResult {
  ok: boolean
  expectedVersion?: string
  problems: PackageVersionProblem[]
}

interface DiscoveredPackage {
  file: string
  relativeFile: string
  relativeDir: string
  packageJson: PackageJson
}

const DEFAULT_PACKAGE_ROOTS = [
  'packages/core',
  'packages/compiler',
  'packages/features',
  'packages/tooling',
  'packages/web-c',
  'packages/create',
]

const DEFAULT_REQUIRED_FIXED_PACKAGE_ROOTS = [
  'packages/core',
  'packages/compiler',
  'packages/features',
  'packages/web-c',
]

/*
 * Public packages that sit under a fixed-version root but carry their own
 * version line.
 *
 * `packages/tooling` is exempt as a whole directory because its three packages
 * are all standalone. `packages/compiler` cannot be exempted that way — the
 * compiler packages must track the core version — so the one exception is named
 * here instead, with the reason it is an exception.
 *
 * `@zeus-js/compiler-wasm` stopped being private when the Playground moved to
 * `zeus-ecosystem` (a repository that may only install published packages). It
 * is published on its own tag, like `vite-plugin`, so its version tracks the
 * wasm build rather than the runtime.
 */
const STANDALONE_PACKAGES_UNDER_FIXED_ROOTS = ['@zeus-js/compiler-wasm']

const DEFAULT_ROOT_VERSION_PACKAGE = '@zeus-js/zeus'

export function checkZeusPackageVersions(
  options: CheckZeusPackageVersionsOptions = {},
): CheckZeusPackageVersionsResult {
  const root = options.root ?? process.cwd()
  const packageRoots = options.packageRoots ?? DEFAULT_PACKAGE_ROOTS
  const fixedPackages = options.fixedPackages ?? zeusFixedPackages
  const requiredFixedPackageRoots =
    options.requiredFixedPackageRoots ?? DEFAULT_REQUIRED_FIXED_PACKAGE_ROOTS
  const rootVersionPackage =
    options.rootVersionPackage ?? DEFAULT_ROOT_VERSION_PACKAGE

  const packages = discoverPackages(root, packageRoots)
  const publicZeusPackages = packages.filter(item => {
    const { name, private: isPrivate } = item.packageJson
    return Boolean(name?.startsWith('@zeus-js/') && !isPrivate)
  })

  const byName = new Map<string, DiscoveredPackage>()

  for (const item of publicZeusPackages) {
    if (item.packageJson.name) {
      byName.set(item.packageJson.name, item)
    }
  }

  const rootPackage = byName.get(rootVersionPackage)
  const problems: PackageVersionProblem[] = []

  if (!rootPackage?.packageJson.version) {
    problems.push({
      type: 'root-version-package-missing',
      packageName: rootVersionPackage,
    })

    return {
      ok: false,
      problems,
    }
  }

  const expectedVersion = rootPackage.packageJson.version

  for (const item of publicZeusPackages) {
    const packageName = item.packageJson.name

    if (!packageName) {
      continue
    }

    const isFixedPackage = fixedPackages.includes(packageName)
    const mustBeFixed =
      isUnderAnyRoot(item.relativeDir, requiredFixedPackageRoots) &&
      !STANDALONE_PACKAGES_UNDER_FIXED_ROOTS.includes(packageName)

    if (mustBeFixed && !isFixedPackage) {
      problems.push({
        type: 'missing-from-fixed-release-group',
        packageName,
        version: item.packageJson.version,
        expectedVersion,
        file: item.relativeFile,
      })
    }

    if (
      (mustBeFixed || isFixedPackage) &&
      item.packageJson.version !== expectedVersion
    ) {
      problems.push({
        type: 'version-mismatch',
        packageName,
        version: item.packageJson.version,
        expectedVersion,
        file: item.relativeFile,
      })
    }
  }

  for (const packageName of fixedPackages) {
    if (!byName.has(packageName)) {
      problems.push({
        type: 'fixed-package-not-found',
        packageName,
        expectedVersion,
      })
    }
  }

  /*
   * create-zeus templates pin `@zeus-web/*` directly.
   *
   * Measured on 0.2.0-rc.10: the version script moved every package, but
   * `templates/webc-consumer-ts` kept `@zeus-web/button@0.2.0-rc.9`. The
   * release had already created its tag before that check ran, so the version
   * number was burnt. The template is part of the coupled release, so its pin
   * must move with the pair.
   */
  const templatesRoot = path.join(root, 'packages/create/create-zeus/templates')
  if (fs.existsSync(templatesRoot)) {
    const expectedUiVersion = createZeusUiVersion({
      root,
      coreVersion: expectedVersion,
      uiVersion: options.uiVersion,
    })
    for (const entry of fs.readdirSync(templatesRoot, {
      withFileTypes: true,
    })) {
      if (!entry.isDirectory()) continue
      const file = path.join(templatesRoot, entry.name, 'package.json')
      if (!fs.existsSync(file)) continue
      const manifest = readJson<PackageJson>(file)
      for (const field of [
        'dependencies',
        'devDependencies',
        'peerDependencies',
        'optionalDependencies',
      ] as const) {
        for (const [name, version] of Object.entries(manifest[field] ?? {})) {
          if (!name.startsWith('@zeus-web/')) continue
          if (version !== expectedUiVersion) {
            problems.push({
              type: 'template-pin-mismatch',
              packageName: name,
              version,
              expectedVersion: expectedUiVersion,
              file: normalizePath(path.relative(root, file)),
            })
          }
        }
      }
    }
  }

  return {
    ok: problems.length === 0,
    expectedVersion,
    problems,
  }
}

function discoverPackages(
  root: string,
  packageRoots: string[],
): DiscoveredPackage[] {
  const result: DiscoveredPackage[] = []

  for (const packageRoot of packageRoots) {
    walk(root, path.join(root, packageRoot), result)
  }

  return result
}

function walk(root: string, dir: string, result: DiscoveredPackage[]): void {
  if (!fs.existsSync(dir)) {
    return
  }

  for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
    const absolutePath = path.join(dir, entry.name)

    if (entry.isDirectory()) {
      if (shouldSkipDirectory(entry.name)) {
        continue
      }

      walk(root, absolutePath, result)
      continue
    }

    if (entry.isFile() && entry.name === 'package.json') {
      const relativeFile = normalizePath(path.relative(root, absolutePath))

      result.push({
        file: absolutePath,
        relativeFile,
        relativeDir: normalizePath(path.dirname(relativeFile)),
        packageJson: readJson<PackageJson>(absolutePath),
      })
    }
  }
}

function shouldSkipDirectory(name: string): boolean {
  return (
    name === 'node_modules' ||
    name === 'dist' ||
    name === '.turbo' ||
    name === '.git'
  )
}

function isUnderAnyRoot(relativeDir: string, roots: string[]): boolean {
  return roots.some(root => {
    const normalizedRoot = normalizePath(root)
    return (
      relativeDir === normalizedRoot ||
      relativeDir.startsWith(`${normalizedRoot}/`)
    )
  })
}

function normalizePath(value: string): string {
  return value.split(path.sep).join('/')
}

function readJson<T>(file: string): T {
  return JSON.parse(fs.readFileSync(file, 'utf8')) as T
}

function printResult(result: CheckZeusPackageVersionsResult): void {
  if (result.ok) {
    console.log(
      `[zeus] package versions are aligned: ${result.expectedVersion}`,
    )
    return
  }

  console.error('[zeus] package version contract failed.')

  if (result.expectedVersion) {
    console.error(`[zeus] expected version: ${result.expectedVersion}`)
  }

  for (const problem of result.problems) {
    switch (problem.type) {
      case 'root-version-package-missing':
        console.error(
          `  - ${problem.packageName}: root version package is missing or has no version`,
        )
        break

      case 'missing-from-fixed-release-group':
        console.error(
          `  - ${problem.packageName}: missing from zeusFixedPackages (${problem.file})`,
        )
        break

      case 'fixed-package-not-found':
        console.error(
          `  - ${problem.packageName}: listed in zeusFixedPackages but package.json was not found`,
        )
        break

      case 'version-mismatch':
      case 'template-pin-mismatch':
        console.error(
          `  - ${problem.packageName}: ${problem.version} !== ${problem.expectedVersion} (${problem.file})`,
        )
        break
    }
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const result = checkZeusPackageVersions({
    uiVersion: process.env.ZEUS_UI_VERSION,
  })
  printResult(result)

  if (!result.ok) {
    process.exit(1)
  }
}
