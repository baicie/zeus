/**
 * 在发布/上传前定位仓库真实生成的发布输出并调用制品隐私扫描器。
 *
 * 所有选中路径都必须存在；每个实际待发布的 tarball 原样交给扫描器，不支持格式
 * 或缺失制品都由扫描器的 fail-closed 规则直接失败。每次扫描先用 `--expect` 固定
 * 目标集合与摘要，再用 `--record` 写入扫描清单，并把 tarball 的 sha256 与 sha512
 * SRI 写入 `publish-manifest.json` 供发布后核对。
 *
 * 残留风险（未实现发布前 exact-tarball 绑定）：
 * - Core release 仍通过 `pnpm release --publishOnly` 逐包 `pnpm publish` 当场重新
 *   打包，发送的不是已扫描文件本身；`verify-published` 在发布后比对 registry
 *   `dist.integrity` 与已扫描 tarball 的 sha512 SRI 及扫描记录 sha256，不一致即失败，
 *   但无法阻止已经发生的发布。
 * - Canary 在 `release:canary` 内部重写版本后重打包；工作区在扫描时已恢复为 base
 *   版本，扫描用的 tarball 含 prepack 产物但 package.json 版本不是最终 Canary 版本，
 *   因此不对 Canary 宣称 registry 摘要绑定。
 * - Devtools 同样由 `pnpm publish` 重新打包；`verify-published` 在发布后核对摘要。
 */
