import { execFileSync } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

import ts from 'typescript'

export const wrappers = [
  '@zeus-js/output-react-wrapper',
  '@zeus-js/output-vue-wrapper',
]
const expectedTools = [
  'typescript',
  '@zeus-js/bundler-plugin',
  '@zeus-js/component-analyzer',
  '@zeus-js/component-dts',
  '@zeus-js/compiler-native',
]

/** Track the Zeus closure and TypeScript separately from third-party framework internals. */
export function assertPluginTree(installed: readonly string[]): void {
  const expected = new Set([...wrappers, ...expectedTools])
  for (const dependency of expected) {
    if (!installed.includes(dependency))
      throw new Error('Missing installed dependency ' + dependency)
  }
  for (const name of installed) {
    if (
      name.startsWith('@zeus-js/') &&
      !expected.has(name) &&
      !name.startsWith('@zeus-js/compiler-native-')
    ) {
      throw new Error('Unexpected plugin dependency ' + name)
    }
  }
}

/** Run from the isolated consumer, with no workspace resolution or TS loader. */
export function probeRuntime(
  directory: string,
  framework: 'react' | 'vue',
): void {
  const wrapper = '@zeus-js/output-' + framework + '-wrapper'
  const forbidden = [
    ...expectedTools,
    '@zeus-js/compiler',
    '@zeus-js/vite-plugin',
    'vite',
    'rollup',
    'rolldown',
  ]
  const result = execFileSync(
    process.execPath,
    [
      '--input-type=module',
      '-e',
      `
    import { createRequire } from 'node:module'
    const wrapper = ${JSON.stringify(wrapper)}
    const runtime = import.meta.resolve(wrapper + '/runtime')
    const renderer = import.meta.resolve(wrapper + '/renderer')
    const require = createRequire(runtime)
    for (const tool of ${JSON.stringify(forbidden)}) {
      try {
        require.resolve(tool)
        throw new Error('Runtime unexpectedly resolves ' + tool)
      } catch (error) {
        if (error.code !== 'MODULE_NOT_FOUND') throw error
      }
    }
    globalThis.HTMLElement = class HTMLElement {}
    const api = await import(runtime)
    const adapters = await import(renderer)
    const react = ${framework === 'react'}
    const options = { tagName: 'x-probe', defineCustomElement: () => class extends HTMLElement {} }
    const component = react
      ? api.createComponent({ ...options, react: (await import('react')).default })
      : api.defineContainer(options)
    if (!component || !['object', 'function'].includes(typeof component)) throw new Error('No component returned')
    const makeRenderer = react ? adapters.createReactRenderer : adapters.createVueRenderer
    if (!makeRenderer(() => null)) throw new Error('No renderer returned')
    console.log(JSON.stringify([runtime, renderer]))
  `,
    ],
    {
      cwd: directory,
      encoding: 'utf8',
      stdio: 'pipe',
      timeout: 30_000,
      env: { ...process.env, NODE_PATH: '', NODE_OPTIONS: '' },
    },
  )
  // Check static and literal dynamic imports, even in paths the probe did not run.
  const permitted = framework === 'react' ? ['react', 'react-dom'] : ['vue']
  for (const url of JSON.parse(result) as string[]) {
    const entry = fileURLToPath(url)
    const root = fs.realpathSync(path.join(directory, 'node_modules', wrapper))
    if (!entry.startsWith(root + path.sep))
      throw new Error('Unexpected wrapper location ' + entry)
    const code = fs.readFileSync(entry, 'utf8')
    for (const { fileName } of ts.preProcessFile(code, true, true)
      .importedFiles) {
      if (
        !permitted.some(
          name => fileName === name || fileName.startsWith(name + '/'),
        )
      ) {
        throw new Error(entry + ' imports ' + fileName)
      }
    }
  }
}
