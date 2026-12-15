/**
 * The wrappers ship both build plugins and UI runtime entries. Check the
 * installed plugin graph, then run the packed runtime code in a different
 * consumer that can resolve only its framework. Bundle size is a separate gate.
 */
import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { assertPluginTree, probeRuntime, wrappers } from './runtime-consumer'
import { findWorkspacePackages, type WorkspacePackage } from '../shared/utils'

const workspace = new Map(
  findWorkspacePackages()
    .filter(pkg => pkg.relativeDir.startsWith('packages' + path.sep))
    .map(pkg => [pkg.name, pkg]),
)

function run(command: string, args: string[], cwd: string): string {
  return execFileSync(command, args, {
    cwd,
    encoding: 'utf8',
    stdio: 'pipe',
    timeout: 300_000,
    maxBuffer: 16 * 1024 * 1024,
    env: { ...process.env, NODE_PATH: '', NAPI_RS_NATIVE_LIBRARY_PATH: '' },
  })
}

function dependencies(pkg: WorkspacePackage): string[] {
  return ['dependencies', 'optionalDependencies'].flatMap(field =>
    Object.keys(pkg.packageJson[field] ?? {}),
  )
}

/** Pack the workspace closure exactly once, including unreleased platform packages. */
function packPlugins(work: string): Record<string, string> {
  const archive = path.join(work, 'archives')
  fs.mkdirSync(archive)
  const overrides: Record<string, string> = {}
  const native = workspace.get('@zeus-js/compiler-native')!
  const pack = (name: string): void => {
    if (overrides[name]) return
    const pkg = workspace.get(name)
    if (!pkg) throw new Error('Missing workspace package ' + name)
    let dir = pkg.dir
    // build:native writes to compiler-native, native:build:platform to the
    // platform package. Stage the former in a temporary copy for CI builds.
    if (name.startsWith('@zeus-js/compiler-native-')) {
      const binary = (pkg.packageJson.files as string[]).find(file =>
        file.endsWith('.node'),
      )
      if (
        binary &&
        !fs.existsSync(path.join(dir, binary)) &&
        fs.existsSync(path.join(native.dir, binary))
      ) {
        dir = path.join(work, pkg.shortName)
        fs.cpSync(pkg.dir, dir, {
          recursive: true,
          filter: file => path.basename(file) !== 'node_modules',
        })
        fs.copyFileSync(path.join(native.dir, binary), path.join(dir, binary))
      }
    }
    const before = new Set(fs.readdirSync(archive))
    run('pnpm', ['pack', '--pack-destination', archive], dir)
    const created = fs
      .readdirSync(archive)
      .find(file => file.endsWith('.tgz') && !before.has(file))
    if (!created) throw new Error('Missing archive for ' + name)
    overrides[name] = 'file:' + path.join(archive, created)
    for (const dep of dependencies(pkg)) {
      if (dep.startsWith('@zeus-js/')) pack(dep)
    }
  }
  wrappers.forEach(pack)
  return overrides
}

function install(directory: string, manifest: object): void {
  fs.mkdirSync(directory)
  fs.writeFileSync(
    path.join(directory, 'package.json'),
    JSON.stringify({
      private: true,
      type: 'module',
      ...manifest,
    }),
  )
  run(
    'pnpm',
    ['install', '--ignore-scripts', '--config.confirmModulesPurge=false'],
    directory,
  )
}

