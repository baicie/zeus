# Zeus 发版流程

本文档描述 Zeus 项目的完整发版流程，包括版本管理、发布通道、质量门禁和 CI/CD 自动化。

## 1. 项目概览

| 项目          | 说明                                      |
| ------------- | ----------------------------------------- |
| **包管理器**  | pnpm 10.33.4（通过 `preinstall` 强制）    |
| **工作区**    | pnpm workspaces + catalog                 |
| **构建工具**  | 自定义 Rolldown 构建系统                  |
| **版本管理**  | Changesets                                |
| **Node 要求** | ^22.18.0 \|\| >=24.11.0                   |
| **当前版本**  | 以 `packages/core/zeus/package.json` 为准 |
| **开发模型**  | Trunk-based（main 为单一主干）            |

### 工作区结构

```yaml
packages:
  - 'packages/core/*' # shared, signal, runtime-dom, compiler, zeus
  - 'packages/devtools/*' # vite-plugin, create-zeus
  - 'packages/web-c/*' # web-c, web-c-runtime, bundler-plugin, ...
  - 'packages/create/*' # zeus-ui, registry
  - 'examples/*'
  - 'scripts/bench/fixtures/*'
  - 'docs'
```

根目录 `package.json` 中的 npm scripts 定义了所有构建和发版相关的命令入口：

```json
{
  "scripts": {
    "dev": "tsx scripts/bundler/build.ts --watch",
    "build": "tsx scripts/bundler/build.ts",
    "build-dts": "tsc -p tsconfig.build.json --noCheck && rollup -c ./scripts/bundler/rollup.dts.config.ts",
    "clean": "rimraf --glob 'packages/*/dist' ... temp .eslintcache",
    "check": "tsc --incremental --noEmit",
    "check:branch": "tsx scripts/check/check-branch-name.ts",
    "check:cjs": "tsx scripts/check/check-package-cjs.ts && tsx scripts/check/check-compiler-cjs.ts",
    "check:exports": "tsx scripts/check/check-package-exports.ts",
    "check:release-artifacts": "tsx scripts/check/check-release-artifacts.ts",
    "lint": "eslint --cache .",
    "format": "prettier --write --cache .",
    "format-check": "prettier --check --cache .",
    "test-unit": "vitest --run --project 'unit*'",
    "size:ci": "tsx scripts/size/size-report.ts --ci",
    "docs:build": "pnpm -C docs build",
    "examples:check:all": "tsx scripts/check/check-examples.ts",
    "release": "tsx scripts/release/release.ts",
    "release:publishOnly": "tsx scripts/release/release.ts --publishOnly",
    "release:precheck": "tsx scripts/release/release-precheck.ts",
    "release:retry-tag": "tsx scripts/release/retry-release-tag.ts",
    "release:dry": "tsx scripts/release/release.ts --dry --skipGit",
    "release:canary": "tsx scripts/release/release-canary.ts",
    "release:promote:canary": "tsx scripts/release/promote-canary.ts",
    "release:cleanup:canary-staging": "tsx scripts/release/promote-canary.ts --cleanup",
    "release:cleanup:native-latest": "tsx scripts/release/cleanup-native-latest.ts",
    "release:verify:native-latest": "tsx scripts/release/verify-native-latest.ts",
    "release:verify:published": "tsx scripts/release/verify-published.ts",
    "release:verify:main-head": "tsx scripts/release/verify-main-head.ts",
    "release:verify:tag-source": "tsx scripts/release/verify-tag-source.ts",
    "release:verify:dist-tags": "tsx scripts/release/verify-dist-tags.ts",
    "release:smoke:compiler": "tsx scripts/release/smoke-compiler-install.ts",
    "api:snapshot": "tsx scripts/api/write-api-snapshots.ts",
    "api:check": "tsx scripts/api/check-api-snapshots.ts"
  }
}
```

当前 fixed group 还包含 `@zeus-js/compiler-native` 及七个按平台拆分的
`@zeus-js/compiler-native-*` 包；它们与 `@zeus-js/compiler` 使用同一版本，且只能在
native matrix 产物恢复完成后发布。

## 2. 发布通道

Zeus 维护两类发布通道：

| 通道               | 触发方式                            | 发布目标                 | 用途          |
| ------------------ | ----------------------------------- | ------------------------ | ------------- |
| **Tagged Release** | 推送 git tag `v*`                   | npm alpha/beta/rc/latest | 预发布/正式版 |
| **Canary**         | 推送到 `main`，或在 `main` 手动触发 | npm canary               | 持续集成验证  |

## 3. Changesets 配置

### 3.1 配置文件

`.changeset/config.json`：

```json
{
  "$schema": "https://unpkg.com/@changesets/config@3.1.1/schema.json",
  "commit": false,
  "fixed": [
    [
      "@zeus-js/shared",
      "@zeus-js/compiler-shared",
      "@zeus-js/compiler-native",
      "@zeus-js/compiler-native-darwin-arm64",
      "@zeus-js/compiler-native-darwin-x64",
      "@zeus-js/compiler-native-linux-arm64-gnu",
      "@zeus-js/compiler-native-linux-x64-gnu",
      "@zeus-js/compiler-native-linux-x64-musl",
      "@zeus-js/compiler-native-win32-arm64-msvc",
      "@zeus-js/compiler-native-win32-x64-msvc",
      "@zeus-js/signal",
      "@zeus-js/runtime-dom",
      "@zeus-js/runtime-ssr",
      "@zeus-js/compiler",
      "@zeus-js/zeus",
      "@zeus-js/bundler-plugin",
      "@zeus-js/component-analyzer",
      "@zeus-js/component-dts",
      "@zeus-js/web-c-runtime",
      "@zeus-js/web-c",
      "@zeus-js/output-wc",
      "@zeus-js/output-react-wrapper",
      "@zeus-js/output-vue-wrapper",
      "@zeus-js/output-css",
      "@zeus-js/output-icons"
    ]
  ],
  "linked": [],
  "access": "public",
  "baseBranch": "main",
  "updateInternalDependencies": "patch",
  "ignore": [
    "@zeus-js/vite-plugin",
    "@zeus-js/docs",
    "@zeus-ui/registry",
    "@zeus-bench/component-host",
    "@zeus-ui/headless",
    "zeus-ui",
    "create-zeus"
  ]
}
```

