import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import {
  PrivacyFindingError,
  PrivacyScanError,
  loadRuntimeOptions,
  parseExpectedManifest,
  readTermsFile,
  scanArtifacts,
} from './artifact-scan.mjs'

const USAGE =
  '用法: node scripts/privacy/check-artifacts.mjs [--expect <manifest.json>] [--record <manifest.json>] [--terms-file <file>] [--gitleaks <bin>] <制品路径...>'

function usageError(message) {
  console.error(`[privacy] ${message}`)
  console.error(USAGE)
  process.exitCode = 1
}

function main(args) {
  const targets = []
  let expectPath
  let recordPath
  let termsFile
  let gitleaksPath
  for (let index = 0; index < args.length; index++) {
    const arg = args[index]
    if (arg === '--help' || arg === '-h') {
      console.log(USAGE)
      return
    }
    if (
      arg === '--expect' ||
      arg === '--record' ||
      arg === '--terms-file' ||
      arg === '--gitleaks'
    ) {
      const value = args[++index]
      if (!value) {
        usageError(`${arg} 缺少参数值`)
        return
      }
      if (arg === '--expect') expectPath = value
      else if (arg === '--record') recordPath = value
      else if (arg === '--terms-file') termsFile = value
      else gitleaksPath = value
      continue
    }
    if (arg.startsWith('--')) {
      usageError('存在未知参数')
      return
    }
    targets.push(arg)
  }
  if (!targets.length) {
    usageError('未提供待扫描的制品路径')
    return
  }
  const cwd = process.cwd()
  let expected
  if (expectPath) {
    let text
    try {
      text = readFileSync(resolve(cwd, expectPath), 'utf8')
    } catch {
      console.error('[privacy] 摘要清单无法读取，已中止')
      process.exitCode = 1
      return
    }
    expected = parseExpectedManifest(text)
  }
  const overrides = {}
  if (termsFile) overrides.terms = readTermsFile(termsFile, cwd)
  if (gitleaksPath) overrides.gitleaks = gitleaksPath
  const runtime = loadRuntimeOptions(cwd, overrides)
  const report = scanArtifacts(targets, {
    cwd,
    terms: runtime.terms,
    gitleaks: runtime.gitleaks,
    expected,
    record: recordPath,
  })
  const tailCount = report.files.filter(file => file.tailOnly).length
  console.log(
    `[privacy] 制品扫描通过：${report.fileCount} 个文件${
      tailCount ? `（${tailCount} 个日志仅扫描尾部，已记录策略）` : ''
    }`,
  )
}

try {
  main(process.argv.slice(2))
} catch (error) {
  if (error instanceof PrivacyFindingError) {
    console.error(
      `[privacy] 制品隐私命中：${error.location} 包含${error.category}`,
    )
  } else if (error instanceof PrivacyScanError) {
    console.error(`[privacy] 制品扫描中止：${error.message}`)
  } else {
    console.error('[privacy] 制品扫描中止：内部错误，已中止')
  }
  process.exitCode = 1
}
