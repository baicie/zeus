/**
 * Keeps create-zeus template pins aligned with the release candidate.
 *
 * `@zeus-js/*` packages (except the independently versioned vite-plugin) follow
 * the Core version. `@zeus-web/*` follows the current scaffold pair or the
 * explicit UI candidate supplied by a release or rehearsal.
 */
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'
import { parseArgs } from 'node:util'

import semver from 'semver'

const TEMPLATES = path.join('packages', 'create', 'create-zeus', 'templates')
const VITE_PLUGIN = path.join(
  'packages',
  'tooling',
  'vite-plugin',
  'package.json',
)

/**
 * Core RC -> UI RC for the scaffold pin when the UI candidate uses the next
 * RC number on the same line and this repository has no pairing record or
 * matching `create-zeus-ui.json` contract yet. This is a version pin only: it
 * names no commit or source tree and never stands in for pairing evidence.
 * An explicit UI version, pairing record or contract takes precedence.
 */
const PENDING_UI_VERSIONS: Readonly<Record<string, string>> = {
  '0.2.0-rc.14': '0.2.0-rc.15',
}

export interface CreateZeusVersionOptions {
  readonly root: string
  readonly coreVersion: string
  readonly uiVersion?: string
  readonly check?: boolean
}

interface CreateZeusUiPair {
  coreVersion: string
  uiVersion: string
  uiCommit: string | null
}

// A replacement UI can ship after Core. Keep the scaffold's tested pair
// separate from the immutable record of what the Core tag originally tested.
export function readCreateZeusUiPair(
  root: string,
  coreVersion: string,
): CreateZeusUiPair | undefined {
  const contract = path.join(root, 'meta/contracts/create-zeus-ui.json')
  const release = path.join(
    root,
    'meta/release/pairing',
    `v${coreVersion}.json`,
  )
  for (const file of [contract, release]) {
    if (!fs.existsSync(file)) continue
    const pair: unknown = JSON.parse(fs.readFileSync(file, 'utf8'))
    if (
      !isRecord(pair) ||
      typeof pair.coreVersion !== 'string' ||
      semver.valid(pair.coreVersion) !== pair.coreVersion
    ) {
      throw new Error(`Invalid create-zeus Core version in ${file}`)
    }
    if (file === contract && pair.coreVersion !== coreVersion) continue
    const bootstrap =
      file === release && pair.bootstrap === true && pair.uiCommit === null
    if (
      pair.coreVersion !== coreVersion ||
      typeof pair.uiVersion !== 'string' ||
      semver.valid(pair.uiVersion) !== pair.uiVersion ||
      (!bootstrap &&
        (typeof pair.uiCommit !== 'string' ||
          !/^[0-9a-f]{40}$/i.test(pair.uiCommit)))
    ) {
      throw new Error(`Invalid create-zeus UI pair in ${file}`)
    }
    return {
      coreVersion,
      uiVersion: pair.uiVersion,
      uiCommit: bootstrap ? null : String(pair.uiCommit),
    }
  }
}

export function createZeusUiVersion(options: CreateZeusVersionOptions): string {
  const version =
    options.uiVersion ??
    readCreateZeusUiPair(options.root, options.coreVersion)?.uiVersion ??
    PENDING_UI_VERSIONS[options.coreVersion] ??
    options.coreVersion
  if (semver.valid(version) !== version) {
    throw new Error(`Expected an exact create-zeus UI version, got ${version}`)
  }
  return version
}

export function syncCreateZeusVersions(
  options: CreateZeusVersionOptions,
): string[] {
  const templatesRoot = path.join(options.root, TEMPLATES)
  const uiVersion = createZeusUiVersion(options)
  const vitePluginVersion = (
    JSON.parse(
      fs.readFileSync(path.join(options.root, VITE_PLUGIN), 'utf8'),
    ) as { version: string }
  ).version
  const mismatches: string[] = []
  for (const file of templateFiles(templatesRoot)) {
    const value = JSON.parse(fs.readFileSync(file, 'utf8')) as Record<
      string,
      unknown
    >
    let changed = false
    for (const field of ['dependencies', 'devDependencies'] as const) {
      const dependencies = value[field]
      if (!isRecord(dependencies)) continue
      for (const [name, raw] of Object.entries(dependencies)) {
        if (typeof raw !== 'string') continue
        let expected: string | undefined
        if (name === '@zeus-js/vite-plugin') expected = vitePluginVersion
        else if (name.startsWith('@zeus-js/')) expected = options.coreVersion
        else if (name.startsWith('@zeus-web/')) expected = uiVersion
        if (!expected || raw === expected) continue
        mismatches.push(
          `${path.relative(options.root, file)}: ${name} ${raw} != ${expected}`,
        )
        if (!options.check) {
          dependencies[name] = expected
          changed = true
        }
      }
    }
    if (changed) {
      fs.writeFileSync(file, `${JSON.stringify(value, null, 2)}\n`)
    }
  }
  return mismatches
}

function templateFiles(root: string): string[] {
  const files: string[] = []
  for (const entry of fs.readdirSync(root, { withFileTypes: true })) {
    const absolute = path.join(root, entry.name)
    if (entry.isDirectory()) files.push(...templateFiles(absolute))
    else if (entry.isFile() && entry.name === 'package.json')
      files.push(absolute)
  }
  return files
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

function main(): void {
  const { values } = parseArgs({
    options: {
      check: { type: 'boolean', default: false },
      'print-ui-pair': { type: 'boolean', default: false },
      'core-version': { type: 'string' },
      'ui-version': { type: 'string' },
    },
  })
  const root = process.cwd()
  // The release version source is @zeus-js/zeus, not the private root
  // package. RC rehearsals rewrite the release group without bumping root.
  const coreVersion =
    values['core-version'] ??
    (
      JSON.parse(
        fs.readFileSync(
          path.join(root, 'packages/core/zeus/package.json'),
          'utf8',
        ),
      ) as {
        version: string
      }
    ).version
  if (values['print-ui-pair']) {
    console.log(
      JSON.stringify(
        readCreateZeusUiPair(root, coreVersion) ?? {
          coreVersion,
          uiCommit: null,
        },
      ),
    )
    return
  }
  const uiVersion = createZeusUiVersion({
    root,
    coreVersion,
    uiVersion: values['ui-version'] ?? process.env.ZEUS_UI_VERSION,
  })
  const mismatches = syncCreateZeusVersions({
    root,
    coreVersion,
    uiVersion,
    check: values.check === true,
  })
  if (values.check === true && mismatches.length > 0) {
    for (const mismatch of mismatches) console.error(`STALE ${mismatch}`)
    process.exitCode = 1
    return
  }
  console.log(
    `create-zeus templates ${values.check ? 'verified' : 'updated'} for ${coreVersion} / UI ${uiVersion}`,
  )
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  main()
}