import { execFileSync, spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import { pathToFileURL } from 'node:url'

export const OUTPUT_SCHEMA = 'zeus.privacy-release-outputs/v1'

export class ReleaseOutputError extends Error {
  constructor(message, exitCode = 1) {
    super(message)
    this.name = 'ReleaseOutputError'
    this.exitCode = exitCode
  }
}

function fail(message, exitCode = 1) {
  throw new ReleaseOutputError(message, exitCode)
}

export function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

export function integrity(buffer) {
  return `sha512-${createHash('sha512').update(buffer).digest('base64')}`
}

function normalizeRel(root, abs, label = '路径') {
  const relative = path.relative(root, abs)
  if (
    !relative ||
    relative === '..' ||
    relative.startsWith(`..${path.sep}`) ||
    path.isAbsolute(relative) ||
    relative.split(path.sep).includes('..')
  ) {
    fail(`${label}不在仓库工作区内或无效：${abs}`)
  }
  return relative.split(path.sep).join('/')
}

function requireFile(root, file, label = '发布制品') {
  const abs = path.resolve(root, file)
  normalizeRel(root, abs, `${label} ${file} `)
  let stat
  try {
    stat = fs.statSync(abs)
  } catch {
    fail(`应存在的发布制品缺失：${file}`)
  }
  if (!stat.isFile()) fail(`应存在的发布制品不是普通文件：${file}`)
  return abs
}

function readJsonFile(root, file) {
  const abs = requireFile(root, file, '发布报告')
  try {
    return JSON.parse(fs.readFileSync(abs, 'utf8'))
  } catch {
    fail(`发布报告无法解析：${file}`)
  }
}

function run(root, command, args, options = {}) {
  try {
    return execFileSync(command, args, {
      cwd: root,
      encoding: 'utf8',
      stdio: ['ignore', 'pipe', 'pipe'],
      ...options,
    })
  } catch (error) {
    const stderr = error && error.stderr ? String(error.stderr).trim() : ''
    fail(`${command} ${args.join(' ')} 失败${stderr ? `：${stderr}` : ''}`)
  }
}

export function readFixedPackages(root) {
  const text = fs.readFileSync(
    path.join(root, 'scripts/release.config.ts'),
    'utf8',
  )
  const block = /export const zeusFixedPackages\s*=\s*\[([\s\S]*?)\]/.exec(text)
  if (!block) fail('无法从 scripts/release.config.ts 读取 zeusFixedPackages')
  const names = [...block[1].matchAll(/['"]([^'"]+)['"]/g)].map(
    match => match[1],
  )
  if (names.length === 0) fail('zeusFixedPackages 为空')
  return names
}

export function findPackageDir(root, name) {
  const packagesRoot = path.join(root, 'packages')
  for (const domain of fs.readdirSync(packagesRoot, { withFileTypes: true })) {
    if (!domain.isDirectory()) continue
    const domainDir = path.join(packagesRoot, domain.name)
    for (const entry of fs.readdirSync(domainDir, { withFileTypes: true })) {
      if (!entry.isDirectory()) continue
      const dir = path.join(domainDir, entry.name)
      const manifestPath = path.join(dir, 'package.json')
      if (!fs.existsSync(manifestPath)) continue
      try {
        const manifest = JSON.parse(fs.readFileSync(manifestPath, 'utf8'))
        if (manifest && manifest.name === name) {
          const version =
            typeof manifest.version === 'string' ? manifest.version : ''
          return {
            relativeDir: normalizeRel(root, dir, `发布包 ${name} 目录`),
            version,
          }
        }
      } catch {
        // 模板等非发布 manifest 可能不是当前工作区包；继续搜索。
      }
    }
  }
  fail(`找不到发布包目录：${name}`)
}

/**
 * 用与 `pnpm publish` 同一打包工具 `pnpm pack` 打包，默认执行 prepack 等生命周期
 * 脚本，确保生命周期的产物进入待扫描 tarball。
 */
export function packWorkspacePackage(root, packageDir, destination) {
  const destAbs = path.resolve(root, destination)
  normalizeRel(root, destAbs, '打包输出目录')
  fs.mkdirSync(destAbs, { recursive: true })
  const before = new Set(fs.readdirSync(destAbs))
  run(root, 'pnpm', ['pack', '--pack-destination', destAbs], {
    cwd: path.resolve(root, packageDir),
  })
  const created = fs
    .readdirSync(destAbs)
    .filter(file => file.endsWith('.tgz') && !before.has(file))
  if (created.length !== 1) {
    fail(`${packageDir} 打包应产出 1 个 tarball，实际 ${created.length}`)
  }
  return path.join(destAbs, created[0])
}

function artifactFromTarball(root, { name, version, tarballAbs }) {
  const buffer = fs.readFileSync(tarballAbs)
  return {
    name,
    version,
    tarball: normalizeRel(root, tarballAbs, `发布 tarball ${name} `),
    sha256: sha256(buffer),
    integrity: integrity(buffer),
  }
}

function packAllFixedPackages(root, mode, destinationRel) {
  const destAbs = path.resolve(root, destinationRel)
  fs.rmSync(destAbs, { recursive: true, force: true })
  fs.mkdirSync(destAbs, { recursive: true })
  const artifacts = []
  for (const name of readFixedPackages(root)) {
    const info = findPackageDir(root, name)
    const tarballAbs = packWorkspacePackage(
      root,
      info.relativeDir,
      destinationRel,
    )
    if (!info.version) fail(`发布包缺少 version：${name}`)
    artifacts.push(
      artifactFromTarball(root, { name, version: info.version, tarballAbs }),
    )
  }
  const created = fs.readdirSync(destAbs).filter(file => file.endsWith('.tgz'))
  if (created.length !== artifacts.length) {
    fail(
      `固定发布组打包数量不一致：声明 ${artifacts.length}，产出 ${created.length}`,
    )
  }
  return artifacts
}

export function planCore(root) {
  const reportPaths = [
    'temp/release/tarballs.json',
    'temp/release/ui-pairing.json',
    'temp/release/release-authorization.json',
    'temp/sbom/zeus.cdx.json',
    'temp/create-zeus-candidate/prepare.json',
    'temp/create-zeus-candidate/candidates.json',
    'temp/create-zeus-candidate/report.json',
  ]
  const reports = reportPaths.map(file => requireFile(root, file, '发布报告'))

  const prepare = readJsonFile(root, 'temp/create-zeus-candidate/prepare.json')
  if (
    !prepare ||
    typeof prepare.archives !== 'string' ||
    !Array.isArray(prepare.packages) ||
    prepare.packages.length === 0
  ) {
    fail('候选包清单无效：temp/create-zeus-candidate/prepare.json')
  }
  const archivesAbs = path.resolve(root, prepare.archives)
  normalizeRel(root, archivesAbs, '候选 tarball 目录')
  let archivesStat
  try {
    archivesStat = fs.statSync(archivesAbs)
  } catch {
    fail(`候选 tarball 目录缺失：${prepare.archives}`)
  }
  if (!archivesStat.isDirectory()) {
    fail(`候选 tarball 目录不是目录：${prepare.archives}`)
  }

  const candidates = readJsonFile(
    root,
    'temp/create-zeus-candidate/candidates.json',
  )
  if (
    !candidates ||
    !Array.isArray(candidates.packages) ||
    candidates.packages.length !== prepare.packages.length
  ) {
    fail('候选包清单不一致：prepare.json 与 candidates.json')
  }
  const candidatesByName = new Map()
  for (const entry of candidates.packages) {
    if (
      !entry ||
      typeof entry.name !== 'string' ||
      typeof entry.file !== 'string' ||
      !entry.file ||
      typeof entry.sha256 !== 'string'
    ) {
      fail('candidates.json 包含无效包条目')
    }
    if (candidatesByName.has(entry.name)) {
      fail(`candidates.json 包含重复包：${entry.name}`)
    }
    candidatesByName.set(entry.name, entry)
  }

  const artifacts = []
  const seenNames = new Set()
  for (const entry of prepare.packages) {
    if (
      !entry ||
      typeof entry.name !== 'string' ||
      typeof entry.file !== 'string' ||
      !entry.file ||
      typeof entry.sha256 !== 'string' ||
      !/^[0-9a-f]{64}$/i.test(entry.sha256)
    ) {
      fail('prepare.json 包含无效包条目')
    }
    if (seenNames.has(entry.name)) {
      fail(`prepare.json 包含重复包：${entry.name}`)
    }
    seenNames.add(entry.name)
    const candidate = candidatesByName.get(entry.name)
    if (!candidate) fail(`candidates.json 缺少候选包：${entry.name}`)

    const absPrepare = path.isAbsolute(entry.file)
      ? path.resolve(root, entry.file)
      : path.resolve(archivesAbs, entry.file)
    normalizeRel(root, absPrepare, `候选 tarball ${entry.name} `)
    const rootRelativeCandidate = path.resolve(root, candidate.file)
    const absCandidates = path.isAbsolute(candidate.file)
      ? path.resolve(root, candidate.file)
      : fs.existsSync(rootRelativeCandidate)
        ? rootRelativeCandidate
        : path.resolve(archivesAbs, candidate.file)
    requireFile(
      root,
      normalizeRel(
        root,
        absCandidates,
        `candidates.json tarball ${entry.name} `,
      ),
    )
    requireFile(
      root,
      normalizeRel(root, absPrepare, `候选 tarball ${entry.name} `),
    )
    if (absPrepare !== absCandidates) {
      fail(
        `候选 tarball 路径不一致：${entry.name}（${prepare.archives} vs candidates.json）`,
      )
    }
    if (!absPrepare.toLowerCase().endsWith('.tgz')) {
      fail(`候选包不是 .tgz：${entry.name}`)
    }
    const buffer = fs.readFileSync(absPrepare)
    const actualSha = sha256(buffer)
    if (entry.sha256.toLowerCase() !== actualSha) {
      fail(`候选 tarball 摘要与 prepare.json 不一致：${entry.name}`)
    }
    if (candidate.sha256.toLowerCase() !== actualSha) {
      fail(`候选 tarball 摘要与 candidates.json 不一致：${entry.name}`)
    }
    const prepareVersion =
      typeof entry.version === 'string' ? entry.version : ''
    const candidateVersion =
      typeof candidate.version === 'string' ? candidate.version : ''
    if (prepareVersion !== candidateVersion) {
      fail(`候选包版本与 prepare.json/candidates.json 不一致：${entry.name}`)
    }
    if (!candidateVersion) fail(`候选包缺少 version：${entry.name}`)
    artifacts.push({
      name: entry.name,
      version: candidateVersion,
      tarball: normalizeRel(root, absPrepare, `候选 tarball ${entry.name} `),
      sha256: actualSha,
      integrity: integrity(buffer),
    })
  }
  if (seenNames.size !== candidatesByName.size) {
    fail('candidates.json 包含 prepare.json 未登记的包')
  }
  return { reports, artifacts }
}

function sanitizeSegment(value) {
  return String(value).replace(/[^a-zA-Z0-9._-]/g, '_')
}

function scanWithManifests(root, options, scanner) {
  const { mode, modeDir, targetFiles, artifacts, reportFiles } = options
  const uniqueTargets = [
    ...new Set(targetFiles.map(abs => normalizeRel(root, abs, '扫描目标 '))),
  ]
  if (uniqueTargets.length === 0) fail('没有可扫描的发布制品，已中止')
  const expectedFiles = {}
  for (const rel of [...uniqueTargets].sort()) {
    const buffer = fs.readFileSync(path.resolve(root, rel))
    expectedFiles[rel] = sha256(buffer)
  }
  for (const artifact of artifacts) {
    if (expectedFiles[artifact.tarball] !== artifact.sha256) {
      fail(`制品在扫描前发生变化：${artifact.name}`)
    }
  }

  const manifestDirAbs = path.join(
    root,
    'temp/privacy-release-outputs',
    modeDir,
  )
  fs.mkdirSync(manifestDirAbs, { recursive: true })
  const expectedAbs = path.join(manifestDirAbs, 'expected.json')
  const recordAbs = path.join(manifestDirAbs, 'record.json')
  const publishAbs = path.join(manifestDirAbs, 'publish-manifest.json')
  const expectedRel = normalizeRel(root, expectedAbs, '期望摘要清单')
  const recordRel = normalizeRel(root, recordAbs, '扫描摘要记录')
  fs.writeFileSync(
    expectedAbs,
    `${JSON.stringify({ version: 1, files: expectedFiles }, null, 2)}\n`,
  )

  const result = spawnSync(
    process.execPath,
    [scanner, '--expect', expectedRel, '--record', recordRel, ...uniqueTargets],
    { cwd: root, encoding: 'utf8', env: process.env },
  )
  if (result.stdout) process.stdout.write(result.stdout)
  if (result.stderr) process.stderr.write(result.stderr)
  if (result.error) fail(`隐私扫描器无法启动：${result.error.message}`)
  if (result.status !== 0) {
    fail(
      `制品隐私扫描未通过（退出码 ${result.status ?? 'unknown'}）`,
      result.status || 1,
    )
  }

  let record
  try {
    record = JSON.parse(fs.readFileSync(recordAbs, 'utf8'))
  } catch {
    fail('扫描摘要记录无法读取或解析')
  }
  if (!record || record.version !== 1 || !Array.isArray(record.files)) {
    fail('扫描摘要记录格式无效')
  }
  const recorded = new Map(
    record.files.map(entry => [entry.path, entry.sha256]),
  )
  const expectedKeys = Object.keys(expectedFiles)
  if (recorded.size !== expectedKeys.length) {
    fail('扫描摘要记录与预期清单数量不一致')
  }
  for (const [rel, digest] of Object.entries(expectedFiles)) {
    if (recorded.get(rel) !== digest) {
      fail(`扫描摘要记录与预期清单不一致：${rel}`)
    }
  }

  const manifest = {
    schema: OUTPUT_SCHEMA,
    mode,
    generatedAt: new Date().toISOString(),
    expectedManifest: expectedRel,
    recordManifest: recordRel,
    artifacts,
    reports: reportFiles.map(abs => {
      const rel = normalizeRel(root, abs, '发布报告 ')
      return {
        path: rel,
        sha256: expectedFiles[rel],
        integrity: integrity(fs.readFileSync(path.resolve(root, rel))),
      }
    }),
  }
  fs.writeFileSync(publishAbs, `${JSON.stringify(manifest, null, 2)}\n`)
  return {
    manifest,
    manifestPath: normalizeRel(root, publishAbs, '发布摘要清单'),
    expectedManifestPath: expectedRel,
    recordManifestPath: recordRel,
  }
}

function locateScanner(root, options) {
  return (
    options.scanner ?? path.join(root, 'scripts/privacy/check-artifacts.mjs')
  )
}

export function coreMode(root, options = {}) {
  const { reports, artifacts } = planCore(root)
  return scanWithManifests(
    root,
    {
      mode: 'core',
      modeDir: 'core',
      targetFiles: [
        ...reports,
        ...artifacts.map(a => path.resolve(root, a.tarball)),
      ],
      artifacts,
      reportFiles: reports,
    },
    locateScanner(root, options),
  )
}

export function bootstrapMode(root, options = {}) {
  const reports = [
    'temp/release/tarballs.json',
    'temp/release/ui-pairing.json',
    'temp/release/release-authorization.json',
    'temp/sbom/zeus.cdx.json',
  ].map(file => requireFile(root, file, '发布报告'))
  const artifacts = packAllFixedPackages(
    root,
    'core-bootstrap',
    'temp/privacy-release-outputs/core-bootstrap/packed',
  )
  return scanWithManifests(
    root,
    {
      mode: 'core-bootstrap',
      modeDir: 'core-bootstrap',
      targetFiles: [
        ...reports,
        ...artifacts.map(a => path.resolve(root, a.tarball)),
      ],
      artifacts,
      reportFiles: reports,
    },
    locateScanner(root, options),
  )
}

export function canaryMode(root, options = {}) {
  const reports = [
    'temp/release/canary-readiness.json',
    'temp/release/canary-stages.json',
    'temp/sbom/zeus.cdx.json',
    'temp/create-zeus/report.json',
    'temp/packed-consumers/report.json',
  ].map(file => requireFile(root, file, '发布报告'))
  const artifacts = packAllFixedPackages(
    root,
    'canary',
    'temp/privacy-release-outputs/canary/packed',
  )
  return scanWithManifests(
    root,
    {
      mode: 'canary',
      modeDir: 'canary',
      targetFiles: [
        ...reports,
        ...artifacts.map(a => path.resolve(root, a.tarball)),
      ],
      artifacts,
      reportFiles: reports,
    },
    locateScanner(root, options),
  )
}

export function devtoolsMode(root, ref, options = {}) {
  if (!ref) fail('devtools 模式需要 release ref 参数')
  const mappings = [
    ['create-zeus@', 'create-zeus'],
    ['vite-plugin@', '@zeus-js/vite-plugin'],
    ['devtools-consumer@', '@zeus-js/devtools-consumer'],
    ['compiler-wasm@', '@zeus-js/compiler-wasm'],
  ]
  const match = mappings.find(([prefix]) => ref.startsWith(prefix))
  if (!match) fail(`不支持的 devtools release ref：${ref}`)
  const [prefix, name] = match

  const reports = []
  if (prefix === 'create-zeus@') {
    reports.push(
      requireFile(root, 'temp/create-zeus-registry/report.json', '发布报告'),
    )
  }
  const info = findPackageDir(root, name)
  if (!info.version) fail(`发布包缺少 version：${name}`)
  const destRel = 'temp/privacy-release-outputs/devtools/packed'
  const destAbs = path.resolve(root, destRel)
  fs.rmSync(destAbs, { recursive: true, force: true })
  fs.mkdirSync(destAbs, { recursive: true })
  const tarballAbs = packWorkspacePackage(root, info.relativeDir, destRel)
  const artifacts = [
    artifactFromTarball(root, { name, version: info.version, tarballAbs }),
  ]
  return scanWithManifests(
    root,
    {
      mode: 'devtools',
      modeDir: 'devtools',
      targetFiles: [
        ...reports,
        ...artifacts.map(a => path.resolve(root, a.tarball)),
      ],
      artifacts,
      reportFiles: reports,
    },
    locateScanner(root, options),
  )
}

export function reportsMode(root, files, options = {}) {
  if (files.length === 0) fail('reports 模式需要至少一个制品路径')
  const reports = files.map(file => requireFile(root, file, '发布报告'))
  const label =
    files.length === 1
      ? sanitizeSegment(path.basename(files[0]).replace(/\.[^.]+$/, ''))
      : 'batch'
  return scanWithManifests(
    root,
    {
      mode: 'reports',
      modeDir: `reports-${label}`,
      targetFiles: reports,
      artifacts: [],
      reportFiles: reports,
    },
    locateScanner(root, options),
  )
}

export function lookupRegistryIntegrity(spec) {
  const output = run(process.cwd(), 'npm', [
    'view',
    spec,
    'dist.integrity',
    '--json',
    '--registry',
    'https://registry.npmjs.org',
  ])
  let parsed
  try {
    parsed = JSON.parse(output)
  } catch {
    parsed = output.trim().replace(/^"|"$/g, '')
  }
  if (Array.isArray(parsed)) parsed = parsed[0]
  if (typeof parsed !== 'string' || !parsed.startsWith('sha512-')) {
    fail(`registry 未返回有效 dist.integrity：${spec}`)
  }
  return parsed
}

/**
 * 发布后核对：本地 tarball 必须仍是扫描时记录的文件；registry 的
 * `dist.integrity` 必须等于该 tarball 的 sha512 SRI。
 */
export function verifyPublishedArtifacts(root, manifest, options = {}) {
  const lookupIntegrity = options.lookupIntegrity ?? lookupRegistryIntegrity
  if (!manifest || manifest.schema !== OUTPUT_SCHEMA) {
    fail('扫描摘要清单格式无效')
  }
  if (typeof manifest.recordManifest !== 'string') {
    fail('扫描摘要清单缺少扫描记录路径')
  }
  const record = readJsonFile(root, manifest.recordManifest)
  if (!record || record.version !== 1 || !Array.isArray(record.files)) {
    fail('扫描摘要记录格式无效')
  }
  const recorded = new Map(
    record.files.map(entry => [entry.path, entry.sha256]),
  )
  const fixed = manifest.mode.startsWith('core')
    ? new Set(readFixedPackages(root))
    : null
  const artifacts = (manifest.artifacts ?? []).filter(
    artifact => !fixed || fixed.has(artifact.name),
  )
  if (artifacts.length === 0) fail('发布清单中没有可校验的已扫描 tarball')
  for (const artifact of artifacts) {
    if (
      typeof artifact.name !== 'string' ||
      typeof artifact.version !== 'string' ||
      typeof artifact.tarball !== 'string' ||
      typeof artifact.sha256 !== 'string' ||
      typeof artifact.integrity !== 'string'
    ) {
      fail('发布清单包含无效 tarball 条目')
    }
    const abs = path.resolve(root, artifact.tarball)
    normalizeRel(root, abs, `已扫描 tarball ${artifact.name} `)
    let buffer
    try {
      buffer = fs.readFileSync(abs)
    } catch {
      fail(`已扫描 tarball 缺失：${artifact.tarball}`)
    }
    const actualSha = sha256(buffer)
    if (actualSha !== artifact.sha256) {
      fail(`本地 tarball 在扫描后发生变化：${artifact.name}`)
    }
    if (recorded.get(artifact.tarball) !== actualSha) {
      fail(`扫描记录缺少或摘要不一致：${artifact.name}`)
    }
    const actualIntegrity = integrity(buffer)
    if (actualIntegrity !== artifact.integrity) {
      fail(`本地 tarball 的 sha512 SRI 与扫描清单不一致：${artifact.name}`)
    }
    const published = lookupIntegrity(`${artifact.name}@${artifact.version}`)
    if (published !== actualIntegrity) {
      fail(
        `已发布 tarball 摘要与扫描 tarball 不一致：${artifact.name}@${artifact.version}（扫描 ${actualIntegrity}，registry ${published}）`,
      )
    }
  }
  console.log(
    `[privacy] registry dist.integrity 校验通过：${artifacts.length} 个已扫描 tarball`,
  )
  return artifacts.length
}

export function locateVerifyManifest(root, explicit) {
  if (explicit) return explicit
  for (const mode of ['core', 'core-bootstrap']) {
    const candidate = `temp/privacy-release-outputs/${mode}/publish-manifest.json`
    if (fs.existsSync(path.resolve(root, candidate))) return candidate
  }
  fail('找不到已扫描发布清单（core 或 core-bootstrap）')
}

export function runMode(mode, args = [], options = {}) {
  const root = path.resolve(options.root ?? process.cwd())
  if (mode === 'core') return coreMode(root, options)
  if (mode === 'core-bootstrap') return bootstrapMode(root, options)
  if (mode === 'canary') return canaryMode(root, options)
  if (mode === 'devtools') return devtoolsMode(root, args[0], options)
  if (mode === 'reports') return reportsMode(root, args, options)
  if (mode === 'verify-published') {
    const manifestPath = locateVerifyManifest(root, args[0])
    const manifest = readJsonFile(root, manifestPath)
    const count = verifyPublishedArtifacts(root, manifest, options)
    return { manifest, manifestPath, verified: count }
  }
  fail(`未知模式：${mode}`)
}

export async function main(argv = process.argv.slice(2)) {
  const [mode, ...rest] = argv
  if (!mode) {
    fail(
      '用法：node scripts/privacy/scan-release-outputs.mjs <core|core-bootstrap|canary|devtools|reports|verify-published> [参数...]',
    )
  }
  return runMode(mode, rest)
}

if (
  process.argv[1] &&
  import.meta.url === pathToFileURL(path.resolve(process.argv[1])).href
) {
  main().catch(error => {
    if (error instanceof ReleaseOutputError) {
      console.error(`[privacy] ${error.message}`)
      process.exit(error.exitCode)
    }
    throw error
  })
}
