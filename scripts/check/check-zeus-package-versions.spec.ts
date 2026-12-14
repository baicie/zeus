import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'

import { afterEach, describe, expect, it } from 'vitest'

import { checkZeusPackageVersions } from './check-zeus-package-versions'

const tempRoots: string[] = []

afterEach(() => {
  for (const root of tempRoots.splice(0)) {
    fs.rmSync(root, {
      recursive: true,
      force: true,
    })
  }
})

describe('checkZeusPackageVersions', () => {
  it('passes when all required fixed public @zeus-js packages are aligned and fixed', () => {
    const root = createTempRoot()

    writePackage(root, 'packages/core/zeus/package.json', {
      name: '@zeus-js/zeus',
      version: '0.1.0-beta.6',
    })

    writePackage(root, 'packages/web-c/web-c-runtime/package.json', {
      name: '@zeus-js/web-c-runtime',
      version: '0.1.0-beta.6',
    })

    writePackage(root, 'packages/web-c/output-wc/package.json', {
      name: '@zeus-js/output-wc',
      version: '0.1.0-beta.6',
    })

    const result = checkZeusPackageVersions({
      root,
      fixedPackages: [
        '@zeus-js/zeus',
        '@zeus-js/web-c-runtime',
        '@zeus-js/output-wc',
      ],
    })

    expect(result).toEqual({
      ok: true,
      expectedVersion: '0.1.0-beta.6',
      problems: [],
    })
  })

  it('fails when a fixed package version drifts from @zeus-js/zeus', () => {
    const root = createTempRoot()

    writePackage(root, 'packages/core/zeus/package.json', {
      name: '@zeus-js/zeus',
      version: '0.1.0-beta.6',
    })

    writePackage(root, 'packages/web-c/web-c-runtime/package.json', {
      name: '@zeus-js/web-c-runtime',
      version: '0.2.0',
    })

    const result = checkZeusPackageVersions({
      root,
      fixedPackages: ['@zeus-js/zeus', '@zeus-js/web-c-runtime'],
    })

    expect(result.ok).toBe(false)
    expect(result.expectedVersion).toBe('0.1.0-beta.6')
    expect(result.problems).toContainEqual({
      type: 'version-mismatch',
      packageName: '@zeus-js/web-c-runtime',
      version: '0.2.0',
      expectedVersion: '0.1.0-beta.6',
      file: 'packages/web-c/web-c-runtime/package.json',
    })
  })

  it('fails when a packages/core public @zeus-js package is missing from the fixed group', () => {
    const root = createTempRoot()

    writePackage(root, 'packages/core/zeus/package.json', {
      name: '@zeus-js/zeus',
      version: '0.1.0-beta.6',
    })

    writePackage(root, 'packages/core/new-runtime/package.json', {
      name: '@zeus-js/new-runtime',
      version: '0.1.0-beta.6',
    })

    const result = checkZeusPackageVersions({
      root,
      fixedPackages: ['@zeus-js/zeus'],
    })

    expect(result.ok).toBe(false)
    expect(result.problems).toContainEqual({
      type: 'missing-from-fixed-release-group',
      packageName: '@zeus-js/new-runtime',
      version: '0.1.0-beta.6',
      expectedVersion: '0.1.0-beta.6',
      file: 'packages/core/new-runtime/package.json',
    })
  })

  it('fails when a packages/web-c public @zeus-js package is missing from the fixed group', () => {
    const root = createTempRoot()

    writePackage(root, 'packages/core/zeus/package.json', {
      name: '@zeus-js/zeus',
      version: '0.1.0-beta.6',
    })

    writePackage(root, 'packages/web-c/output-new/package.json', {
      name: '@zeus-js/output-new',
      version: '0.1.0-beta.6',
    })

    const result = checkZeusPackageVersions({
      root,
      fixedPackages: ['@zeus-js/zeus'],
    })

    expect(result.ok).toBe(false)
    expect(result.problems).toContainEqual({
      type: 'missing-from-fixed-release-group',
      packageName: '@zeus-js/output-new',
      version: '0.1.0-beta.6',
      expectedVersion: '0.1.0-beta.6',
      file: 'packages/web-c/output-new/package.json',
    })
  })

  it('allows standalone public @zeus-js packages outside required fixed roots', () => {
    const root = createTempRoot()

    writePackage(root, 'packages/core/zeus/package.json', {
      name: '@zeus-js/zeus',
      version: '0.1.0-beta.6',
    })

    writePackage(root, 'packages/tooling/vite-plugin/package.json', {
      name: '@zeus-js/vite-plugin',
      version: '0.0.2',
    })

    writePackage(root, 'packages/create/create-zeus/package.json', {
      name: 'create-zeus',
      version: '0.1.0-alpha.2',
    })

    const result = checkZeusPackageVersions({
      root,
      fixedPackages: ['@zeus-js/zeus'],
    })

    expect(result.ok).toBe(true)
  })

  it('fails when zeusFixedPackages references a package that does not exist', () => {
    const root = createTempRoot()

    writePackage(root, 'packages/core/zeus/package.json', {
      name: '@zeus-js/zeus',
      version: '0.1.0-beta.6',
    })

    const result = checkZeusPackageVersions({
      root,
      fixedPackages: ['@zeus-js/zeus', '@zeus-js/missing'],
    })

    expect(result.ok).toBe(false)
    expect(result.problems).toContainEqual({
      type: 'fixed-package-not-found',
      packageName: '@zeus-js/missing',
      expectedVersion: '0.1.0-beta.6',
    })
  })

  it('ignores private packages and non @zeus-js packages', () => {
    const root = createTempRoot()

    writePackage(root, 'packages/core/zeus/package.json', {
      name: '@zeus-js/zeus',
      version: '0.1.0-beta.6',
    })

    writePackage(root, 'packages/core/private-helper/package.json', {
      name: '@zeus-js/private-helper',
      version: '999.0.0',
      private: true,
    })

    writePackage(root, 'packages/core/external/package.json', {
      name: 'external-helper',
      version: '999.0.0',
    })

    const result = checkZeusPackageVersions({
      root,
      fixedPackages: ['@zeus-js/zeus'],
    })

    expect(result.ok).toBe(true)
  })

  it('checks the current scaffold pair without changing the tagged release pair', () => {
    const root = createTempRoot()
    const coreVersion = '0.2.0-rc.11'
    const uiVersion = '0.2.0-rc.12'
    writePackage(root, 'packages/core/zeus/package.json', {
      name: '@zeus-js/zeus',
      version: coreVersion,
    })
    writePackage(root, `meta/release/pairing/v${coreVersion}.json`, {
      coreVersion,
      uiVersion: coreVersion,
      uiCommit: 'a'.repeat(40),
    })
    writePackage(root, 'meta/contracts/create-zeus-ui.json', {
      coreVersion,
      uiVersion,
      uiCommit: 'b'.repeat(40),
    })
    const file =
      'packages/create/create-zeus/templates/webc-consumer-ts/package.json'
    const check = () =>
      checkZeusPackageVersions({ root, fixedPackages: ['@zeus-js/zeus'] })
    writePackage(root, file, {
      dependencies: { '@zeus-web/button': uiVersion },
    })
    expect(check().problems).toEqual([])
    writePackage(root, file, {
      dependencies: { '@zeus-web/button': coreVersion },
    })
    expect(check().problems).toEqual([
      {
        type: 'template-pin-mismatch',
        packageName: '@zeus-web/button',
        version: coreVersion,
        expectedVersion: uiVersion,
        file,
      },
    ])
  })

  it('verifies a Canary against the resolved published UI and rejects a stale pin', () => {
    const root = createTempRoot()
    const uiVersion = '0.2.0-rc.12'
    writePackage(root, 'packages/core/zeus/package.json', {
      name: '@zeus-js/zeus',
      version: '0.2.0-canary.20261208.526.1.d92b4ee7',
    })
    const file =
      'packages/create/create-zeus/templates/webc-consumer-ts/package.json'
    const options = { root, fixedPackages: ['@zeus-js/zeus'], uiVersion }
    writePackage(root, file, {
      dependencies: { '@zeus-web/button': uiVersion },
    })
    expect(checkZeusPackageVersions(options).ok).toBe(true)
    expect(
      checkZeusPackageVersions({ ...options, uiVersion: '0.2.0-rc.13' })
        .problems,
    ).toContainEqual({
      type: 'template-pin-mismatch',
      packageName: '@zeus-web/button',
      version: uiVersion,
      expectedVersion: '0.2.0-rc.13',
      file,
    })
  })

  it('rejects a create-zeus template pin that did not move with the pair', () => {
    const root = createTempRoot()
    writePackage(root, 'packages/core/zeus/package.json', {
      name: '@zeus-js/zeus',
      version: '0.2.0-rc.11',
    })
    writePackage(
      root,
      'packages/create/create-zeus/templates/webc-consumer-ts/package.json',
      {
        name: 'template',
        dependencies: { '@zeus-web/button': '0.2.0-rc.10' },
      },
    )
    const result = checkZeusPackageVersions({
      root,
      fixedPackages: ['@zeus-js/zeus'],
    })
    expect(result.ok).toBe(false)
    expect(result.problems).toContainEqual({
      type: 'template-pin-mismatch',
      packageName: '@zeus-web/button',
      version: '0.2.0-rc.10',
      expectedVersion: '0.2.0-rc.11',
      file: 'packages/create/create-zeus/templates/webc-consumer-ts/package.json',
    })
  })
})

function createTempRoot(): string {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'zeus-version-check-'))
  tempRoots.push(root)
  return root
}

function writePackage(
  root: string,
  relativePath: string,
  packageJson: Record<string, unknown>,
): void {
  const file = path.join(root, relativePath)

  fs.mkdirSync(path.dirname(file), {
    recursive: true,
  })

  fs.writeFileSync(file, `${JSON.stringify(packageJson, null, 2)}\n`)
}
