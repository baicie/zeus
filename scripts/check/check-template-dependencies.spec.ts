import { describe, expect, it } from 'vitest'

import {
  findUnpublishedTemplateDependencies,
  getTemplateVersionPolicyErrors,
} from './check-template-dependencies'

describe('findUnpublishedTemplateDependencies', () => {
  const requirements = [
    {
      template: 'basic-ts',
      packageName: '@zeus-js/zeus',
      range: '^0.1.0',
    },
    {
      template: 'basic-ts',
      packageName: '@zeus-js/vite-plugin',
      range: '^0.0.5',
    },
  ]

  it('accepts template ranges satisfied by published versions', () => {
    expect(
      findUnpublishedTemplateDependencies(
        requirements,
        new Map([
          ['@zeus-js/zeus', ['0.1.0']],
          ['@zeus-js/vite-plugin', ['0.0.4', '0.0.5']],
        ]),
      ),
    ).toEqual([])
  })

  it('reports template ranges with no published match', () => {
    expect(
      findUnpublishedTemplateDependencies(
        requirements,
        new Map([
          ['@zeus-js/zeus', ['0.1.0']],
          ['@zeus-js/vite-plugin', ['0.0.4']],
        ]),
      ),
    ).toEqual([requirements[1]])
  })
})

describe('template version policy', () => {
  it('allows a paired UI release to differ from Core', () => {
    expect(
      getTemplateVersionPolicyErrors([
        {
          template: 'basic-ts',
          packageName: '@zeus-js/zeus',
          range: '0.2.0-rc.11',
        },
        {
          template: 'webc-consumer-ts',
          packageName: '@zeus-web/button',
          range: '0.2.0-rc.12',
        },
      ]),
    ).toEqual([])
  })

  it('rejects ranges even when a published stable version satisfies them', () => {
    expect(
      getTemplateVersionPolicyErrors([
        {
          template: 'application-ts',
          packageName: '@zeus-js/zeus',
          range: '^0.1.0',
        },
      ]),
    ).toEqual([
      'application-ts: @zeus-js/zeus must pin an exact published version, got ^0.1.0',
    ])
  })

  it('rejects multiple UI versions and non-exact UI pins', () => {
    expect(
      getTemplateVersionPolicyErrors([
        {
          template: 'webc-consumer-ts',
          packageName: '@zeus-web/button',
          range: '0.2.0-rc.12',
        },
        {
          template: 'admin-ts',
          packageName: '@zeus-web/input',
          range: '^0.2.0-rc.11',
        },
      ]),
    ).toEqual([
      'admin-ts: @zeus-web/input must pin an exact published version, got ^0.2.0-rc.11',
      'Templates must use one Zeus UI version, got 0.2.0-rc.12, ^0.2.0-rc.11',
    ])
  })

  it('rejects mixing framework runtime and toolchain versions', () => {
    expect(
      getTemplateVersionPolicyErrors([
        {
          template: 'application-ts',
          packageName: '@zeus-js/zeus',
          range: '0.1.1-beta.18',
        },
        {
          template: 'component-library-ts',
          packageName: '@zeus-js/web-c',
          range: '0.1.0',
        },
      ]),
    ).toEqual([
      'Templates must use one Zeus framework version, got 0.1.1-beta.18, 0.1.0',
    ])
  })

  it('allows the independently versioned Vite plugin with a pinned framework', () => {
    expect(
      getTemplateVersionPolicyErrors([
        {
          template: 'application-ts',
          packageName: '@zeus-js/zeus',
          range: '0.1.1-beta.18',
        },
        {
          template: 'application-ts',
          packageName: '@zeus-js/vite-plugin',
          range: '0.0.5',
        },
        {
          template: 'component-library-ts',
          packageName: '@zeus-js/runtime-dom',
          range: '0.1.1-beta.18',
        },
      ]),
    ).toEqual([])
  })
})
