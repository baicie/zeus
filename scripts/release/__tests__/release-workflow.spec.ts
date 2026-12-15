import { existsSync, readFileSync } from 'node:fs'
import { resolve } from 'node:path'

const root = resolve(import.meta.dirname, '../../..')

describe('release workflows', () => {
  it('verifies the scaffold UI checkout before applying candidate overrides and checks its pins', () => {
    const workflow = readFileSync(
      resolve(root, '.github/workflows/ci.yml'),
      'utf8',
    )
    const job = workflow
      .split('\n  create-zeus-candidates:')[1]!
      .split(/\n  [\w-]+:/)[0]!
    expect(job).toContain('--print-ui-pair')
    expect(job).toContain('pnpm check:ui-pairing')
    expect(job.indexOf('pnpm check:ui-pairing')).toBeLessThan(
      job.indexOf('pnpm check:create-zeus-candidate:prepare'),
    )
    expect(job).toContain('--require-commit')
    expect(job).toContain('--require-pin-match')
  })

  it('keeps the shared canary channel main-only and globally serialized', () => {
    const workflow = readFileSync(
      resolve(root, '.github/workflows/release-canary.yml'),
      'utf8',
    )

    expect(workflow).toContain('branches:\n      - main')
    expect(workflow).not.toMatch(
      /- (feat|fix|refactor|chore|docs|test|release|hotfix)\/\*\*/,
    )
    expect(workflow).toContain('group: npm-release')
    expect(workflow).toContain('cancel-in-progress: false')
    expect(workflow).toContain("github.ref == 'refs/heads/main'")
    expect(workflow).toContain('release-preflight:')
    expect(workflow).not.toContain('pnpm release:verify:native-latest')
    expect(workflow).toContain('needs: release-preflight')
  })

  it('serializes Canary and tagged releases through one npm writer lock', () => {
    for (const file of ['release-canary.yml', 'release.yml']) {
      const workflow = readFileSync(
        resolve(root, `.github/workflows/${file}`),
        'utf8',
      )

      expect(workflow).toContain('group: npm-release')
      expect(workflow).toContain('cancel-in-progress: false')
    }
  })

  it('guards the main head before canary publication', () => {
    const workflow = readFileSync(
      resolve(root, '.github/workflows/release-canary.yml'),
      'utf8',
    )

    expect(workflow).toContain('pnpm release:verify:main-head')
    expect(workflow.indexOf('pnpm release:verify:main-head')).toBeLessThan(
      workflow.indexOf('pnpm release:canary'),
    )
    expect(workflow).toContain('pnpm release:promote:canary')
    expect(workflow).toContain('--tag "$ZEUS_CANARY_STAGING_TAG"')
    expect(workflow.indexOf('--tag "$ZEUS_CANARY_STAGING_TAG"')).toBeLessThan(
      workflow.indexOf('pnpm release:promote:canary'),
    )
  })

  it('publishes tagged releases to the computed dist-tag', () => {
    const workflow = readFileSync(
      resolve(root, '.github/workflows/release.yml'),
      'utf8',
    )

    expect(workflow).toContain(
      '--tag "${{ steps.release-version.outputs.dist-tag }}"',
    )
    expect(workflow.indexOf('pnpm release --publishOnly')).toBeLessThan(
      workflow.indexOf('--tag "${{ steps.release-version.outputs.dist-tag }}"'),
    )
  })

  it('keeps dist-tag repair manual, protected and serialized with publishing', () => {
    const workflow = readFileSync(
      resolve(root, '.github/workflows/repair-dist-tags.yml'),
      'utf8',
    )

    expect(workflow).toContain('workflow_dispatch:')
    expect(workflow).toContain('default: dry-run')
    /*
     * Repair runs in `Release` alongside publishing. R13 gave it a separate
     * environment because `Release` was tag-only and repair runs from main;
     * `Release` now admits main, and a second environment holding the same
     * token narrowed nothing.
     */
    expect(workflow).toContain('environment: Release')
    expect(workflow).toContain('group: npm-release')
    expect(workflow).not.toContain('\n  push:')
    expect(workflow).not.toContain('\n  pull_request:')
    expect(workflow).toContain('repair-latest-tags.ts --apply')
  })

  it('checks dist-tags and registry installation after publication', () => {
    for (const file of ['release-canary.yml', 'release.yml']) {
      const workflow = readFileSync(
        resolve(root, `.github/workflows/${file}`),
        'utf8',
      )

      expect(workflow).toContain('pnpm release:verify:dist-tags')
      expect(workflow).toContain('pnpm release:smoke:compiler')
      expect(workflow).toContain('--sha "$GITHUB_SHA"')
      expect(workflow).toContain('--workflow-path .github/workflows/')
    }
  })

  it('reruns the native matrix when its release smoke contract changes', () => {
    const workflow = readFileSync(
      resolve(root, '.github/workflows/compiler-native.yml'),
      'utf8',
    )

    for (const path of [
      '.github/workflows/compiler-native.yml',
      'scripts/bundler/build.ts',
      'scripts/release/compiler-smoke-runner.mjs',
      'scripts/release/smoke-compiler-install.ts',
      'scripts/release/sync-native-loader.ts',
      'scripts/release.config.ts',
    ]) {
      expect(workflow).toContain(`- '${path}'`)
    }
  })

  it('builds musl with Zig before running smoke in a real musl runtime', () => {
    const workflow = readFileSync(
      resolve(root, '.github/workflows/compiler-native.yml'),
      'utf8',
    )
    const nativeBuildScript = readFileSync(
      resolve(root, 'scripts/release/build-native-platform.ts'),
      'utf8',
    )

    expect(workflow).toContain('if: matrix.musl != true')
    expect(workflow).toContain('if: matrix.musl == true')
    const nativeContract = workflow.slice(
      workflow.indexOf('Native contract smoke test'),
      workflow.indexOf('Public compiler tarball install smoke'),
    )
    expect(nativeContract).toContain('if: matrix.musl != true')
    expect(workflow).toContain(
      '--container-image node:24.16.0-alpine3.23@sha256:2bdb65ed1dab192432bc31c95f94155ca5ad7fc1392fb7eb7526ab682fa5bf14',
    )
    expect(workflow).toContain(
      'uses: mlugg/setup-zig@d1434d08867e3ee9daa34448df10607b98908d29',
    )
    expect(workflow).toContain('version: 0.14.1')
    expect(workflow).toContain(
      'uses: taiki-e/install-action@07b4745e0c39a41822af610387492e3e53aa222b',
    )
    expect(workflow).toContain('tool: cargo-zigbuild@0.23.0')
    expect(workflow).not.toContain('musl-tools')
    expect(nativeBuildScript).toContain("'--cross-compile'")
    expect(nativeBuildScript).not.toContain(
      'CARGO_TARGET_X86_64_UNKNOWN_LINUX_MUSL_LINKER',
    )
  })

  it('reports compiler build entry failures without top-level await', () => {
    const workflow = readFileSync(
      resolve(root, '.github/workflows/compiler-native.yml'),
      'utf8',
    )
    const buildScript = readFileSync(
      resolve(root, 'scripts/bundler/build.ts'),
      'utf8',
    )

    expect(workflow).toContain('- run: pnpm build compiler')
    expect(workflow).not.toContain("pnpm build 'compiler$'")
    expect(buildScript).toContain('void run().catch(error => {')
    expect(buildScript).toContain('console.error(error)')
    expect(buildScript).toContain('process.exitCode = 1')
    expect(buildScript).not.toMatch(/\nawait run\(\)\n/)
    expect(buildScript).toContain("require.resolve('rolldown/package.json')")
    expect(buildScript).toContain(
      'spawnSync(process.execPath, [rolldownCli, ...args]',
    )
    expect(buildScript).toContain('if (result.status !== 0)')
  })

  it('publishes tagged releases without requiring historical native latest cleanup', () => {
    const workflow = readFileSync(
      resolve(root, '.github/workflows/release.yml'),
      'utf8',
    )

    expect(workflow).not.toContain('pnpm release:verify:native-latest')
    expect(workflow).toContain('pnpm release:verify:tag-source')
    expect(workflow).toContain('pnpm release:precheck')
    expect(workflow).toContain('pnpm release:verify:dist-tags')
    expect(workflow).toContain('--require-provenance')
  })

  /*
   * The release path takes its UI commit from a committed pairing record and
   * its authorisation from a rule engine that reads GitHub itself. Neither
   * needs a repository variable or a hand-produced document, and neither can
   * be satisfied by naming a run id.
   */
  it('pins the UI commit from the committed pairing record', () => {
    const workflow = readFileSync(
      resolve(root, '.github/workflows/release.yml'),
      'utf8',
    )

    expect(workflow).not.toContain('vars.ZEUS_UI_REF')
    expect(workflow).not.toContain('vars.ZEUS_UI_COMMIT')
    expect(workflow).toContain('meta/release/pairing/v${{')
    expect(workflow).toContain('check:ui-pairing')
    expect(workflow).toContain('--require-commit')
    expect(workflow).toContain('ui-pairing.json')
    expect(workflow).toContain('steps.pairing.outputs.ui-commit')
  })

  it('authorises the release from evidence, with no approval artifact', () => {
    const workflow = readFileSync(
      resolve(root, '.github/workflows/release.yml'),
      'utf8',
    )

    expect(workflow).toContain('authorize-release.ts')
    expect(workflow).toContain('release-authorization.json')
    /* Every v1 approval input is gone, not merely unused. */
    expect(workflow).not.toContain('ZEUS_RC_APPROVAL_RUN_ID')
    expect(workflow).not.toContain('ZEUS_RC_APPROVERS')
    expect(workflow).not.toContain('ZEUS_DEPLOYMENT_EVIDENCE_RUN_ID')
    expect(workflow).not.toContain('rc-approval')
    expect(workflow).not.toContain('verify-rc-approval.ts')
    expect(workflow).not.toContain('assemble-rc-evidence.ts')
    expect(workflow).not.toContain('host-deployment-stage2-evidence')
    /*
     * And it runs before anything can publish. The publish step is later in
     * the same job, so a non-zero exit from the authorisation stops it.
     */
    expect(workflow.indexOf('authorize-release.ts')).toBeLessThan(
      workflow.indexOf('pnpm release --publishOnly'),
    )
  })

  it('has no approval workflow left to dispatch', () => {
    expect(existsSync(resolve(root, '.github/workflows/rc-approval.yml'))).toBe(
      false,
    )
    expect(
      existsSync(resolve(root, '.github/workflows/release-governance.yml')),
    ).toBe(false)
  })

  it('keeps a single environment for everything that publishes', () => {
    const workflow = readFileSync(
      resolve(root, '.github/workflows/release.yml'),
      'utf8',
    )
    expect(workflow).toContain('environment: Release')
  })

  /*
   * A first publication's `latest` only starts pointing at the prerelease
   * *after* the publish step. The precheck's `check:latest-tags` runs before
   * it, so nothing in the workflow used to observe the state the release
   * created. This step does, in the run that caused it.
   */
  it('checks npm latest after publishing, not only before', () => {
    const workflow = readFileSync(
      resolve(root, '.github/workflows/release.yml'),
      'utf8',
    )
    const publish = workflow.indexOf('pnpm release --publishOnly')
    const postCheck = workflow.indexOf('Check npm latest after publishing')
    expect(publish).toBeGreaterThan(-1)
    expect(postCheck).toBeGreaterThan(publish)
    /*
     * The step now passes the pairing record and writes a verdict artifact, so
     * the command spans lines. Asserting the old single-line form would pin the
     * shape of the YAML rather than the facts the step needs.
     */
    expect(workflow).toMatch(
      /pnpm check:latest-tags\s*\n?\s*--phase post-publish/,
    )
    expect(workflow).toContain('--version')
    expect(workflow).toContain('--pairing-record')
    expect(workflow).toContain('--policy-out')
    /*
     * The post-publish phase verifies the precheck snapshot came from this
     * run, so it cannot be run without the bindings that check needs.
     */
    expect(workflow).toContain(
      '--snapshot temp/release/latest-precheck-snapshot.json',
    )
    expect(workflow).toContain('--run-id "$GITHUB_RUN_ID"')
  })

  it('collects cross-platform evidence from real CI job metadata', () => {
    const workflow = readFileSync(
      resolve(root, '.github/workflows/ci.yml'),
      'utf8',
    )

    expect(workflow).toContain('cross-platform-evidence:')
    // The collector requires these three jobs by name; evidence describing
    // checks that did not run would be a lie. `impact` was added when change
    // impact analysis arrived, so the assertion checks the required three are
    // still present rather than pinning the whole list.
    const evidenceJob = workflow.slice(
      workflow.indexOf('\n  cross-platform-evidence:\n'),
      workflow.indexOf('\n  docs-build:\n'),
    )
    for (const required of [
      'lint-and-check',
      'packed-consumers',
      'create-zeus-candidates',
    ]) {
      expect(evidenceJob).toContain(required)
    }
    expect(evidenceJob).toMatch(/needs: \[.*impact.*\]/)
    expect(workflow).toContain('collect-cross-platform-evidence.ts')
    expect(workflow).toContain('name: cross-platform-evidence')
  })

  it('dispatches canary only after both registry smoke jobs pass', () => {
    const workflow = readFileSync(
      resolve(root, '.github/workflows/release-canary.yml'),
      'utf8',
    )

    expect(workflow).toContain(
      'needs: [release-canary, compiler-registry-smoke]',
    )
    expect(workflow).toContain(
      'CANARY_VERSION: ${{ needs.release-canary.outputs.version }}',
    )
    const dispatchJob = workflow.slice(workflow.indexOf('dispatch-canary:'))
    expect(dispatchJob.indexOf('pnpm release:verify:main-head')).toBeLessThan(
      dispatchJob.indexOf('gh api --method POST'),
    )
  })

  it('only publishes release tags reachable from main', () => {
    const workflow = readFileSync(
      resolve(root, '.github/workflows/release.yml'),
      'utf8',
    )

    expect(workflow).toContain('fetch-depth: 0')
    expect(workflow).toContain('pnpm release:verify:tag-source')
    expect(workflow.indexOf('pnpm release:verify:tag-source')).toBeLessThan(
      workflow.indexOf('pnpm release:precheck'),
    )
  })

  it('creates a GitHub release only after both registry smoke jobs pass', () => {
    const workflow = readFileSync(
      resolve(root, '.github/workflows/release.yml'),
      'utf8',
    )

    const templates = workflow.slice(
      workflow.indexOf('\n  registry-templates:\n'),
      workflow.indexOf('\n  github-release:\n'),
    )
    expect(templates).toContain('needs: release')
    expect(templates).toContain('npm view')
    expect(templates.indexOf('npm view')).toBeLessThan(
      templates.indexOf(
        'pnpm check:create-zeus-registry --browsers chromium,firefox,webkit',
      ),
    )
    expect(templates).not.toContain('--publishOnly')
    expect(workflow).toContain(
      'needs: [release, compiler-registry-smoke, registry-templates]',
    )
    expect(workflow.indexOf('github-release:')).toBeGreaterThan(
      workflow.indexOf('compiler-registry-smoke:'),
    )
  })

  it('keeps native latest repair manual, confirmed and serialized', () => {
    const workflow = readFileSync(
      resolve(root, '.github/workflows/repair-native-latest.yml'),
      'utf8',
    )

    expect(workflow).toContain('workflow_dispatch:')
    expect(workflow).not.toContain('push:')
    expect(workflow).not.toContain('schedule:')
    expect(workflow).toContain('group: npm-release')
    expect(workflow).toContain("github.ref == 'refs/heads/main'")
    expect(workflow).toContain("format('remove-native-latest:{0}'")
    expect(workflow).toContain('pnpm release:cleanup:native-latest')
    expect(workflow).toContain('--report-file temp/native-latest-cleanup.json')
    expect(workflow).toContain('Upload native latest cleanup report')
    expect(workflow).toContain('actions/upload-artifact@v4')
    expect(workflow).toContain('pnpm release:verify:npm-auth')
    expect(workflow).toContain("NPM_TOKEN_BYPASS_2FA: 'true'")
    expect(workflow.indexOf('pnpm release:verify:npm-auth')).toBeLessThan(
      workflow.indexOf('pnpm release:cleanup:native-latest'),
    )
    expect(workflow).toContain(
      'EXPECTED_VERSION: ${{ inputs.expected_version }}',
    )
    expect(workflow).toContain('CONFIRMATION: ${{ inputs.confirmation }}')
    expect(workflow).not.toMatch(
      /run:[\s\S]*--expected-version "\$\{\{ inputs\.expected_version \}\}"/,
    )
  })

  it('verifies npm write access before every release workflow mutates the registry', () => {
    const workflows = [
      ['release-canary.yml', 'pnpm release:canary'],
      ['release.yml', 'pnpm release --publishOnly'],
    ] as const

    for (const [file, firstWrite] of workflows) {
      const workflow = readFileSync(
        resolve(root, `.github/workflows/${file}`),
        'utf8',
      )

      expect(workflow).toContain('pnpm release:verify:npm-auth')
      expect(workflow.indexOf('pnpm release:verify:npm-auth')).toBeLessThan(
        workflow.indexOf(firstWrite),
      )
      expect(workflow).toContain("NPM_TOKEN_BYPASS_2FA: 'true'")
    }
  })

  it('gates CI, Canary and tagged releases on the production dependency audit', () => {
    const packageJson = JSON.parse(
      readFileSync(resolve(root, 'package.json'), 'utf8'),
    ) as { scripts?: Record<string, string> }
    const ciWorkflow = readFileSync(
      resolve(root, '.github/workflows/ci.yml'),
      'utf8',
    )
    const canaryWorkflow = readFileSync(
      resolve(root, '.github/workflows/release-canary.yml'),
      'utf8',
    )
    const taggedReleaseWorkflow = readFileSync(
      resolve(root, '.github/workflows/release.yml'),
      'utf8',
    )
    const releaseConfig = readFileSync(
      resolve(root, 'scripts/release.config.ts'),
      'utf8',
    )
    // Anchored to the job key (`\n  name:\n`), not a bare `name:` search.
    // `lint-and-check` now also appears as an `outputs:` entry in the `impact`
    // job, and an unanchored search found that line first — the slice then ran
    // from the outputs block and the audit assertions failed for a reason that
    // had nothing to do with the audit.
    const ciGate = ciWorkflow.slice(
      ciWorkflow.indexOf('\n  lint-and-check:\n'),
      ciWorkflow.indexOf('\n  rust-compiler:\n'),
    )
    const canaryGate = canaryWorkflow.slice(
      canaryWorkflow.indexOf('release-preflight:'),
      canaryWorkflow.indexOf('native-prebuild:'),
    )
    const taggedReleaseGate = taggedReleaseWorkflow.slice(
      taggedReleaseWorkflow.indexOf('\n  release:\n'),
      taggedReleaseWorkflow.indexOf('\n  compiler-registry-smoke:\n'),
    )

    expect(packageJson.scripts?.['audit:prod']).toBe(
      'pnpm audit --prod --audit-level=high --registry=https://registry.npmjs.org',
    )
    expect(ciGate).toContain('pnpm audit:prod')
    expect(ciGate.indexOf('pnpm install --frozen-lockfile')).toBeLessThan(
      ciGate.indexOf('pnpm audit:prod'),
    )
    expect(canaryGate).toContain('pnpm audit:prod')
    expect(canaryGate).not.toContain('pnpm release:verify:native-latest')
    expect(releaseConfig).toContain("['pnpm', 'audit:prod']")
    expect(taggedReleaseGate).toContain('pnpm release:precheck')
    expect(taggedReleaseGate).toContain('pnpm release --publishOnly')
    expect(taggedReleaseGate.indexOf('pnpm release:precheck')).toBeLessThan(
      taggedReleaseGate.indexOf('pnpm release --publishOnly'),
    )
  })

  it('verifies the promoted canary before best-effort staging cleanup', () => {
    const workflow = readFileSync(
      resolve(root, '.github/workflows/release-canary.yml'),
      'utf8',
    )

    const verify = workflow.indexOf(
      'Verify promoted Canary dist-tags and provenance',
    )
    const cleanup = workflow.indexOf('Clean Canary staging dist-tags')
    expect(verify).toBeGreaterThan(-1)
    expect(cleanup).toBeGreaterThan(verify)

    const cleanupStep = workflow.slice(cleanup)
    expect(cleanupStep).toContain('continue-on-error: true')
    expect(cleanupStep).toContain('pnpm release:cleanup:canary-staging')
  })

  describe('native matrix triggers', () => {
    const native = readFileSync(
      resolve(root, '.github/workflows/compiler-native.yml'),
      'utf8',
    )
    const triggers = native.slice(0, native.indexOf('\npermissions:'))
    const pushBlock = /^ {2}push:\n((?: {4}.*\n)+)/m.exec(triggers)?.[1]
    const pullBlock = /^ {2}pull_request:\n((?: {4}.*\n)+)/m.exec(triggers)?.[1]
    const callBlock = /^ {2}workflow_call:\n/m.exec(triggers)?.[0]
    const dispatchBlock = /^ {2}workflow_dispatch:\n/m.exec(triggers)?.[0]

    it('pushes main only, so a PR branch builds one matrix per commit', () => {
      // Measured duplicate: 43216543074 (push) and 43216552540 (pull_request)
      // are the same tree `179779a4`; so are 43216215063 / 43216281805 at
      // `6d71343f`. `pull_request` fires on synchronize, so an open PR is
      // still covered exactly once.
      expect(pushBlock).toBeDefined()
      const branches = pushBlock!.split('\n').map(line => line.trim())
      expect(branches.filter(Boolean)).toEqual(['branches:', '- main'])
    })

    it('keeps the validation paths a PR needs', () => {
      expect(pullBlock).toBeDefined()
      for (const path of [
        'crates/**',
        'packages/compiler/compiler/**',
        'packages/compiler/compiler-native/**',
        'scripts/release.config.ts',
        'pnpm-lock.yaml',
      ]) {
        expect(pullBlock).toContain(`- '${path}'`)
      }
    })

    it('keeps workflow_call for release and canary', () => {
      expect(callBlock).toBeDefined()
      for (const file of ['release.yml', 'release-canary.yml']) {
        const caller = readFileSync(
          resolve(root, `.github/workflows/${file}`),
          'utf8',
        )
        expect(caller).toContain(
          'uses: ./.github/workflows/compiler-native.yml',
        )
      }
    })

    it('keeps manual dispatch on any branch', () => {
      expect(dispatchBlock).toBeDefined()
    })

    it('keeps main building its own matrix rather than trusting the canary', () => {
      // A cross-workflow dedupe existed here and was withdrawn. It skipped
      // `main`'s matrix when *any* `release-canary.yml` run existed for the
      // SHA, which is not the same as seven successful platform builds.
      //
      // `7d1031e4` is the counter-example: Release Canary 43249739170 existed
      // and was `failure`, its `native-prebuild / build (aarch64-apple-darwin)`
      // having been `cancelled` with an empty `runner_name` and no steps.
      // Trusting existence would have left that commit with no darwin-arm64
      // validation while reporting green.
      //
      // The safe design and its proof obligations are in
      // `docs/ci/native-matrix-dedup-rfc.md`. This test keeps the guard from
      // coming back without them.
      expect(native).not.toContain('dedupe-against-canary')
      expect(native).not.toContain('canary-builds-this-commit')

      // No job may be gated on another workflow's state, and the matrix must
      // run for every trigger without a `needs:` on a conditional gate.
      const buildJob = native.slice(native.indexOf('\n  build:\n'))
      expect(buildJob).not.toMatch(/^ {4}needs:/m)
      expect(buildJob).not.toMatch(/^ {4}if:/m)
    })

    it('does not query the Actions API, so it needs no extra permission', () => {
      // The withdrawn guard called `gh api .../actions/workflows/...`. This
      // workflow declares only `contents: read`, and every other Actions-API
      // query in the repository declares `actions: read` explicitly
      // (component-host-bench.yml:35, ci.yml:550, host-deployment-stage2.yml:101,
      // release.yml:27, rc-approval.yml:44). The query failed and was swallowed
      // by `|| echo ""`, so the optimization never ran.
      expect(native).not.toContain('gh api')
      expect(native).toContain('permissions:\n  contents: read')
      expect(native).not.toContain('actions: read')
    })

    it('keeps all seven platform targets', () => {
      const targets = [...native.matchAll(/^ {10}- target: (\S+)$/gm)].map(
        m => m[1],
      )
      expect(targets).toEqual([
        'aarch64-apple-darwin',
        'x86_64-apple-darwin',
        'aarch64-unknown-linux-gnu',
        'x86_64-unknown-linux-gnu',
        'x86_64-unknown-linux-musl',
        'aarch64-pc-windows-msvc',
        'x86_64-pc-windows-msvc',
      ])
    })
  })
})
