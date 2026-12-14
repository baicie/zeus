import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import {
  readCreateZeusUiPair,
  syncCreateZeusVersions,
} from '../create-zeus-versions'

const roots: string[] = []

function fixture(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zeus-create-versions-'))
  roots.push(root)
  const templates = path.join(root, 'packages/create/create-zeus/templates')
  fs.mkdirSync(path.join(templates, 'basic-ts'), { recursive: true })
  fs.mkdirSync(path.join(templates, 'webc-consumer-ts'), { recursive: true })
  fs.mkdirSync(path.join(root, 'packages/tooling/vite-plugin'), {
    recursive: true,
  })
  fs.writeFileSync(
    path.join(root, 'packages/tooling/vite-plugin/package.json'),
    JSON.stringify({ name: '@zeus-js/vite-plugin', version: '0.0.6' }),
  )
  fs.writeFileSync(
    path.join(templates, 'basic-ts/package.json'),
    JSON.stringify({
      dependencies: { '@zeus-js/zeus': '0.1.1-beta.20' },
      devDependencies: { '@zeus-js/vite-plugin': '0.0.5' },
    }),
  )
  fs.writeFileSync(
    path.join(templates, 'webc-consumer-ts/package.json'),
    JSON.stringify({
      dependencies: { '@zeus-web/button': '0.1.0-beta.34' },
    }),
  )
  return root
}

afterEach(() => {
  for (const root of roots.splice(0))
    fs.rmSync(root, { recursive: true, force: true })
})

describe('create-zeus template version sync', () => {
  it('uses the new release pair when the scaffold contract targets an older Core', () => {
    const root = fixture()
    const contract = path.join(root, 'meta/contracts/create-zeus-ui.json')
    const coreVersion = '0.2.0-rc.13'
    const release = path.join(root, `meta/release/pairing/v${coreVersion}.json`)
    const pair = {
      coreVersion,
      uiVersion: '0.2.0-rc.14',
      uiCommit: 'a'.repeat(40),
    }
    fs.mkdirSync(path.dirname(contract), { recursive: true })
    fs.mkdirSync(path.dirname(release), { recursive: true })
    fs.writeFileSync(
      contract,
      JSON.stringify({
        coreVersion: '0.2.0-rc.11',
        uiVersion: '0.2.0-rc.12',
        uiCommit: 'b'.repeat(40),
      }),
    )
    fs.writeFileSync(release, JSON.stringify(pair))
    expect(readCreateZeusUiPair(root, coreVersion)).toEqual(pair)
    syncCreateZeusVersions({ root, coreVersion })
    expect(
      syncCreateZeusVersions({
        root,
        coreVersion,
        uiVersion: pair.uiVersion,
        check: true,
      }),
    ).toEqual([])
  })

  it('rejects an unpinned UI branch and a range before modifying any template', () => {
    const root = fixture()
    const coreVersion = '0.2.0-rc.11'
    const file = path.join(root, 'meta/contracts/create-zeus-ui.json')
    fs.mkdirSync(path.dirname(file), { recursive: true })
    fs.writeFileSync(
      file,
      JSON.stringify({
        coreVersion,
        uiVersion: '0.2.0-rc.12',
        uiCommit: 'main',
      }),
    )
    expect(() => syncCreateZeusVersions({ root, coreVersion })).toThrow(
      /Invalid create-zeus UI pair/,
    )
    expect(() =>
      syncCreateZeusVersions({ root, coreVersion, uiVersion: '^0.2.0' }),
    ).toThrow(/exact create-zeus UI version/)
  })

  it('reports stale Core, vite-plugin and UI pins without mutating in check mode', () => {
    const root = fixture()
    const basic = path.join(
      root,
      'packages/create/create-zeus/templates/basic-ts/package.json',
    )
    const before = fs.readFileSync(basic, 'utf8')
    const mismatches = syncCreateZeusVersions({
      root,
      coreVersion: '0.2.0-rc.0',
      uiVersion: '0.1.0-rc.0',
      check: true,
    })

    const relative = (...parts: string[]) => path.join(...parts)
    expect(mismatches).toEqual(
      expect.arrayContaining([
        `${relative('packages', 'create', 'create-zeus', 'templates', 'basic-ts', 'package.json')}: @zeus-js/zeus 0.1.1-beta.20 != 0.2.0-rc.0`,
        `${relative('packages', 'create', 'create-zeus', 'templates', 'basic-ts', 'package.json')}: @zeus-js/vite-plugin 0.0.5 != 0.0.6`,
        `${relative('packages', 'create', 'create-zeus', 'templates', 'webc-consumer-ts', 'package.json')}: @zeus-web/button 0.1.0-beta.34 != 0.1.0-rc.0`,
      ]),
    )
    expect(fs.readFileSync(basic, 'utf8')).toBe(before)
  })

  it('rewrites every pin when check mode is off', () => {
    const root = fixture()
    const mismatches = syncCreateZeusVersions({
      root,
      coreVersion: '0.2.0-rc.0',
      uiVersion: '0.1.0-rc.0',
    })
    expect(mismatches).toHaveLength(3)
    const basic = JSON.parse(
      fs.readFileSync(
        path.join(
          root,
          'packages/create/create-zeus/templates/basic-ts/package.json',
        ),
        'utf8',
      ),
    ) as {
      dependencies: Record<string, string>
      devDependencies: Record<string, string>
    }
    expect(basic.dependencies['@zeus-js/zeus']).toBe('0.2.0-rc.0')
    expect(basic.devDependencies['@zeus-js/vite-plugin']).toBe('0.0.6')
    const consumer = JSON.parse(
      fs.readFileSync(
        path.join(
          root,
          'packages/create/create-zeus/templates/webc-consumer-ts/package.json',
        ),
        'utf8',
      ),
    ) as { dependencies: Record<string, string> }
    expect(consumer.dependencies['@zeus-web/button']).toBe('0.1.0-rc.0')
  })
})
