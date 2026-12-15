import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { assertPluginTree, probeRuntime } from '../runtime-consumer'

const temporary: string[] = []

function fixture(source?: string): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zeus-probe-'))
  temporary.push(root)
  const wrapper = path.join(root, 'node_modules/@zeus-js/output-vue-wrapper')
  fs.mkdirSync(wrapper, { recursive: true })
  fs.writeFileSync(
    path.join(wrapper, 'package.json'),
    JSON.stringify({
      type: 'module',
      exports: { './runtime': './runtime.js', './renderer': './renderer.js' },
    }),
  )
  if (source) fs.writeFileSync(path.join(wrapper, 'runtime.js'), source)
  fs.writeFileSync(
    path.join(wrapper, 'renderer.js'),
    'export const createVueRenderer = () => ({})',
  )
  return root
}

afterEach(() => {
  for (const root of temporary.splice(0))
    fs.rmSync(root, { recursive: true, force: true })
})

describe('wrapper dependency probes', () => {
  it('rejects a new tool and an incomplete installation', () => {
    const installed = [
      '@zeus-js/output-react-wrapper',
      '@zeus-js/output-vue-wrapper',
      'typescript',
      '@zeus-js/bundler-plugin',
      '@zeus-js/component-analyzer',
      '@zeus-js/component-dts',
      '@zeus-js/compiler-native',
    ]
    expect(() => assertPluginTree(installed)).not.toThrow()
    expect(() => assertPluginTree([...installed, '@zeus-js/compiler'])).toThrow(
      '@zeus-js/compiler',
    )
    expect(() => assertPluginTree(installed.slice(1))).toThrow(
      '@zeus-js/output-react-wrapper',
    )
  })

  it('exercises runtime exports and rejects missing or tool-dependent artifacts', () => {
    const source = 'export const defineContainer = () => ({})'
    expect(() => probeRuntime(fixture(source), 'vue')).not.toThrow()
    expect(() => probeRuntime(fixture(), 'vue')).toThrow('runtime.js')
    expect(() =>
      probeRuntime(fixture("import 'typescript'; " + source), 'vue'),
    ).toThrow('typescript')
    expect(() =>
      probeRuntime(
        fixture("const load = () => import('vite'); " + source),
        'vue',
      ),
    ).toThrow('imports vite')
  })

  it('rejects a supposedly isolated environment that can resolve a build tool', () => {
    const root = fixture('export const defineContainer = () => ({})')
    const tool = path.join(root, 'node_modules/typescript')
    fs.mkdirSync(tool)
    fs.writeFileSync(path.join(tool, 'index.js'), '')
    expect(() => probeRuntime(root, 'vue')).toThrow(
      'unexpectedly resolves typescript',
    )
  })
})
