import { mkdtempSync, rmSync, existsSync, readFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { fileURLToPath } from 'node:url'

import { describe, expect, it } from 'vitest'

import { findWorkspacePackages } from '../../../../scripts/shared/utils'
import { scaffold } from '../src/scaffold'

const repositoryRoot = fileURLToPath(new URL('../../../../', import.meta.url))
const coreVersion = (
  JSON.parse(
    readFileSync(
      join(repositoryRoot, 'packages/core/zeus/package.json'),
      'utf8',
    ),
  ) as {
    version: string
  }
).version
const vitePluginVersion = findWorkspacePackages().find(
  pkg => pkg.name === '@zeus-js/vite-plugin',
)?.packageJson.version
if (typeof vitePluginVersion !== 'string')
  throw new Error('Missing workspace @zeus-js/vite-plugin version')

describe('create-zeus scaffold', () => {
  it('creates basic-ts project', async () => {
    const root = mkdtempSync(join(tmpdir(), 'zeus-'))

    await scaffold({
      root,
      projectName: 'my-app',
      template: 'basic-ts',
    })

    expect(existsSync(join(root, 'package.json'))).toBe(true)
    expect(existsSync(join(root, 'src/main.tsx'))).toBe(true)
    expect(existsSync(join(root, 'vite.config.ts'))).toBe(true)
    expect(existsSync(join(root, 'tsconfig.json'))).toBe(true)
    expect(existsSync(join(root, 'index.html'))).toBe(true)

    const packageJson = JSON.parse(
      readFileSync(join(root, 'package.json'), 'utf-8'),
    )
    expect(packageJson.dependencies['@zeus-js/zeus']).toBe(coreVersion)
    expect(packageJson.devDependencies['@zeus-js/vite-plugin']).toBe(
      vitePluginVersion,
    )

    rmSync(root, {
      recursive: true,
      force: true,
    })
  })

  it('creates web-component-ts project', async () => {
    const root = mkdtempSync(join(tmpdir(), 'zeus-'))

    await scaffold({
      root,
      projectName: 'my-wc-app',
      template: 'web-component-ts',
    })

    expect(existsSync(join(root, 'package.json'))).toBe(true)
    expect(existsSync(join(root, 'src/main.tsx'))).toBe(true)
    expect(existsSync(join(root, 'vite.config.ts'))).toBe(true)
    expect(existsSync(join(root, 'index.html'))).toBe(true)

    const packageJson = JSON.parse(
      readFileSync(join(root, 'package.json'), 'utf-8'),
    )
    const viteConfig = readFileSync(join(root, 'vite.config.ts'), 'utf-8')
    expect(packageJson.dependencies['@zeus-js/zeus']).toBe(coreVersion)
    expect(packageJson.devDependencies['@zeus-js/vite-plugin']).toBe(
      vitePluginVersion,
    )
    expect(viteConfig).not.toContain("target: 'web-components'")

    rmSync(root, {
      recursive: true,
      force: true,
    })
  })

  it.each([
    ['application-ts', 'vitest', 'src/app.tsx'],
    ['admin-ts', 'vitest', 'src/app.tsx'],
    ['component-library-ts', '@zeus-js/web-c', 'src/components/greeting.tsx'],
    ['webc-consumer-ts', '@zeus-web/button', 'src/main.ts'],
  ] as const)('creates %s project', async (template, dependency, entry) => {
    const root = mkdtempSync(join(tmpdir(), 'zeus-'))

    await scaffold({
      root,
      projectName: `my-${template}`,
      template,
    })

    const packageJson = JSON.parse(
      readFileSync(join(root, 'package.json'), 'utf-8'),
    )
    const dependencies = {
      ...packageJson.dependencies,
      ...packageJson.devDependencies,
    }

    expect(existsSync(join(root, entry))).toBe(true)
    expect(dependencies[dependency]).toBeTruthy()
    if (template === 'component-library-ts') {
      expect(packageJson.dependencies['@zeus-js/output-react-wrapper']).toBe(
        coreVersion,
      )
      expect(packageJson.dependencies['@zeus-js/output-vue-wrapper']).toBe(
        coreVersion,
      )
      expect(packageJson.dependencies['@zeus-js/runtime-dom']).toBe(coreVersion)
      expect(packageJson.dependencies['@zeus-js/web-c-runtime']).toBe(
        coreVersion,
      )
      expect(packageJson.dependencies.react).toBe('^19.2.7')
      expect(packageJson.dependencies.vue).toBe('^3.5.41')
      expect(packageJson.devDependencies['@types/react']).toBe('^19.2.17')
    }
    expect(packageJson.scripts.build).toBe('vite build')
    expect(packageJson.scripts.check).toBe('tsc --noEmit')
    if (template === 'webc-consumer-ts') {
      expect(packageJson.scripts.test).toBeUndefined()
    } else {
      expect(packageJson.scripts.test).toBe('vitest run')
    }

    rmSync(root, {
      recursive: true,
      force: true,
    })
  })

  it('normalizes project name as package name', async () => {
    const root = mkdtempSync(join(tmpdir(), 'zeus-'))

    await scaffold({
      root,
      projectName: 'My App 123',
      template: 'basic-ts',
    })

    const packageJsonPath = join(root, 'package.json')
    const { readFileSync } = await import('node:fs')
    const json = JSON.parse(readFileSync(packageJsonPath, 'utf-8'))

    expect(json.name).toBe('my-app-123')

    rmSync(root, {
      recursive: true,
      force: true,
    })
  })

  it('refuses to overwrite a non-empty directory without explicit force', async () => {
    const root = mkdtempSync(join(tmpdir(), 'zeus-'))

    // Create a file first
    await scaffold({
      root,
      projectName: 'first',
      template: 'basic-ts',
    })

    // A second generation must not remove existing user files.
    await expect(
      scaffold({
        root,
        projectName: 'second',
        template: 'web-component-ts',
      }),
    ).rejects.toThrow('not empty')

    // The original project survives
    const packageJsonPath = join(root, 'package.json')
    const { readFileSync } = await import('node:fs')
    const json = JSON.parse(readFileSync(packageJsonPath, 'utf-8'))
    expect(json.name).toBe('first')

    rmSync(root, {
      recursive: true,
      force: true,
    })
  })
})