### 3.2 包分组策略

**Fixed 组（同步版本）**：29 个核心包共享同一版本号，任何一个有变更都统一升级。

**Ignored 组（不发版）**：以下包不参与 npm 发布：

- `@zeus-js/vite-plugin` — 实验性
- `@zeus-js/docs` — 文档站，非 npm 包
- `@zeus-ui/registry` / `zeus-ui` / `@zeus-ui/headless` — 未发布
- `@zeus-bench/component-host` — benchmark 工具
- `create-zeus` — 脚手架工具

### 3.3 使用 Changesets

提交用户可见变更前，需要在 `.changeset/` 目录下创建一个 changeset 文件：

```bash
pnpm changeset
```

`.changeset/release.md` 是发布工具生成并清理 synthetic changeset 的保留路径，不得手工创建或提交。

文件格式（frontmatter + 描述）：

```markdown
---
'@zeus-js/compiler': minor
'@zeus-js/runtime-dom': patch
---

fix(compiler): preserve boolean attributes in JSX transform
```

版本类型遵循 semver：

- `major` — 破坏性变更
- `minor` — 新功能
- `patch` — Bugfix / 类型修复

## 4. Stable 发布流程

### 4.1 完整流程图

```
┌─────────────────────────────────────────────────────────┐
│  开发者本地操作                                          │
├─────────────────────────────────────────────────────────┤
│  1. 创建 changeset 文件                                  │
│     $ pnpm changeset                                    │
│                                                         │
│  2. 提交 PR，合并到 main                                │
│     (CI: lint, type check, build, test, docs)          │
│                                                         │
│  3. 本地执行正式发布命令                                  │
│     $ pnpm release                                      │
│     - 选择版本类型 / 输入自定义版本                        │
│     - 确认 changelog                                    │
│     - 自动 commit + 创建 tag + push                      │
└─────────────────────────────────────────────────────────┘
                          │
                          ▼ tag v* 推送触发
┌─────────────────────────────────────────────────────────┐
│  GitHub Actions: release.yml                            │
├─────────────────────────────────────────────────────────┤
│  4. native platform matrix + tag 来源守卫                  │
│     - Rust/native 构建和平台 tarball 检查                 │
│     - tag/version 匹配且 tag commit 可从 origin/main 到达  │
│                                                         │
│  5. release:precheck                                    │
│     - 完整质量门禁（含 native binary）                    │
│                                                         │
│  6. release --publishOnly --skipBuild                   │
│     - 发布 29 个 fixed group 包                          │
│     - 根据版本号自动选择 npm tag（beta/rc/alpha）          │
│     - 发布到 npm (--access public)                       │
│     - 重试策略：最多 5 次，指数退避                       │
│                                                         │
│  7. 验证版本、dist-tag 和 Sigstore provenance            │
│     - 包、tarball integrity、仓库、workflow、ref、SHA      │
│                                                         │
│  8. Node 22/24 从 npm 安装并执行 Rust compiler smoke      │
│                                                         │
│  9. 全部通过后创建 GitHub Release                         │
└─────────────────────────────────────────────────────────┘
```

### 4.2 release 脚本详解

`scripts/release/release.ts` 是核心发版脚本，完整逻辑如下：

```typescript
// ========== 核心数据结构 ==========

interface ParsedChangeset {
  id: string
  summary: string
  releases: Array<{ name: string; type: string }>
}

// ========== Changeset 解析 ==========

const readChangesets = (): ParsedChangeset[] => {
  // 读取 .changeset/*.md，解析 frontmatter 中的包名+版本类型
  // 以及正文中的变更描述
}

// ========== 统一 Changelog 生成 ==========

const generateUnifiedChangelog = (
  version: string,
  changesets: ParsedChangeset[],
) => {
  // 按 major/minor/patch 分组
  // 生成 ## {version} (date) 格式的 entry
  // 写入根目录 CHANGELOG.md
  // 格式: ### Breaking / Features / Fixes
}

// ========== 清理各包独立 CHANGELOG ==========

const cleanupPackageChangelogs = () => {
  // 删除各 packages/*/CHANGELOG.md
  // 统一只用根目录的 CHANGELOG.md
}

// ========== 固定组版本强制同步 ==========

const forceFixedGroupVersion = (version: string) => {
  // 读取 .changeset/config.json 中的 fixed 数组
  // 遍历固定组中所有包名
  // 将每个包的 package.json.version 强制设为同一版本
}

// ========== CLI 参数解析 ==========

const { values: args, positionals } = parseArgs({
  options: {
    preid: { type: 'string' }, // prerelease id，如 "beta"
    dry: { type: 'boolean' }, // 干跑模式
    tag: { type: 'string' }, // 指定 npm tag
    skipBuild: { type: 'boolean' }, // 跳过构建
    skipGit: { type: 'boolean' }, // 跳过 git 操作
    skipPrompts: { type: 'boolean' }, // 跳过确认
    publish: { type: 'boolean' }, // 是否在脚本内发布
    publishOnly: { type: 'boolean' }, // 仅发布
    registry: { type: 'string' }, // 指定 npm registry
  },
})

// ========== 主流程 (main) ==========

async function main() {
  // 1. 选择版本类型（交互式）或接收 positional 参数
  // 2. 读取 changeset，生成 release.md
  // 3. 执行 pnpm changeset version（更新各包 package.json）
  // 4. 强制固定组版本统一
  // 5. 生成统一 CHANGELOG.md，清理各包 CHANGELOG.md
  // 6. 更新根 package.json 版本
  // 7. 更新 lockfile (pnpm install --prefer-offline)
  // 8. git add + commit + tag + push
  // 9. 提示 CI 将接手 npm 发布
}

// ========== npm 发布逻辑 ==========

async function publishPackages(version: string) {
  const packages = findWorkspacePackages().filter(
    pkg =>
      !pkg.packageJson.private &&
      !changesetIgnore.has(pkg.name) &&
      !changesetIgnore.has(pkg.shortName),
  )
  for (const pkg of packages) {
    const pkgTag = resolveReleaseTag(pkgVersion)
    await publishPackage(pkg.name, pkgVersion, pkgTag, additionalFlags)
  }
}

function resolveReleaseTag(pkgVersion: string): string | null {
  if (args.tag) return args.tag
  if (pkgVersion.includes('alpha')) return 'alpha'
  if (pkgVersion.includes('beta')) return 'beta'
  if (pkgVersion.includes('rc')) return 'rc'
  return null // 所有其他情况使用 latest
}

async function publishPackage(pkgName, version, releaseTag, additionalFlags) {
  const maxAttempts = 5
  for (let attempt = 1; attempt <= maxAttempts; attempt++) {
    try {
      await run(
        'pnpm',
        [
          'publish',
          ...(releaseTag ? ['--tag', releaseTag] : []),
          '--access',
          'public',
          ...additionalFlags,
        ],
        { cwd: getPkgRoot(pkgName) },
      )
      return
    } catch (e) {
      if (isAlreadyPublishedError(e)) return // 已发布则跳过
      if (await isPackagePublished(pkgName, version)) return // npm 上有则跳过
      if (!isRetryablePublishError(e) || attempt === maxAttempts) throw e
      await sleep(getPublishRetryDelay(attempt)) // 指数退避重试
    }
  }
}
```