function checkConsumers(work: string): void {
  const overrides = packPlugins(work)
  const plugin = path.join(work, 'plugin')
  const frameworks = { react: '^19.0.0', 'react-dom': '^19.0.0', vue: '^3.5.0' }
  install(plugin, {
    dependencies: {
      ...frameworks,
      vite: '^8.0.0',
      ...Object.fromEntries(wrappers.map(name => [name, overrides[name]])),
    },
    pnpm: { overrides },
  })

  // Read manifests at the paths pnpm reports. Virtual-store filenames can
  // contain peer suffixes, tarball paths and hashes.
  const paths = run(
    'pnpm',
    ['list', '--depth', 'Infinity', '--parseable'],
    plugin,
  )
  const installed = new Set<string>()
  for (const dir of paths.trim().split(/\r?\n/)) {
    // pnpm also lists optional platform packages skipped by the installer.
    if (!path.isAbsolute(dir) || !fs.existsSync(dir)) continue
    const { name } = JSON.parse(
      fs.readFileSync(path.join(dir, 'package.json'), 'utf8'),
    ) as { name?: string }
    if (name) installed.add(name)
  }
  assertPluginTree([...installed])
  console.log(
    'Verified plugin dependencies, including TypeScript and the Zeus compiler toolchain.',
  )
  for (const wrapper of wrappers) {
    run(
      process.execPath,
      [
        '--input-type=module',
        '-e',
        `const api = await import('${wrapper}'); if (typeof api.default !== 'function') throw new Error('Missing plugin export')`,
      ],
      plugin,
    )
    console.log('Loaded plugin ' + wrapper)
  }

  // Copy only the files installed from each tarball. A symlink into the
  // plugin project would let Node resolve its entire dependency graph.
  const runtime = path.join(work, 'runtime')
  install(runtime, { dependencies: frameworks })
  for (const wrapper of wrappers) {
    const source = fs.realpathSync(path.join(plugin, 'node_modules', wrapper))
    fs.cpSync(source, path.join(runtime, 'node_modules', wrapper), {
      recursive: true,
      filter: file => path.basename(file) !== 'node_modules',
    })
  }
  for (const framework of ['react', 'vue'] as const) {
    probeRuntime(runtime, framework)
    console.log('Verified isolated ' + framework + ' runtime and renderer.')
  }
}

function checkManifests(): void {
  const BUILD_TOOLS = new Set([
    'typescript',
    '@babel/parser',
    '@babel/types',
    '@babel/standalone',
    'fast-glob',
    'picomatch',
    '@jridgewell/gen-mapping',
    '@jridgewell/trace-mapping',
    '@zeus-js/compiler-native',
    '@zeus-js/compiler',
    /*
     * The monorepo's own build tools. These are what the wrappers pulled in,
     * and leaving them out of this set made the static check miss exactly the
     * case it was written for — verified by restoring the old manifest and
     * watching it still pass.
     */
    '@zeus-js/bundler-plugin',
    '@zeus-js/component-analyzer',
    '@zeus-js/component-dts',
    '@zeus-js/vite-plugin',
  ])
  /*
   * Packages whose job is to build. Each is a plugin or the compiler itself;
   * a consumer installs one deliberately, as part of a build chain.
   */
  const IS_BUILD_TOOL = new Set([
    '@zeus-js/bundler-plugin',
    '@zeus-js/component-analyzer',
    '@zeus-js/component-dts',
    '@zeus-js/compiler',
    '@zeus-js/vite-plugin',
    '@zeus-js/playground-engine',
    '@zeus-js/web-c',
    '@zeus-js/output-wc',
    '@zeus-js/output-icons',
    '@zeus-js/output-css',
    /*
     * The wrappers are bundler-output plugins. Their `.` entry composes the
     * compiler, analyzer and dts tools, so they belong on this side of the
     * line — the R13 attempt to move those three to optional peers broke
     * `import react from '@zeus-js/output-react-wrapper'` in a vite config
     * with ERR_MODULE_NOT_FOUND, and was reverted.
     *
     * What remains true, and is exercised by the isolated consumer, is that their
     * `/runtime` and `/renderer` entries import none of it.
     */
    '@zeus-js/output-react-wrapper',
    '@zeus-js/output-vue-wrapper',
  ])

  const offenders: string[] = []
  for (const [name, pkg] of workspace) {
    if (!name.startsWith('@zeus-js/') || IS_BUILD_TOOL.has(name)) continue
    const tools = dependencies(pkg).filter(tool => BUILD_TOOLS.has(tool))
    if (tools.length > 0) offenders.push(name + ' -> ' + tools.join(', '))
  }
  if (offenders.length)
    throw new Error(
      'Runtime packages declaring build tools: ' + offenders.join('; '),
    )
  console.log('Verified runtime package declarations.')
}

checkManifests()
const work = fs.mkdtempSync(path.join(os.tmpdir(), 'zeus-runtime-consumer-'))
try {
  checkConsumers(work)
} finally {
  fs.rmSync(work, { recursive: true, force: true })
}