### 4.3 release 脚本参数

```bash
# 交互式发布（推荐）
pnpm release

# 指定版本号
pnpm release 0.2.0

# 仅发布，跳过 precheck（CI 中使用）
pnpm release --publishOnly 0.2.0 --skipBuild

# 干跑，不执行 git 操作
pnpm release --dry --skipGit

# 指定 npm tag
pnpm release 0.2.0 --tag beta
```

### 4.4 npm 认证预检：本机与 GitHub Actions

发布前可先运行认证预检：

```bash
pnpm release:verify:npm-auth
```

本机运行时，预检会使用当前用户的 npm 配置（例如先执行 `npm login` 生成的
`~/.npmrc`）。不要求设置 `NODE_AUTH_TOKEN` 或 `NPM_TOKEN`，也不要求本机账户开启
`auth-and-writes`；仍会检查 `npm whoami` 以及当前身份对全部 fixed 包拥有 `read-write`
权限。

GitHub Actions 运行时会识别 `GITHUB_ACTIONS=true` 或 `CI=true`，并强制要求受保护的
`NODE_AUTH_TOKEN` 或 `NPM_TOKEN`。仓库的 Release environment 通过
`$&#123;&#123; secrets.NPM_TOKEN &#125;&#125;` 注入该变量，并显式声明该 token 已配置 bypass 2FA；未声明 bypass
时仍要求账户策略为 `auth-and-writes`。本机 npm 登录态不会被带入 CI，也不能替代 CI secret。

认证预检允许本机复用 npm 登录态，但实际发布、Canary promote、dist-tag 清理和 repair
脚本仍始终要求 token 环境变量，以避免误用本机会话执行写操作。

### 4.5 GitHub Actions: release.yml

```yaml
name: Release

on:
  push:
    tags:
      - 'v*'

concurrency:
  group: npm-release
  cancel-in-progress: false

jobs:
  release:
    if: github.repository == 'baicie/zeus'
    runs-on: ubuntu-latest
    permissions:
      contents: write
      id-token: write
    environment: Release
    steps:
      - name: Checkout
        uses: actions/checkout@v5

      - name: Install pnpm
        uses: pnpm/action-setup@v4

      - name: Setup Node.js
        uses: actions/setup-node@v5
        with:
          node-version-file: '.node-version'
          registry-url: 'https://registry.npmjs.org'
          cache: 'pnpm'

      - name: Install deps
        run: pnpm install --frozen-lockfile

      - name: Extract version from tag
        run: |
          VERSION=${GITHUB_REF#refs/tags/v}
          echo "VERSION=$VERSION" >> $GITHUB_ENV

      - name: Verify release tag source
        run: pnpm release:verify:tag-source --version "${{ env.VERSION }}"

      - name: Release precheck
        run: pnpm release:precheck

      - name: Build and publish
        run: pnpm release --publishOnly ${{ env.VERSION }} --skipBuild
        env:
          NODE_AUTH_TOKEN: ${{ secrets.NPM_TOKEN }}

      - name: Verify npm dist-tags and provenance
        run: pnpm release:verify:dist-tags ... --require-provenance

  compiler-registry-smoke:
    needs: release
    strategy:
      matrix:
        node: ['22.18.0', '24.11.0']
    # 从 npm 安装目标版本并执行 ESM/CJS、DOM/SSR compiler smoke。

  github-release:
    needs: [release, compiler-registry-smoke]
    # 只有 registry smoke 全部通过后才创建 GitHub Release。
```

**触发条件**：`git push origin v0.2.0` 推送任意 `v*` 格式的 tag。

**权限**：通过 `environment: Release` 使用受保护的环境变量和 secrets。

正式发布会先在 native matrix 中构建并上传 macOS、Linux（glibc/musl）和 Windows
的 `.node` 产物。发布 job 恢复全部产物后验证 tag/version 与 `origin/main` 来源，再运行
完整 precheck。发布后必须确认 29 个 fixed 包的目标版本和目标 dist-tag 均可见，并通过
Sigstore 验证 provenance：签名 subject 必须匹配 npm tarball integrity，来源必须匹配
`baicie/zeus`、`.github/workflows/release.yml`、tag ref 与精确 commit SHA。Node 22/24
registry smoke 全部通过后才创建 GitHub Release。

各发布通道只写入并验证本次目标 dist-tag，不再要求先删除 native 包历史遗留的 `latest`。
alpha、beta、rc 与 Canary 不修改其他通道；stable 发布仍必须在发布后验证所有 fixed 包的
`latest` 均指向本次稳定版本，并完成 provenance 与 registry smoke。

## 5. Canary 发布流程

### 5.1 版本号格式

```
{baseVersion}-canary.{date}.{runNumber}.{runAttempt}.{sha}
# 例如：0.1.0-canary.20260609.123.1.a1b2c3d4
```

### 5.2 单写者与触发规则

- 自动发布只由 `main` push 触发；手动 `workflow_dispatch` 也只有在
  `refs/heads/main` 上才进入发布 job。
- Canary、正式 tag 发布和 `Repair Native Latest` 共用 `group: npm-release`，并设置
  `cancel-in-progress: false`、`queue: max`，保留最多 100 个等待运行并串行执行，队列满后
  新增运行仍会被取消；不能取消一个正在写 npm 的运行。GitHub 默认只保留一个 pending 运行，新的请求会替换它；
  单独设置 `cancel-in-progress: false` 不能保证保留待发布 tag。
  详见 [GitHub concurrency 队列规则](https://docs.github.com/en/actions/how-tos/write-workflows/choose-when-workflows-run/control-workflow-concurrency#queueing-multiple-pending-runs)。
  对仍使用旧队列配置的发布，先等待已排队的正式 tag 发布完成，再合并触发下一次 Canary
  的变更；若待运行被取消，先核对其终态、tag SHA 和现有 npm 发布状态，再重新运行原 tag
  对应的 workflow，不能移动或重新创建版本 tag。
- feature/fix/refactor 等分支仍运行 CI 与 native matrix，但不能发布共享 `canary`。
- `Canary` GitHub Environment 也应只允许 `main`，形成 workflow 与环境双重约束。

### 5.3 发布与验证链路

```txt
main push / main workflow_dispatch
  -> 不校验或修改 native package 历史遗留的 latest
  -> 构建并验证全部平台 native artifacts
  -> 校验 event、ref、GITHUB_SHA、checkout HEAD 与远端 main HEAD
  -> 生成 canary version 和本次运行唯一 staging tag
  -> 改写 29 个 fixed packages 的版本并执行完整 strict precheck
  -> 29 个包逐个 dry-run
  -> 每个真实 publish 前后再次校验远端 main HEAD
  -> publish --tag zeus-canary-<runId>-<runAttempt> --provenance
  -> 按有上限的退避窗口等待新版本从 npm registry edge 传播
  -> 验证 29 个 staging dist-tags 与 Sigstore provenance
  -> promote staging tag 到共享 canary；失败时按旧 tag 快照回滚
  -> 再次验证 29 个 canary dist-tags 与 provenance
  -> best-effort 清理 staging tag（清理失败不否定已验证的 canary）
  -> Node 22.18.0 / 24.11.0 从 npm 空目录安装并运行 compiler smoke
  -> 再次校验 main HEAD
  -> dispatch 精确版本和 SHA 给 zeus-ui
```

staging tag 防止部分包发布成功时提前污染共享 `canary`。共享 `canary` 验证完成后会
逐包清理 staging tag 并确认标签消失；清理属于 best-effort housekeeping，失败会保留
可审计的唯一 staging tag，但不会把已经验证成功的共享 Canary 判成发布失败。
provenance 验证不只检查
attestation 是否存在，还会验证 Sigstore 签名、npm tarball integrity、
`baicie/zeus`、`.github/workflows/release-canary.yml`、`refs/heads/main` 与精确 commit
SHA。registry smoke 覆盖 ESM/CJS 加载、DOM/SSR transform、source map 与 diagnostics；
只有 Node 22/24 两个 job 都成功后才触发下游。

### 5.4 Native `latest` 异常修复

npm 首次发布包时可能把 prerelease 自动设为 `latest`。日常 workflow 绝不自动删除
dist-tag。历史 native `latest` 的精确删除此前由 npm 返回 E403；用户于 2026-10-24
决定放弃这项清理，不再将它作为后续 `0.2.0` 等版本发布的前置条件，也不自动重试删除。
正式发布和 Canary 仍必须验证本次版本、目标 dist-tag、provenance 与 compiler registry
smoke；stable 发布会正常推进并核验 `latest`，因此历史 tag 不能替代本次发布结果。

#### 5.4.1 已批准的历史偏差基线

上面那个决定由 `meta/release/historical-latest.json` 承载。它记录 16 条精确的
`包名@latest 版本`：8 个 native、`runtime-ssr` / `router` / `resource` / `query` /
`testing` 五个 canary 时代的 runtime 包、`eslint-plugin` 与 `playground-engine`
（rc.3 首发）、以及 `i18n`（rc.5 首发）。加载器会拒绝重复项、固定发布组之外的包、
stable 版本，以及缺少 `approvedBy` 或 `decisionReference` 的文件；路径是常量，
没有参数能指向别的文件。

条目构成两类，来源必须分清：

| 类别        | 成因                                                 | 包                                                                        |
| ----------- | ---------------------------------------------------- | ------------------------------------------------------------------------- |
| canary 污染 | canary 发布把 `latest` 留在预发布版本上              | 8 个 native + `runtime-ssr` / `router` / `resource` / `query` / `testing` |
| 首发绑定    | npm 对**首次发布**无条件把 `latest` 绑到该预发布版本 | `eslint-plugin` / `playground-engine`（rc.3）、`i18n`（rc.5）             |

首发绑定这一类不是配置错误：`--tag rc` 不改变首次发布对 `latest` 的绑定，且删除该
标签需要 `DELETE /-/package/<pkg>/dist-tags/latest`，npm 对同样的读写凭据返回 E403。
`i18n` 尤其没有稳定版本可把 `latest` 指过去（只有 `0.0.0-stage` 与 `0.2.0-rc.5`，
前者同样是预发布），所以仓库内没有任何机制能清除它。维护者于 2026-11-27 授权将其
按精确版本记入基线，**不**把它当作 rc.6 发布的前置条件；该授权只覆盖
`@zeus-js/i18n@0.2.0-rc.5` 这一条，不扩大任何其他范围，也不改变门禁逻辑。

这两类条目的退出策略相同：`latest` 一旦前移到任意稳定版本，对应条目立即失效并从
基线移除；基线内容一旦与 Registry 不符，`judgeHistorical` 报 drift 并阻塞发布，
不会静默跟随。

豁免**只在值精确相等**时成立：换成另一个 canary、beta 或 rc 都会离开豁免并被拒绝，
查询失败返回 `UNKNOWN` 而不是 `accepted`，等于本次发布版本时也不算历史。所以新增的
偏差不能靠挨着一条旧记录就变成"历史"。

`check:latest-tags` 因此分两个阶段：

| 阶段           | 允许                                   | 拒绝                                                                       |
| -------------- | -------------------------------------- | -------------------------------------------------------------------------- |
| `precheck`     | `PASS`、`ACCEPTED_HISTORICAL`          | 任何未解释的 prerelease；发布**之前**就已存在的首发版本                    |
| `post-publish` | 上述 + `ACCEPTED_DEVIATION` + 两者组合 | 首发包指向别的版本；未批准包的 `latest` 移到本次版本；历史包漂移；查询失败 |

post-publish 还比对同一 job 内 precheck 写出的快照（32 包状态，绑定 version /
gitSha / runId / baselineDigest）。快照缺失、只覆盖部分包、来自另一次 run，都无法
进入成功状态；发布期间 stable tag 移动、prerelease 互换、tag 消失同样会被拒绝。

报告里这些包显示为 `ACCEPTED_HISTORICAL`，不会伪装成 `PASS`。

`Repair Native Latest` 仍保留为维护工具，仅在用户另行明确授权清理时于 `main` 手动运行：
输入当前精确污染版本，并输入 `remove-native-latest:<version>` 确认串。修复脚本会先读取全部 8 个
native 包；只要任一 `latest` 指向其他版本就整体拒绝，然后仅删除仍指向该确认 prerelease
的标签。该 workflow 同样使用 `npm-release` 锁和受保护的 `Release` Environment。

需要把一次修复尝试交给包 owner 或 npm Support 排查时，可增加只写本地文件的
`--report-file` 参数：

```bash
pnpm release:cleanup:native-latest \
  --expected-version 0.1.1-canary.20260812.106.1.658fe407 \
  --confirm remove-native-latest:0.1.1-canary.20260812.106.1.658fe407 \
  --report-file temp/native-latest-cleanup.json
```

报告会记录 registry、确认版本，以及每个 native 包的初始、删除前和最终 dist-tags。
registry URL 的 userinfo 和 query 不会写入报告；错误摘要和 CI stderr 日志会归一空白，并脱敏
URL 凭据、敏感 query/JSON 字段、Bearer/Basic Authorization 和常见 npm auth 字段，长度最多
2000 个字符。脚本在
校验、权限或删除步骤失败时也会尽量写出 `status: "failed"` 的报告，便于把同一次尝试的精确
包名、带本次时间戳的 registry 状态和 npm 错误交给 owner 复核；转交前仍应审阅报告内容。
不传该参数时不会写文件，原有清理行为不变。

## 6. 质量门禁

### 6.1 release:precheck（正式发布前）

完整检查按固定顺序执行，任一失败则阻止发布。除源码质量外，还包括 Rust/native
包元数据、平台 binary、npm tarball 内容和 release worktree 不变性检查。

`scripts/release.config.ts` 的 `precheck.commands` 定义正式发布门禁与执行顺序。

```text
check:release-worktree --capture
check:branch
audit:prod
check:secrets
check:sbom:write
check:sbom
check:native-packages
check:native-binaries
--filter @zeus-js/compiler-wasm build:wasm
build
check:runtime-interop
check:cjs
build-dts
check:release-artifacts --require-binaries --out temp/release/tarballs.json
api:check
check:package-table
check
lint
test-unit
bench:compiler-native
check:package-versions
check:latest-tags
examples:check:all
check:create-zeus
check:create-zeus-candidate
check:create-zeus-versions
bench:component-host:ci
docs:build
size:ci
check:exports
check:repository
check:environment-topology
check:release-pairing
check:packed-consumers
check:release-worktree --verify
```

`check:create-zeus-packed` **不在**上面的预检清单里，也不在 CI 的 PR 门禁里。
它把脚手架产物装到一个空目录，依赖全部从 `registry.npmjs.org` 拉；而模板把
`@zeus-js/zeus` 钉在当前树声明的版本上，那个版本在发布之前并不存在，于是安装
必然以 `ETARGET No matching version found` 失败——与任何一次 PR 的改动无关
（实测：run 44998861481，第一次不再吞掉这个门禁的那次运行）。

它的真实位置是**发布之后**：`release.yml` 与 `release-canary.yml` 都在
`npm publish` 之后跑它，那时 registry 上才有模板所写的版本。发布前要覆盖脚手架
这条路径，用的是 `check:create-zeus`（工作区版）与 `check:create-zeus-candidate`
（隔离 tarball 注册表版，Windows/Linux 双平台矩阵）。

**模板配对。** `@zeus-js/*` 框架包跟随 Core，`@zeus-js/vite-plugin` 使用独立版本，
`@zeus-web/*` 跟随 UI。各组内必须锁定精确版本。若 Core 发布后 UI 单独补发，
在 `meta/contracts/create-zeus-ui.json` 中记录对应 Core 版本、
UI 版本和完整 UI 提交 SHA，并同步模板。该文件只对指定的 Core 版本生效。
其他版本优先使用各自的 `meta/release/pairing/v<Core 版本>.json`，缺少配对时按
Core 同版本校验。正式发布预检仍使用标签内的原始配对记录。

若 UI 已使用本次 Core 的 RC 序号，可配对同一主、次、补丁版本下序号更大的 UI RC。
配对记录须同时固定 UI 提交和 `uiSourceTreeSha`。发布授权会重新核验干净检出、
源码树、UI 版本和各包声明的 Core 精确依赖。无配对的 bootstrap 不适用这条例外。

Core 发布后，UI 才能从 npm 生成最终锁文件。`registry-templates` 任务最多等待
60 分钟，直到模板指定的 UI 包可安装，再运行全部模板的三浏览器验收。超时或失败后
只重试失败的验收任务。验收和编译器安装测试全部通过后才能创建 GitHub Release。

CI 在写入候选包覆盖之前核对 UI 提交、版本和 Core 依赖，安装时强制检查模板版本。
模板检查默认从 npm 官方源复核，避免本机镜像尚未同步传递依赖时出现 `ETARGET`。
如需验证指定源，`check:create-zeus`、`check:template-dependencies` 和 Canary 的 UI
版本查询读取 `ZEUS_CREATE_REGISTRY`。全模板浏览器检查使用 `--registry` 指定源。

```bash
pnpm check:package-versions
pnpm check:create-zeus-versions
pnpm check:template-dependencies
pnpm check:create-zeus
pnpm check:create-zeus-registry --browsers chromium,firefox,webkit
```

**就绪报告。** CI 单独运行 `check:rc-readiness` 作为信息报告。它读取
`temp/release/rc-evidence.json`（可用 `ZEUS_RC_EVIDENCE_FILE` 指定其他路径）。
`zeus.rc-evidence/v4` 包含 Core 和 UI 提交、部署与跨平台证据；`zeus.release-policy/v2`
不再要求 `rc-approval.yml` 产出的审批文档，也不再探测 `RC Approval` 环境。正式发布
授权由 `authorize-release.ts` 依据 tag、CI 证据与配对记录生成
`temp/release/release-authorization.json`。
缺失证据显示为 `not_run`，格式错误或过期证据显示为 `fail`。

**部署验收不在本仓库。** 产品部署（Admin、AI Workbench、AI Host、Playground）
的拓扑、事务、回滚、线上业务验收与镜像交付归 `baicie/zeus-ecosystem`；Core 只负责
npm 发布。原先的 `check:deployment-acceptance`、`deploy:stage1`、`deploy:stage2`、
`deploy/` 目录与两个 `host-deployment-*` workflow 已迁出，见
[`docs/release/r26-deployment-handover.md`](./release/r26-deployment-handover.md)。

### 6.2 Canary 预检（发布通道分离）

Canary 从 `@zeus-web/button` 取得已发布的 UI 版本，优先取 `rc`，没有时取
`latest`。版本改写和后续检查共享同一个 `ZEUS_UI_VERSION`。预检命令由
`scripts/release/release-channels.ts` 定义，使用 `release:precheck --channel canary` 执行。

```text
check:release-worktree --capture
check:branch
audit:prod
check:secrets
check:sbom:write
check:sbom
check:native-packages
check:native-binaries
--filter @zeus-js/compiler-wasm build:wasm
build
check:runtime-interop
check:cjs
build-dts
check:release-artifacts --require-binaries
api:check
check
lint
test-unit
check:package-versions
check:create-zeus-versions
check:create-zeus
check:packed-consumers
check:exports
check:canary-readiness
check:release-worktree --verify
```

Canary 仍要求正确的源代码 HEAD、原生二进制、包版本/lockfile 一致性、npm tarball
与独立消费者、Secrets/SBOM、API 和浏览器兼容性；不要求四个线上产品、人工 A11y、
Windows/Linux 产品验收或正式发布审批。

`release:canary` 在版本改写前记录 `ZEUS_SOURCE_COMMIT`；`check:canary-readiness` 要求
报告与这个完整 SHA 绑定，并只允许 release 改写路径（固定包 `package.json`、
`pnpm-lock.yaml`、native loader、changeset/changelog）出现在工作树。源码路径的任何改动
都会使 canary 失败。版本改写由 guard 在 dry-run 或失败后恢复，不污染本地工作区。

`Release Canary` workflow 的 `push` 只运行 `--dry-run-only`，不会调用 npm publish、
dist-tag、promotion 或下游 dispatch。真实 Canary 发布改为手动
`workflow_dispatch` 且 `mode=publish`，仍需使用 `Canary` environment。

### 6.3 CI 门禁（PR 合并前）

`.github/workflows/ci.yml`：

```yaml
name: CI

on:
  push:
    branches:
      - main
      - feat/**
      - fix/**
      - refactor/**
      - chore/**
      - docs/**
      - test/**
      - release/**
      - hotfix/**
  pull_request:
    branches:
      - main

concurrency:
  group: ci-${{ github.workflow }}-${{ github.ref }}
  cancel-in-progress: true

jobs:
  lint-and-check:
    runs-on: ubuntu-latest
    steps:
      - run: pnpm check:branch # 分支名检查
      - run: pnpm lint # ESLint
      - run: pnpm format-check # Prettier
      - run: pnpm check # TypeScript

  build:
    runs-on: ubuntu-latest
    steps:
      - run: pnpm build # 构建所有包
      - run: pnpm build-dts # 生成 .d.ts
      - run: pnpm api:check # API 快照检查
      - run: pnpm check:exports # exports 边界检查
      - run: pnpm check:repository # 仓库 URL 检查

  test:
    runs-on: ubuntu-latest
    steps:
      - run: pnpm test-unit # Vitest 单元测试

  docs-build:
    runs-on: ubuntu-latest
    steps:
      - run: pnpm docs:build # 文档构建
```

### 6.3 Component Host RC 门禁

`.github/workflows/component-host-rc.yml` 在 PR 改动 core/web-c/create 包时触发：

```yaml
name: Component Host RC

on:
  pull_request:
    paths:
      - 'packages/core/**'
      - 'packages/web-c/**'
      - 'packages/create/**'
      - 'examples/**'
      - 'scripts/**'
      - 'docs/**'
      - 'package.json'

jobs:
  fast-rc:
    runs-on: ubuntu-latest
    steps:
      - run: pnpm build
      - run: pnpm check
      - run: pnpm test-unit

  integration:
    runs-on: ubuntu-latest
    steps:
      - run: pnpm build
      - run: pnpm build-dts
      - run: pnpm check:exports
      - run: pnpm examples:check:all
      - run: pnpm check:registry-cli
      - run: pnpm docs:build

  bench:
    runs-on: ubuntu-latest
    steps:
      - run: pnpm build
      - run: pnpm bench:component-host:ci
      - run: pnpm release:rc-notes
      - uses: actions/upload-artifact@v4
        with:
          name: component-host-rc-report
          path: |
            temp/bench/component-host
            temp/release
```

## 7. 构建系统

### 7.1 Rolldown 构建

`scripts/bundler/build.ts` 是自定义构建 orchestrator，使用 `rolldown` 作为 bundler：

```typescript
// ========== 命令行参数 ==========

const { values, positionals: targets } = parseArgs({
  options: {
    formats: { type: 'string', short: 'f' }, // 指定输出格式
    devOnly: { type: 'boolean', short: 'd' }, // 仅开发构建
    prodOnly: { type: 'boolean', short: 'p' }, // 仅生产构建
    withTypes: { type: 'boolean', short: 't' }, // 生成类型声明
    sourceMap: { type: 'boolean', short: 's' }, // Source map
    release: { type: 'boolean' }, // Release 模式
    all: { type: 'boolean', short: 'a' }, // 构建所有匹配
    size: { type: 'boolean' }, // 生成大小报告
    watch: { type: 'boolean', short: 'w' }, // Watch 模式
  },
})

// ========== 并发构建（最多 1 个并发，防止 TS config 冲突） ==========

async function buildAll(targets: string[]): Promise<void> {
  await runParallel(1, targets, build)
}

async function build(target: string): Promise<void> {
  const pkgDir = resolvePackageDir(target)
  const pkg = JSON.parse(readFileSync(`${pkgDir}/package.json`, 'utf-8'))

  // Release 模式或全量构建时跳过 private 包
  if ((isRelease || !targets.length) && pkg.private) return

  const env = pkg.buildOptions?.env || (devOnly ? 'development' : 'production')

  await exec(
    'rolldown',
    [
      '-c',
      './scripts/bundler/rolldown.config.ts',
      '--environment',
      [
        `COMMIT:${commit}`,
        `NODE_ENV:${env}`,
        `TARGET:${target}`,
        formats ? `FORMATS:${encodeURIComponent(formats)}` : '',
        prodOnly ? `PROD_ONLY:true` : '',
        sourceMap ? `SOURCE_MAP:true` : '',
      ]
        .filter(Boolean)
        .join(','),
      watch ? '--watch' : '',
    ],
    { stdio: 'inherit' },
  )
}

// ========== 大小报告 ==========

async function checkFileSize(filePath: string): Promise<void> {
  const file = fs.readFileSync(filePath)
  const gzipped = gzipSync(file)
  const brotli = brotliCompressSync(file)

  console.log(
    `${pico.gray(pico.bold(fileName))} ` +
      `min:${prettyBytes(file.length)} ` +
      `/ gzip:${prettyBytes(gzipped.length)} ` +
      `/ brotli:${prettyBytes(brotli.length)}`,
  )

  if (writeSize)
    fs.writeFileSync(
      path.resolve(sizeDir, `${fileName}.json`),
      JSON.stringify({
        file: fileName,
        size: file.length,
        gzip: gzipped.length,
        brotli: brotli.length,
      }),
    )
}
```

### 7.2 Rolldown 配置

`scripts/bundler/rolldown.config.ts` 详细配置：

```typescript
// ========== 输出格式定义 ==========

const outputConfigs: Record<PackageFormat, OutputOptions> = {
  'esm-bundler': { file: `dist/${name}.esm-bundler.js`, format: 'es' },
  'esm-browser': { file: `dist/${name}.esm-browser.js`, format: 'es' },
  cjs: { file: `dist/${name}.cjs`, format: 'cjs' },
  global: { file: `dist/${name}.global.js`, format: 'iife' },
  'esm-bundler-runtime': {
    file: `dist/${name}.runtime.esm-bundler.js`,
    format: 'es',
  },
  'esm-browser-runtime': {
    file: `dist/${name}.runtime.esm-browser.js`,
    format: 'es',
  },
  'global-runtime': { file: `dist/${name}.runtime.global.js`, format: 'iife' },
}

const defaultFormats: ReadonlyArray<PackageFormat> = ['esm-bundler', 'cjs']
const packageFormats = inlineFormats || packageOptions.formats || defaultFormats

// ========== 生产构建配置 ==========

if (process.env.NODE_ENV === 'production') {
  packageFormats.forEach(format => {
    if (format === 'cjs') packageConfigs.push(createProductionConfig(format)) // .prod.cjs
    if (/^(global|esm-browser)(-runtime)?/.test(format))
      packageConfigs.push(createMinifiedConfig(format)) // .prod.js + minify
  })
}

// ========== 编译宏定义 ==========

function resolveDefine() {
  return {
    __COMMIT__: `"${process.env.COMMIT}"`,
    __VERSION__: `"${packageVersion}"`,
    __TEST__: `false`,
    __BROWSER__: String(isBrowserBuild),
    __GLOBAL__: String(isGlobalBuild),
    __ESM_BUNDLER__: String(isBundlerESMBuild),
    __ESM_BROWSER__: String(isBrowserESMBuild),
    __CJS__: String(isCJSBuild),
    __SSR__: String(!isGlobalBuild),
    __DEV__: String(!isProductionBuild),
  }
}

// ========== 外部依赖处理 ==========

function resolveExternal() {
  if (isGlobalBuild || isBrowserESMBuild) {
    // 浏览器构建：仅排除 tree-shaken deps
    return [
      'source-map-js',
      '@babel/parser',
      'estree-walker',
      'entities/decode',
    ]
  } else {
    // Node / esm-bundler 构建：排除所有 dependencies + peerDependencies + Node 内置模块
    return [
      ...Object.keys(pkg.dependencies || {}),
      ...Object.keys(pkg.peerDependencies || {}),
      'module',
      'path',
      'stream',
      'url',
      'fs',
      'fs/promises',
      'node:module',
      'node:path',
      'node:stream',
      'node:url',
      'node:fs',
      'node:fs/promises',
    ]
  }
}

// ========== 完整配置示例（每个包的 package.json） ==========

/*
{
  "name": "@zeus-js/runtime-dom",
  "buildOptions": {
    "formats": ["esm-bundler", "cjs", "global"],
    "env": "browser",
    "additionalEntries": [
      { "entry": "ssr/index.ts", "output": "dist/runtime-dom.ssr.js" }
    ]
  }
}
*/
```

### 7.3 DTS 构建

```bash
# scripts/bundler/rollup.dts.config.ts 使用 @baicie/plugin-dts
# 流程：
# 1. tsc -p tsconfig.build.json --noCheck  # 生成临时声明文件
# 2. rollup -c ./scripts/bundler/rollup.dts.config.ts  # 合并所有 .d.ts
```

### 7.4 输出文件命名规范

以 `@zeus-js/runtime-dom` 为例，构建后产生：

```
dist/
├── runtime-dom.esm-bundler.js           # 开发 ESM
├── runtime-dom.cjs                       # 开发 CJS
├── runtime-dom.esm-bundler.prod.js       # 生产 ESM
├── runtime-dom.prod.cjs                  # 生产 CJS
├── runtime-dom.global.js                 # 开发 UMD (global)
├── runtime-dom.global.prod.js           # 生产 UMD (minified)
├── runtime-dom.runtime.esm-bundler.js   # 仅运行时
├── runtime-dom.runtime.global.js        # 仅运行时 UMD
├── runtime-dom.ssr.js                    # SSR 额外入口
└── runtime-dom.d.ts                      # 合并后的类型声明
```

## 8. 分支模型

采用 **Trunk-based Development**：

```
main  ──────────────────────────────────────────────────────
        └─ feat/compiler-ssr
        └─ fix/runtime-dom-leak
        └─ chore/update-deps
        └─ release/v0.2.0  (临时发布分支)
        └─ hotfix/critical-bug
```

**命名规范**：

| 前缀        | 用途     |
| ----------- | -------- |
| `feat/`     | 新功能   |
| `fix/`      | Bugfix   |
| `refactor/` | 重构     |
| `chore/`    | 维护     |
| `docs/`     | 文档     |
| `test/`     | 测试     |
| `release/`  | 发布准备 |
| `hotfix/`   | 紧急热修 |

**提交规范**：遵循 Conventional Commits

```
feat(compiler): add SSR streaming support
fix(runtime-dom): correct event delegation on nested For
chore: bump rolldown to 1.1.0
```

Git hooks（在 `package.json` 中配置）：

```json
{
  "simple-git-hooks": {
    "pre-commit": "pnpm lint-staged && pnpm check",
    "commit-msg": "node -e \"import('@baicie/scripts').then(m => m.verifyCommit(process.argv[1]))\" \"$1\""
  },
  "lint-staged": {
    "*.ts?(x)": ["eslint --fix", "prettier --parser=typescript --write"]
  }
}
```

## 9. GitHub Actions 工作流汇总

| Workflow                 | 文件                       | 触发                                    | 用途                                      |
| ------------------------ | -------------------------- | --------------------------------------- | ----------------------------------------- |
| `CI`                     | `ci.yml`                   | PR / push 到 main                       | 基础 CI（lint, build, test, docs）        |
| `Compiler Native Matrix` | `compiler-native.yml`      | PR / push 到 main / 手动 / 被发布流调用 | 多平台 native 构建与本地 tarball smoke    |
| `Release`                | `release.yml`              | Git tag `v*`                            | alpha/beta/rc/stable 发布与 registry 验证 |
| `Release Canary`         | `release-canary.yml`       | Push 到 main，或在 main 手动触发        | Canary 发布、registry 验证与下游 dispatch |
| `Repair Native Latest`   | `repair-native-latest.yml` | 仅在 main 手动触发                      | 一次性受控删除污染的 native `latest`      |
| `Component Host RC`      | `component-host-rc.yml`    | PR 改动 core/web-c/create 包            | RC 验证 + benchmark                       |
| `Component Host Bench`   | `component-host-bench.yml` | PR 改动 core/web-c                      | 性能回归检查                              |
| `Docs`                   | `docs.yml`                 | Push 到 main（docs 目录变更）           | 部署文档到 GitHub Pages                   |

## 10. 日常发版操作

### 提交一个 Bugfix

```bash
# 1. 从 main 创建特征分支
git checkout -b fix/runtime-dom-leak

# 2. 编写修复代码，添加测试

# 3. 创建 changeset
pnpm changeset
# 选择 @zeus-js/runtime-dom: patch

# 4. 提交 PR，CI 通过后合并到 main
git push origin fix/runtime-dom-leak
# 打开 PR，等待 CI 绿灯
```

### 发布正式版本

```bash
# 1. 确保 main 分支最新
git checkout main && git pull

# 2. 执行发布
pnpm release
# → 选择版本类型，或输入自定义版本
# → 确认 changelog
# → 脚本自动完成 commit、tag、push

# 3. 等待 GitHub Actions release.yml 完成
#    https://github.com/baicie/zeus/actions/workflows/release.yml

# 4. 确认 npm 发布成功
npm view @zeus-js/zeus versions --json | tail -5
```

### 发布 Canary

```bash
# 正常提交 PR，合并后 GitHub Actions 自动触发
# 或在 main ref 手动触发 release-canary.yml (workflow_dispatch)
```

### 验证包可发布性（不实际发布）

```bash
pnpm release --dry --skipGit
```

## 11. 常见问题

### Q: changeset 文件一定要创建吗？

是的。所有用户可见的变更需要 changeset 来生成 CHANGELOG 和确定版本号。只改内部实现而不涉及公共 API 可以不加。

### Q: 哪些包会实际发布到 npm？

只发布 `scripts/release.config.ts` 的 `zeusFixedPackages`（与
`.changeset/config.json` fixed group 一致）中的 29 个非 private `@zeus-js/*` 包。

### Q: 固定组内一个包改了 patch，其他包版本也会变吗？

会。固定组内所有包强制同步到同一版本，由 `forceFixedGroupVersion()` 函数保证。

### Q: CI 发布失败了怎么办？

如果 npm 上还没有任何 fixed 包的目标版本，修复后使用
`pnpm release:retry-tag VERSION --yes` 重建并推送 tag；该命令会校验工作区、包版本和 npm
状态。如果已有任一
目标版本发布，不得重推同版本，必须提升版本后重新走发布流程。

### Q: 为什么 release 脚本要分两步（本地 + CI）？

本地 `pnpm release` 负责版本计算、changelog 生成、git commit 和 tag 推送；CI 中的 `release:precheck` 重新执行完整质量门禁后才真正 `pnpm publish`。这样确保版本号和 changelog 在 tag 中不可变，而发布环境完全受控。
