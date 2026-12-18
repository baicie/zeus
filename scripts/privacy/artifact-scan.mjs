import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { lstatSync, readFileSync, readdirSync, writeFileSync } from 'node:fs'
import { isAbsolute, relative, resolve, sep } from 'node:path'
import { gunzipSync, inflateSync } from 'node:zlib'
import { classify, normalize } from './rules.mjs'

// Every limit is a hard, fail-closed policy. Logs are the one explicit
// exception: only their tail is scanned, and the result records that fact.
export const DEFAULT_LIMITS = Object.freeze({
  maxFileBytes: 64 * 1024 * 1024,
  maxTextBytes: 16 * 1024 * 1024,
  maxTarballBytes: 64 * 1024 * 1024,
  maxUnpackedBytes: 64 * 1024 * 1024,
  maxEntryBytes: 16 * 1024 * 1024,
  maxEntries: 10_000,
  maxMetadataBytes: 4 * 1024 * 1024,
  maxBinaryExtractedBytes: 16 * 1024 * 1024,
  maxBinaryStrings: 500_000,
  logTailBytes: 256 * 1024,
})

export class PrivacyScanError extends Error {
  constructor(message) {
    super(message)
    this.name = 'PrivacyScanError'
  }
}

export class PrivacyFindingError extends Error {
  constructor(category, location) {
    super(category)
    this.name = 'PrivacyFindingError'
    this.category = category
    this.location = location
  }
}

function fail(message) {
  throw new PrivacyScanError(message)
}

function hit(category, location) {
  throw new PrivacyFindingError(category, location)
}

function safeDisplay(value) {
  return value.replace(/[\p{Cc}\p{Cf}]/gu, '?').slice(0, 160)
}

function classifyOrThrow(text, location, terms) {
  const category = classify(text, terms)
  if (category) hit(category, location)
}

function inspectText(text, label, ctx) {
  let lineNumber = 0
  for (const line of text.split(/\r\n|\n|\r/)) {
    lineNumber++
    classifyOrThrow(line, `${label} 第 ${lineNumber} 行`, ctx.terms)
  }
  if (ctx.gitleaks) ctx.pending.push(text)
}

function sha256(buffer) {
  return createHash('sha256').update(buffer).digest('hex')
}

function decodeUtf8(buffer, label) {
  try {
    return new TextDecoder('utf-8', { fatal: true }).decode(buffer)
  } catch {
    fail(`${label} 不是有效 UTF-8 文本`)
  }
}

function normalizeRelativePath(value, label) {
  if (
    typeof value !== 'string' ||
    !value ||
    value.includes('\0') ||
    value.includes('\\') ||
    value.startsWith('/') ||
    /^[A-Za-z]:/.test(value)
  ) {
    fail(`${label} 路径无效或发生逃逸`)
  }
  const segments = []
  for (const segment of value.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') fail(`${label} 路径无效或发生逃逸`)
    segments.push(segment)
  }
  if (!segments.length) fail(`${label} 路径无效或发生逃逸`)
  return segments.join('/')
}

export function parseExpectedManifest(text) {
  let manifest
  try {
    manifest = JSON.parse(text)
  } catch {
    fail('摘要清单格式无效')
  }
  if (
    !manifest ||
    typeof manifest !== 'object' ||
    Array.isArray(manifest) ||
    manifest.version !== 1
  ) {
    fail('摘要清单格式无效')
  }
  let entries
  if (Array.isArray(manifest.files)) {
    entries = manifest.files.map(item =>
      item && typeof item === 'object' ? [item.path, item.sha256] : [],
    )
  } else if (manifest.files && typeof manifest.files === 'object') {
    entries = Object.entries(manifest.files)
  } else {
    fail('摘要清单格式无效')
  }
  if (!entries.length) fail('摘要清单为空')
  const expected = new Map()
  for (const [entryPath, digest] of entries) {
    const normalized = normalizeRelativePath(entryPath, '摘要清单')
    if (
      typeof digest !== 'string' ||
      !/^[0-9a-f]{64}$/.test(digest) ||
      expected.has(normalized)
    ) {
      fail('摘要清单格式无效或存在重复路径')
    }
    expected.set(normalized, digest)
  }
  return expected
}

export function readTermsFile(filePath, cwd = process.cwd()) {
  let content
  try {
    content = readFileSync(resolve(cwd, filePath), 'utf8')
  } catch {
    fail('私有词表读取失败，已中止')
  }
  const terms = content.split(/\r?\n/).map(normalize).filter(Boolean)
  if (!terms.length) fail('本机敏感词表为空')
  return terms
}

export function loadRuntimeOptions(cwd = process.cwd(), overrides = {}) {
  const hasExplicitTerms = overrides.terms !== undefined
  const hasExplicitGitleaks = overrides.gitleaks !== undefined
  const explicit = hasExplicitTerms || hasExplicitGitleaks
  const normalizeTerms = terms => (terms ?? []).map(normalize).filter(Boolean)

  const top = spawnSync('git', ['rev-parse', '--show-toplevel'], {
    cwd,
    encoding: 'utf8',
  })
  if (top.error || top.status !== 0) {
    if (!explicit) {
      fail(
        '无法确认 Git 工作树，请在 Git 检出内运行，或显式传入 terms/gitleaks 配置（CLI 可用 --terms-file）',
      )
    }
    return {
      terms: hasExplicitTerms ? normalizeTerms(overrides.terms) : [],
      gitleaks: hasExplicitGitleaks ? overrides.gitleaks : undefined,
    }
  }
  const repo = top.stdout.trim()
  const setting = key => {
    const result = spawnSync(
      'git',
      ['config', '--local', '--get', `privacy.${key}`],
      { cwd: repo, encoding: 'utf8' },
    )
    if (result.error) fail('无法读取隐私配置')
    if (result.status === 1) return ''
    if (result.status !== 0) fail('无法读取隐私配置')
    return result.stdout.trim()
  }
  let terms
  if (hasExplicitTerms) {
    terms = normalizeTerms(overrides.terms)
  } else {
    const termsFile = setting('termsFile')
    terms = termsFile ? readTermsFile(termsFile, cwd) : []
  }
  const gitleaks = hasExplicitGitleaks
    ? overrides.gitleaks
    : setting('gitleaks') || undefined
  return { terms, gitleaks }
}

function resolveLimits(overrides = {}) {
  const limits = { ...DEFAULT_LIMITS, ...overrides }
  for (const value of Object.values(limits)) {
    if (!Number.isSafeInteger(value) || value <= 0) {
      fail('扫描上限配置无效')
    }
  }
  return limits
}

function relativeKey(abs, cwd) {
  const rel = relative(cwd, abs)
  if (rel === '') return ''
  if (
    isAbsolute(rel) ||
    rel === '..' ||
    rel.startsWith(`..${sep}`) ||
    rel.split(sep).includes('..')
  ) {
    fail('路径逃逸或无效路径，已中止')
  }
  return rel.split(sep).join('/')
}

function discoverTargets(targets, cwd, terms) {
  if (!Array.isArray(targets) || !targets.length) {
    fail('未提供待扫描的制品路径')
  }
  const files = new Map()
  let discoveredOrder = 0

  function addFile(abs, rel) {
    if (!rel) fail('目标路径无效')
    if (files.has(rel)) return
    const category = classify(rel, terms)
    if (category) hit(category, `目标 #${discoveredOrder + 1} 路径`)
    const st = lstatSync(abs)
    files.set(rel, {
      abs,
      rel,
      label: safeDisplay(rel),
      size: st.size,
    })
  }

  function walk(dirAbs, dirLabel) {
    let names
    try {
      names = readdirSync(dirAbs).sort()
    } catch {
      fail(`${dirLabel} 无法读取目录`)
    }
    for (const [index, name] of names.entries()) {
      const childAbs = resolve(dirAbs, name)
      const rel = relativeKey(childAbs, cwd)
      const pathLocation = `${dirLabel} 内路径 #${index + 1}`
      const category = classify(rel, terms)
      if (category) hit(category, pathLocation)
      let st
      try {
        st = lstatSync(childAbs)
      } catch {
        fail(`${dirLabel} 内文件无法读取`)
      }
      if (st.isSymbolicLink()) {
        fail(`${dirLabel} 内发现符号链接，已中止`)
      }
      if (st.isDirectory()) {
        walk(childAbs, safeDisplay(rel))
      } else if (st.isFile()) {
        if (files.has(rel)) continue
        files.set(rel, {
          abs: childAbs,
          rel,
          label: safeDisplay(rel),
          size: st.size,
        })
      } else {
        fail(`${dirLabel} 内包含特殊文件，已中止`)
      }
    }
  }

  for (const [index, target] of targets.entries()) {
    discoveredOrder = index
    if (typeof target !== 'string' || !target || target.includes('\0')) {
      fail(`目标 #${index + 1} 路径无效`)
    }
    const abs = resolve(cwd, target)
    const rel = relativeKey(abs, cwd)
    if (rel) classifyOrThrow(rel, `目标 #${index + 1} 路径`, terms)
    if (rel) {
      let cursor = cwd
      for (const segment of rel.split('/')) {
        cursor = resolve(cursor, segment)
        let component
        try {
          component = lstatSync(cursor)
        } catch {
          fail(`目标 #${index + 1} 不存在或无法读取`)
        }
        if (component.isSymbolicLink()) {
          fail(`目标 #${index + 1} 是符号链接，已中止`)
        }
      }
    }
    let st
    try {
      st = lstatSync(abs)
    } catch {
      fail(`目标 #${index + 1} 不存在或无法读取`)
    }
    if (st.isSymbolicLink()) {
      fail(`目标 #${index + 1} 是符号链接，已中止`)
    }
    if (st.isDirectory()) {
      walk(abs, rel ? safeDisplay(rel) : `目标 #${index + 1}`)
    } else if (st.isFile()) {
      if (!rel) fail('目标路径无效')
      addFile(abs, rel)
    } else {
      fail(`目标 #${index + 1} 不是普通文件或目录`)
    }
  }
  if (!files.size) fail('未发现可扫描的文件')
  return [...files.values()].sort((a, b) =>
    a.rel < b.rel ? -1 : a.rel > b.rel ? 1 : 0,
  )
}

const JSON_EXTENSIONS = new Set([
  '.json',
  '.jsonl',
  '.ndjson',
  '.geojson',
  '.webmanifest',
  '.ipynb',
])

const TEXT_EXTENSIONS = new Set([
  '.txt',
  '.md',
  '.markdown',
  '.rst',
  '.html',
  '.htm',
  '.xhtml',
  '.js',
  '.mjs',
  '.cjs',
  '.jsx',
  '.ts',
  '.mts',
  '.cts',
  '.tsx',
  '.css',
  '.svg',
  '.xml',
  '.yml',
  '.yaml',
  '.toml',
  '.ini',
  '.cfg',
  '.conf',
  '.csv',
  '.tsv',
  '.json5',
  '.sh',
  '.ps1',
  '.bat',
])

const TEXT_BASENAME =
  /^(?:license|licence|notice|readme|changelog|authors|contributing|copying|patents|security|codeowners)(?:\.|$)|^\.(?:npmrc|npmignore|gitignore|gitattributes|editorconfig|eslintrc|prettierrc|babelrc)(?:\.|$)/i

function extensionOf(filePath) {
  const base = filePath.toLowerCase().split('/').pop() ?? ''
  const dot = base.lastIndexOf('.')
  return dot > 0 ? base.slice(dot) : ''
}

function kindFromPath(filePath, locationLabel) {
  const lower = filePath.toLowerCase()
  const base = lower.split('/').pop() ?? ''
  if (lower.endsWith('.tgz') || lower.endsWith('.tar.gz')) return 'tgz'
  if (lower.endsWith('.tar')) return 'tar'
  if (lower.endsWith('.map')) return 'sourcemap'
  if (lower.endsWith('.png')) return 'png'
  if (lower.endsWith('.jpg') || lower.endsWith('.jpeg')) return 'jpeg'
  if (lower.endsWith('.log')) return 'log'
  if (lower.endsWith('.node') || lower.endsWith('.wasm')) return 'binary'
  const extension = extensionOf(filePath)
  if (JSON_EXTENSIONS.has(extension)) return 'json'
  if (TEXT_EXTENSIONS.has(extension) || TEXT_BASENAME.test(base)) {
    return 'text'
  }
  fail(`${locationLabel} 的格式不受支持`)
}

const CRC_TABLE = (() => {
  const table = new Uint32Array(256)
  for (let i = 0; i < 256; i++) {
    let value = i
    for (let bit = 0; bit < 8; bit++) {
      value = value & 1 ? 0xedb88320 ^ (value >>> 1) : value >>> 1
    }
    table[i] = value >>> 0
  }
  return table
})()

export function crc32(buffer) {
  let crc = 0xffffffff
  for (let i = 0; i < buffer.length; i++) {
    crc = CRC_TABLE[(crc ^ buffer[i]) & 0xff] ^ (crc >>> 8)
  }
  return (crc ^ 0xffffffff) >>> 0
}

function inflateBounded(data, label, limit) {
  let result
  try {
    result = inflateSync(data, { maxOutputLength: limit })
  } catch {
    fail(`${label} 元数据解压失败或超过上限`)
  }
  if (result.length > limit) fail(`${label} 元数据解压失败或超过上限`)
  return result
}

function scanBinaryMetadata(payload, label, ctx) {
  if (payload.length > ctx.limits.maxMetadataBytes) {
    fail(`${label} 元数据超过扫描上限`)
  }
  const asciiRuns = payload.toString('latin1').match(/[\x20-\x7e]{4,}/g) ?? []
  for (const [index, run] of asciiRuns.entries()) {
    inspectText(run, `${label} ASCII 片段 #${index + 1}`, ctx)
  }
  inspectText(
    new TextDecoder('utf-8').decode(payload),
    `${label} UTF-8 文本`,
    ctx,
  )
  inspectText(
    new TextDecoder('utf-16le').decode(payload),
    `${label} UTF-16LE 文本`,
    ctx,
  )
  inspectText(
    new TextDecoder('utf-16be').decode(payload),
    `${label} UTF-16BE 文本`,
    ctx,
  )
}

const UNPRINTABLE_UNICODE = /[\p{Cc}\p{Cf}\p{Cs}\p{Co}\p{Cn}\p{Zl}\p{Zp}]/u

function isPrintableCodePoint(codePoint) {
  if (codePoint < 0x20 || codePoint === 0x7f) return false
  if (codePoint >= 0x80 && codePoint <= 0x9f) return false
  if (codePoint <= 0x7e) return true
  return !UNPRINTABLE_UNICODE.test(String.fromCodePoint(codePoint))
}

function printableUtf8Length(buffer, index) {
  const first = buffer[index]
  if (first >= 0x20 && first <= 0x7e) return 1
  let size
  let codePoint
  if (first >= 0xc2 && first <= 0xdf) {
    if (index + 1 >= buffer.length) return 0
    const second = buffer[index + 1]
    if ((second & 0xc0) !== 0x80) return 0
    size = 2
    codePoint = ((first & 0x1f) << 6) | (second & 0x3f)
  } else if (first >= 0xe0 && first <= 0xef) {
    if (index + 2 >= buffer.length) return 0
    const second = buffer[index + 1]
    const third = buffer[index + 2]
    if (
      (second & 0xc0) !== 0x80 ||
      (third & 0xc0) !== 0x80 ||
      (first === 0xe0 && second < 0xa0) ||
      (first === 0xed && second >= 0xa0)
    ) {
      return 0
    }
    size = 3
    codePoint = ((first & 0x0f) << 12) | ((second & 0x3f) << 6) | (third & 0x3f)
  } else if (first >= 0xf0 && first <= 0xf4) {
    if (index + 3 >= buffer.length) return 0
    const second = buffer[index + 1]
    const third = buffer[index + 2]
    const fourth = buffer[index + 3]
    if (
      (second & 0xc0) !== 0x80 ||
      (third & 0xc0) !== 0x80 ||
      (fourth & 0xc0) !== 0x80 ||
      (first === 0xf0 && second < 0x90) ||
      (first === 0xf4 && second >= 0x90)
    ) {
      return 0
    }
    size = 4
    codePoint =
      ((first & 0x07) << 18) |
      ((second & 0x3f) << 12) |
      ((third & 0x3f) << 6) |
      (fourth & 0x3f)
    if (codePoint < 0x10000 || codePoint > 0x10ffff) return 0
  } else {
    return 0
  }
  return isPrintableCodePoint(codePoint) ? size : 0
}

function utf16Printable(unit) {
  return (
    (unit >= 0x20 && unit <= 0x7e) ||
    (unit >= 0xa0 && unit <= 0x24f) ||
    (unit >= 0x370 && unit <= 0x3ff) ||
    (unit >= 0x400 && unit <= 0x52f) ||
    (unit >= 0x3000 && unit <= 0x30ff) ||
    (unit >= 0x4e00 && unit <= 0x9fff) ||
    (unit >= 0xac00 && unit <= 0xd7a3) ||
    (unit >= 0xff00 && unit <= 0xffef)
  )
}

// .node and .wasm are opaque binary containers: never execute, never silently
// skip. Extract bounded printable ASCII/UTF-8 and UTF-16LE strings and report
// only the safe artifact/entry label plus byte offset.
function scanBinaryStrings(buffer, label, ctx) {
  const emit = (start, end, description, encoding) => {
    const text =
      encoding === 'utf8'
        ? decodeUtf8(buffer.subarray(start, end), label)
        : new TextDecoder('utf-16le').decode(buffer.subarray(start, end))
    ctx.binaryStrings++
    if (ctx.binaryStrings > ctx.limits.maxBinaryStrings) {
      fail(`${label} 二进制可打印字符串数量超过扫描上限`)
    }
    ctx.binaryExtractedBytes += text.length
    if (ctx.binaryExtractedBytes > ctx.limits.maxBinaryExtractedBytes) {
      fail(`${label} 二进制可打印字符串超过扫描上限`)
    }
    inspectText(text, `${label} ${description} 偏移 ${start}`, ctx)
  }

  let start = -1
  let chars = 0
  let hasNonAscii = false
  let index = 0
  while (index < buffer.length) {
    const size = printableUtf8Length(buffer, index)
    if (size) {
      if (start < 0) {
        start = index
        chars = 0
        hasNonAscii = false
      }
      chars++
      if (size > 1) hasNonAscii = true
      index += size
      continue
    }
    if (start >= 0) {
      if (chars >= (hasNonAscii ? 2 : 4)) {
        emit(start, index, '二进制可打印字符串', 'utf8')
      }
      start = -1
    }
    index++
  }
  if (start >= 0 && chars >= (hasNonAscii ? 2 : 4)) {
    emit(start, buffer.length, '二进制可打印字符串', 'utf8')
  }

  for (const alignment of [0, 1]) {
    start = -1
    let units = 0
    let cursor = alignment
    const flush = end => {
      if (start >= 0 && units >= 4) {
        emit(start, end, 'UTF-16LE 可打印字符串', 'utf16le')
      }
      start = -1
      units = 0
    }
    while (cursor + 1 < buffer.length) {
      const unit = buffer[cursor] | (buffer[cursor + 1] << 8)
      if (utf16Printable(unit)) {
        if (start < 0) {
          start = cursor
          units = 0
        }
        units++
        cursor += 2
        continue
      }
      flush(cursor)
      cursor += 2
    }
    flush(cursor)
  }
}

function pngChunkText(keyword, text, label, ctx) {
  inspectText(keyword, `${label} 关键字`, ctx)
  inspectText(text, `${label} 文本`, ctx)
}

function scanPng(buffer, label, ctx) {
  const signature = Buffer.from([
    0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
  ])
  if (buffer.length < 8 || !buffer.subarray(0, 8).equals(signature)) {
    fail(`${label} PNG 签名无效`)
  }
  let offset = 8
  let sawIhdr = false
  let sawIend = false
  let sawIdat = false
  let textCount = 0
  const allowedAncillary = new Set([
    'PLTE',
    'gAMA',
    'cHRM',
    'sRGB',
    'sBIT',
    'bKGD',
    'hIST',
    'pHYs',
    'sPLT',
    'tIME',
    'tRNS',
    'oFFs',
    'pCAL',
    'sCAL',
    'sTER',
    'acTL',
    'fcTL',
    'fdAT',
  ])
  while (offset < buffer.length) {
    if (buffer.length - offset < 12) fail(`${label} PNG 块被截断`)
    const length = buffer.readUInt32BE(offset)
    const type = buffer.toString('latin1', offset + 4, offset + 8)
    if (!/^[A-Za-z]{4}$/.test(type)) fail(`${label} PNG 块类型无效`)
    const dataStart = offset + 8
    const dataEnd = dataStart + length
    if (dataEnd + 4 > buffer.length) fail(`${label} PNG 块被截断`)
    if (
      crc32(buffer.subarray(offset + 4, dataEnd)) !==
      buffer.readUInt32BE(dataEnd)
    ) {
      fail(`${label} PNG 块校验失败`)
    }
    if (
      ['tEXt', 'zTXt', 'iTXt', 'eXIf', 'iCCP'].includes(type) &&
      length > ctx.limits.maxMetadataBytes
    ) {
      fail(`${label} PNG 元数据超过扫描上限`)
    }
    if (!sawIhdr && type !== 'IHDR') fail(`${label} PNG 结构无效`)
    if (type === 'IHDR') {
      if (sawIhdr || length !== 13) fail(`${label} PNG 结构无效`)
      sawIhdr = true
    } else if (type === 'IEND') {
      if (length !== 0 || !sawIhdr) fail(`${label} PNG 结构无效`)
      sawIend = true
      offset = dataEnd + 4
      if (offset !== buffer.length) {
        fail(`${label} PNG 尾部存在未解析数据`)
      }
      break
    } else if (type === 'IDAT') {
      sawIdat = true
    } else if (type === 'tEXt') {
      textCount++
      const data = buffer.subarray(dataStart, dataEnd)
      const separator = data.indexOf(0)
      if (separator <= 0) fail(`${label} PNG 文本块格式无效`)
      pngChunkText(
        data.toString('latin1', 0, separator),
        data.toString('latin1', separator + 1),
        `${label} PNG tEXt #${textCount}`,
        ctx,
      )
    } else if (type === 'zTXt') {
      textCount++
      const data = buffer.subarray(dataStart, dataEnd)
      const separator = data.indexOf(0)
      if (separator <= 0 || separator + 1 >= data.length) {
        fail(`${label} PNG 文本块格式无效`)
      }
      if (data[separator + 1] !== 0) fail(`${label} PNG 文本压缩方式不支持`)
      const keyword = data.toString('latin1', 0, separator)
      const inflated = inflateBounded(
        data.subarray(separator + 2),
        `${label} PNG zTXt #${textCount}`,
        ctx.limits.maxMetadataBytes,
      )
      pngChunkText(
        keyword,
        inflated.toString('latin1'),
        `${label} PNG zTXt #${textCount}`,
        ctx,
      )
    } else if (type === 'iTXt') {
      textCount++
      const data = buffer.subarray(dataStart, dataEnd)
      const separator = data.indexOf(0)
      if (separator <= 0 || separator + 3 > data.length) {
        fail(`${label} PNG 文本块格式无效`)
      }
      const keyword = data.toString('latin1', 0, separator)
      const flag = data[separator + 1]
      const method = data[separator + 2]
      if ((flag !== 0 && flag !== 1) || method !== 0) {
        fail(`${label} PNG 文本压缩方式不支持`)
      }
      let cursor = separator + 3
      const languageEnd = data.indexOf(0, cursor)
      if (languageEnd < 0) fail(`${label} PNG 文本块格式无效`)
      const language = data.toString('latin1', cursor, languageEnd)
      cursor = languageEnd + 1
      const translatedEnd = data.indexOf(0, cursor)
      if (translatedEnd < 0) fail(`${label} PNG 文本块格式无效`)
      const translated = decodeUtf8(
        data.subarray(cursor, translatedEnd),
        `${label} PNG iTXt #${textCount}`,
      )
      let textBytes = data.subarray(translatedEnd + 1)
      if (flag === 1) {
        textBytes = inflateBounded(
          textBytes,
          `${label} PNG iTXt #${textCount}`,
          ctx.limits.maxMetadataBytes,
        )
      }
      const text = decodeUtf8(textBytes, `${label} PNG iTXt #${textCount}`)
      inspectText(keyword, `${label} PNG iTXt #${textCount} 关键字`, ctx)
      inspectText(language, `${label} PNG iTXt #${textCount} 语言`, ctx)
      inspectText(translated, `${label} PNG iTXt #${textCount} 译名`, ctx)
      inspectText(text, `${label} PNG iTXt #${textCount} 文本`, ctx)
    } else if (type === 'eXIf') {
      scanBinaryMetadata(
        buffer.subarray(dataStart, dataEnd),
        `${label} PNG eXIf`,
        ctx,
      )
    } else if (type === 'iCCP') {
      const data = buffer.subarray(dataStart, dataEnd)
      const separator = data.indexOf(0)
      if (separator <= 0 || separator + 1 >= data.length) {
        fail(`${label} PNG iCCP 格式无效`)
      }
      if (data[separator + 1] !== 0) fail(`${label} PNG iCCP 压缩方式不支持`)
      inspectText(
        data.toString('latin1', 0, separator),
        `${label} PNG iCCP 名称`,
        ctx,
      )
      const profile = inflateBounded(
        data.subarray(separator + 2),
        `${label} PNG iCCP`,
        ctx.limits.maxMetadataBytes,
      )
      scanBinaryMetadata(profile, `${label} PNG iCCP`, ctx)
    } else if (!allowedAncillary.has(type)) {
      fail(`${label} PNG 包含不支持的块类型`)
    }
    offset = dataEnd + 4
  }
  if (!sawIhdr || !sawIend || !sawIdat) fail(`${label} PNG 结构不完整`)
}

function skipJpegEntropy(buffer, position, label) {
  while (position < buffer.length) {
    if (buffer[position] !== 0xff) {
      position++
      continue
    }
    let cursor = position + 1
    while (cursor < buffer.length && buffer[cursor] === 0xff) cursor++
    if (cursor >= buffer.length) fail(`${label} JPEG 结构不完整`)
    const code = buffer[cursor]
    if (code === 0x00 || (code >= 0xd0 && code <= 0xd7)) {
      position = cursor + 1
      continue
    }
    return cursor - 1
  }
  fail(`${label} JPEG 结构不完整`)
}

function scanJpeg(buffer, label, ctx) {
  if (buffer.length < 4 || buffer[0] !== 0xff || buffer[1] !== 0xd8) {
    fail(`${label} JPEG 签名无效`)
  }
  let position = 2
  let sawSof = false
  let sawSos = false
  let sawEoi = false
  let segmentCount = 0
  while (position < buffer.length) {
    if (buffer[position] !== 0xff) fail(`${label} JPEG 结构无效`)
    while (position < buffer.length && buffer[position] === 0xff) position++
    if (position >= buffer.length) fail(`${label} JPEG 结构不完整`)
    const marker = buffer[position++]
    if (marker === 0xd9) {
      sawEoi = true
      if (position !== buffer.length) {
        fail(`${label} JPEG 尾部存在未解析数据`)
      }
      break
    }
    if (
      marker === 0xd8 ||
      marker === 0x01 ||
      (marker >= 0xd0 && marker <= 0xd7)
    ) {
      continue
    }
    if (position + 2 > buffer.length) fail(`${label} JPEG 段被截断`)
    const length = buffer.readUInt16BE(position)
    if (length < 2 || position + length > buffer.length) {
      fail(`${label} JPEG 段长度无效`)
    }
    const payloadStart = position + 2
    const payloadEnd = position + length
    if (marker === 0xda) {
      sawSos = true
      position = skipJpegEntropy(buffer, payloadEnd, label)
      continue
    }
    if (
      (marker >= 0xc0 && marker <= 0xc3) ||
      (marker >= 0xc5 && marker <= 0xc7) ||
      (marker >= 0xc9 && marker <= 0xcb) ||
      (marker >= 0xcd && marker <= 0xcf)
    ) {
      sawSof = true
    }
    if ((marker >= 0xe0 && marker <= 0xef) || marker === 0xfe) {
      segmentCount++
      const name = marker === 0xfe ? 'COM' : `APP${marker - 0xe0}`
      scanBinaryMetadata(
        buffer.subarray(payloadStart, payloadEnd),
        `${label} JPEG ${name} 段 #${segmentCount}`,
        ctx,
      )
    }
    position = payloadEnd
  }
  if (!sawSof || !sawSos || !sawEoi) fail(`${label} JPEG 结构不完整`)
}

function walkJson(value, label, ctx) {
  let stringCount = 0
  let keyCount = 0
  const stack = [value]
  while (stack.length) {
    const current = stack.pop()
    if (typeof current === 'string') {
      stringCount++
      inspectText(current, `${label} JSON 字符串 #${stringCount}`, ctx)
    } else if (Array.isArray(current)) {
      for (let i = current.length - 1; i >= 0; i--) stack.push(current[i])
    } else if (current && typeof current === 'object') {
      const entries = Object.entries(current)
      for (let i = entries.length - 1; i >= 0; i--) {
        const [key, child] = entries[i]
        keyCount++
        inspectText(key, `${label} JSON 键 #${keyCount}`, ctx)
        stack.push(child)
      }
    }
  }
}

function scanJson(buffer, label, ctx, { sourceMap = false } = {}) {
  if (buffer.length > ctx.limits.maxTextBytes) {
    fail(`${label} 超过文本扫描上限`)
  }
  const text = decodeUtf8(buffer, label)
  inspectText(text, label, ctx)
  let parsed
  try {
    parsed = JSON.parse(text)
  } catch {
    fail(`${label} ${sourceMap ? 'source map ' : ''}JSON 格式无效`)
  }
  if (
    sourceMap &&
    (!parsed || typeof parsed !== 'object' || Array.isArray(parsed))
  ) {
    fail(`${label} source map 格式无效`)
  }
  walkJson(parsed, label, ctx)
}

function scanJsonLines(buffer, label, ctx) {
  if (buffer.length > ctx.limits.maxTextBytes) {
    fail(`${label} 超过文本扫描上限`)
  }
  const text = decodeUtf8(buffer, label)
  inspectText(text, label, ctx)
  let lineNumber = 0
  for (const line of text.split(/\r\n|\n|\r/)) {
    lineNumber++
    if (!line.trim()) continue
    let parsed
    try {
      parsed = JSON.parse(line)
    } catch {
      fail(`${label} 第 ${lineNumber} 行 JSON 格式无效`)
    }
    walkJson(parsed, `${label} 第 ${lineNumber} 行`, ctx)
  }
}

function decodeHtmlEntities(text) {
  return text.replace(
    /&(?:#(\d+)|#x([0-9a-f]+)|(amp|lt|gt|quot|apos));/gi,
    (match, decimal, hex, named) => {
      if (named) {
        const map = { amp: '&', lt: '<', gt: '>', quot: '"', apos: "'" }
        return map[named.toLowerCase()] ?? match
      }
      const code = decimal ? Number(decimal) : Number.parseInt(hex, 16)
      if (!Number.isFinite(code) || code < 0 || code > 0x10ffff) return match
      try {
        return String.fromCodePoint(code)
      } catch {
        return match
      }
    },
  )
}

function scanInlineSourceMaps(text, label, ctx) {
  const pattern =
    /sourceMappingURL\s*=\s*data:application\/json([^,\s"']*),([^\s"')]+)/g
  let count = 0
  for (const match of text.matchAll(pattern)) {
    count++
    const parameters = match[1]
    const payload = match[2].replace(/[*;]+$/, '')
    const line = text.slice(0, match.index).split('\n').length
    let bytes
    if (/;base64(?:;|$)/i.test(parameters)) {
      bytes = Buffer.from(payload, 'base64')
      if (!payload || (bytes.length === 0 && payload.length > 0)) {
        fail(`${label} 第 ${line} 行内联 source map 无法解码`)
      }
    } else {
      try {
        bytes = Buffer.from(decodeURIComponent(payload), 'utf8')
      } catch {
        fail(`${label} 第 ${line} 行内联 source map 无法解码`)
      }
    }
    if (bytes.length > ctx.limits.maxMetadataBytes) {
      fail(`${label} 第 ${line} 行内联 source map 超过扫描上限`)
    }
    scanJson(bytes, `${label} 第 ${line} 行内联 source map #${count}`, ctx, {
      sourceMap: true,
    })
  }
}

function scanTextArtifact(buffer, label, ctx, filePath) {
  if (buffer.length > ctx.limits.maxTextBytes) {
    fail(`${label} 超过文本扫描上限`)
  }
  const text = decodeUtf8(buffer, label)
  inspectText(text, label, ctx)
  if (/\.(?:html?|xhtml)$/i.test(filePath)) {
    let lineNumber = 0
    for (const line of text.split(/\r\n|\n|\r/)) {
      lineNumber++
      const decoded = decodeHtmlEntities(line)
      if (decoded !== line) {
        inspectText(decoded, `${label} 第 ${lineNumber} 行（实体解码）`, ctx)
      }
    }
  }
  scanInlineSourceMaps(text, label, ctx)
}

function scanLog(buffer, label, ctx, tailAllowed = true) {
  if (buffer.length > ctx.limits.maxFileBytes) {
    fail(`${label} 超过扫描上限`)
  }
  if (!tailAllowed) {
    if (buffer.length > ctx.limits.maxTextBytes) {
      fail(`${label} 超过文本扫描上限`)
    }
    const text = decodeUtf8(buffer, label)
    inspectText(text, label, ctx)
    return { tailOnly: false }
  }
  const truncated = buffer.length > ctx.limits.logTailBytes
  let tail = buffer
  if (truncated) {
    tail = buffer.subarray(buffer.length - ctx.limits.logTailBytes)
    const firstBreak = tail.indexOf(0x0a)
    tail = firstBreak >= 0 ? tail.subarray(firstBreak + 1) : tail
  }
  const tailLabel = truncated ? `${label} 日志尾部` : label
  const text = decodeUtf8(tail, tailLabel)
  inspectText(text, tailLabel, ctx)
  return {
    tailOnly: truncated,
    scannedBytes: tail.length,
    omittedBytes: buffer.length - tail.length,
  }
}

function readTarString(buffer, label) {
  const end = buffer.indexOf(0)
  return decodeUtf8(end >= 0 ? buffer.subarray(0, end) : buffer, label)
}

function parseOctal(buffer, label) {
  const text = buffer.toString('latin1').replace(/\0/g, '').trim()
  if (!text) return 0
  if (!/^[0-7]+$/.test(text)) fail(`${label} 归档头格式无效`)
  const value = Number.parseInt(text, 8)
  if (!Number.isSafeInteger(value)) fail(`${label} 归档头格式无效`)
  return value
}

function isZeroBlock(buffer) {
  for (let i = 0; i < buffer.length; i++) {
    if (buffer[i] !== 0) return false
  }
  return true
}

function parsePax(data, label) {
  const result = { path: null, size: null }
  let position = 0
  while (position < data.length) {
    const space = data.indexOf(0x20, position)
    if (space < 0) fail(`${label} 归档元数据格式无效`)
    const lengthText = data.toString('latin1', position, space)
    if (!/^[1-9]\d*$/.test(lengthText)) {
      fail(`${label} 归档元数据格式无效`)
    }
    const length = Number(lengthText)
    if (!Number.isSafeInteger(length) || position + length > data.length) {
      fail(`${label} 归档元数据格式无效`)
    }
    const record = data.subarray(position, position + length)
    if (record[record.length - 1] !== 0x0a) {
      fail(`${label} 归档元数据格式无效`)
    }
    const body = decodeUtf8(
      record.subarray(space - position + 1, record.length - 1),
      `${label} 归档元数据`,
    )
    const separator = body.indexOf('=')
    if (separator <= 0) fail(`${label} 归档元数据格式无效`)
    const key = body.slice(0, separator)
    const value = body.slice(separator + 1)
    if (key === 'path') {
      if (!value) fail(`${label} 归档元数据路径无效`)
      result.path = value
    } else if (key === 'size') {
      if (!/^\d+$/.test(value)) fail(`${label} 归档元数据大小无效`)
      const size = Number(value)
      if (!Number.isSafeInteger(size)) fail(`${label} 归档元数据大小无效`)
      result.size = size
    } else if (key === 'linkpath') {
      fail(`${label} 不支持链接条目`)
    }
    position += length
  }
  return result
}

function validateArchivePath(rawPath, isDirectory, label) {
  if (
    typeof rawPath !== 'string' ||
    !rawPath ||
    rawPath.includes('\0') ||
    rawPath.includes('\\') ||
    /[\x00-\x1f\x7f]/.test(rawPath) ||
    rawPath.startsWith('/') ||
    /^[A-Za-z]:/.test(rawPath)
  ) {
    fail(`${label} 路径无效或发生逃逸`)
  }
  let value = rawPath
  if (isDirectory) value = value.replace(/\/+$/, '')
  else if (value.endsWith('/')) fail(`${label} 路径无效或发生逃逸`)
  const segments = []
  for (const segment of value.split('/')) {
    if (segment === '' || segment === '.') continue
    if (segment === '..') fail(`${label} 路径无效或发生逃逸`)
    segments.push(segment)
  }
  if (!segments.length) fail(`${label} 路径无效或发生逃逸`)
  return segments.join('/')
}

function scanTar(buffer, label, ctx, compressed) {
  if (buffer.length > ctx.limits.maxTarballBytes) {
    fail(`${label} 压缩包超过扫描上限`)
  }
  let archive
  if (compressed) {
    try {
      archive = gunzipSync(buffer, {
        maxOutputLength: ctx.limits.maxUnpackedBytes,
      })
    } catch {
      fail(`${label} 压缩包解压失败或超过上限`)
    }
    if (archive.length > ctx.limits.maxUnpackedBytes) {
      fail(`${label} 压缩包解压超过上限`)
    }
  } else {
    if (buffer.length > ctx.limits.maxUnpackedBytes) {
      fail(`${label} 归档超过扫描上限`)
    }
    archive = buffer
  }
  if (!archive.length || archive.length % 512 !== 0) {
    fail(`${label} 归档大小无效`)
  }
  let offset = 0
  let entryCount = 0
  let totalBytes = 0
  let sawEnd = false
  let pendingPax = { path: null, size: null }
  let pendingLongName = null

  while (offset < archive.length) {
    if (offset + 512 > archive.length) fail(`${label} 归档被截断`)
    const header = archive.subarray(offset, offset + 512)
    if (isZeroBlock(header)) {
      if (archive.length - offset < 1024) {
        fail(`${label} 归档结束标记不完整`)
      }
      for (let i = offset; i < archive.length; i++) {
        if (archive[i] !== 0) fail(`${label} 归档尾部存在未解析数据`)
      }
      sawEnd = true
      break
    }
    entryCount++
    if (entryCount > ctx.limits.maxEntries) {
      fail(`${label} 归档条目数超过上限`)
    }
    const checksumText = header
      .subarray(148, 156)
      .toString('latin1')
      .replace(/\0/g, '')
      .trim()
    if (!/^[0-7]+$/.test(checksumText)) {
      fail(`${label} 归档头校验失败`)
    }
    const expectedChecksum = Number.parseInt(checksumText, 8)
    let unsignedSum = 0
    let signedSum = 0
    for (let i = 0; i < 512; i++) {
      const byte = i >= 148 && i < 156 ? 0x20 : header[i]
      unsignedSum += byte
      signedSum += byte < 128 ? byte : byte - 256
    }
    if (unsignedSum !== expectedChecksum && signedSum !== expectedChecksum) {
      fail(`${label} 归档头校验失败`)
    }
    const typeFlag = header[156] === 0 ? '0' : String.fromCharCode(header[156])
    const headerSize = parseOctal(header.subarray(124, 136), label)
    let headerName = readTarString(header.subarray(0, 100), label)
    const magic = header.subarray(257, 263).toString('latin1')
    if (magic.startsWith('ustar')) {
      const prefix = readTarString(header.subarray(345, 500), label)
      if (prefix) headerName = `${prefix}/${headerName}`
    }
    const dataStart = offset + 512
    if (dataStart + headerSize > archive.length) {
      fail(`${label} 归档被截断`)
    }
    const paddedSize = Math.ceil(headerSize / 512) * 512
    if (dataStart + paddedSize > archive.length) {
      fail(`${label} 归档被截断`)
    }
    const data = archive.subarray(dataStart, dataStart + headerSize)

    if (
      typeFlag === 'x' ||
      typeFlag === 'L' ||
      typeFlag === 'K' ||
      typeFlag === 'g'
    ) {
      if (headerSize > ctx.limits.maxMetadataBytes) {
        fail(`${label} 归档元数据超过扫描上限`)
      }
      if (typeFlag === 'x') {
        pendingPax = parsePax(data, label)
      } else if (typeFlag === 'L') {
        if (headerSize > 4096) fail(`${label} 归档路径超长`)
        pendingLongName = readTarString(data, label)
      } else if (typeFlag === 'K') {
        fail(`${label} 不支持链接条目`)
      } else {
        fail(`${label} 不支持全局归档元数据`)
      }
      offset = dataStart + paddedSize
      continue
    }

    const entryPath = pendingPax.path ?? pendingLongName ?? headerName
    const entrySize = pendingPax.size ?? headerSize
    pendingPax = { path: null, size: null }
    pendingLongName = null

    if (entrySize !== headerSize) {
      const entryPadded = Math.ceil(entrySize / 512) * 512
      if (
        dataStart + entrySize > archive.length ||
        dataStart + entryPadded > archive.length
      ) {
        fail(`${label} 归档被截断`)
      }
      offset = dataStart + entryPadded
    } else {
      offset = dataStart + paddedSize
    }
    const entryData = archive.subarray(dataStart, dataStart + entrySize)

    if (typeFlag === '5') {
      const dirLabel = `${label} 条目 #${entryCount}`
      const dirPath = validateArchivePath(entryPath, true, dirLabel)
      classifyOrThrow(dirPath, `${dirLabel} 路径`, ctx.terms)
      if (entrySize !== 0) fail(`${label} 目录条目大小无效`)
      continue
    }
    if (typeFlag === '1' || typeFlag === '2') {
      fail(`${label} 不支持链接条目`)
    }
    if (typeFlag !== '0' && typeFlag !== '\0') {
      fail(`${label} 不支持的归档条目类型`)
    }
    const entryLabel = `${label} 条目 #${entryCount}`
    const safeEntryPath = validateArchivePath(entryPath, false, entryLabel)
    classifyOrThrow(safeEntryPath, `${entryLabel} 路径`, ctx.terms)
    if (entrySize > ctx.limits.maxEntryBytes) {
      fail(`${entryLabel} 超过扫描上限`)
    }
    totalBytes += entrySize
    if (totalBytes > ctx.limits.maxUnpackedBytes) {
      fail(`${label} 解包总量超过扫描上限`)
    }
    if (
      safeEntryPath.endsWith('.tgz') ||
      safeEntryPath.endsWith('.tar.gz') ||
      safeEntryPath.endsWith('.tar')
    ) {
      fail(`${entryLabel} 不支持嵌套归档`)
    }
    const nestedKind = kindFromPath(safeEntryPath, entryLabel)
    const innerLabel = `${entryLabel} (${safeDisplay(safeEntryPath)})`
    scanArtifactBuffer(
      entryData,
      innerLabel,
      nestedKind,
      ctx,
      safeEntryPath,
      true,
    )
  }
  if (!sawEnd) fail(`${label} 归档缺少结束标记`)
}

function scanArtifactBuffer(
  buffer,
  label,
  kind,
  ctx,
  filePath,
  nested = false,
) {
  if (buffer.length > ctx.limits.maxFileBytes) {
    fail(`${label} 超过扫描上限`)
  }
  if (kind === 'tgz' || kind === 'tar') {
    if (nested) fail(`${label} 不支持嵌套归档`)
    return scanTar(buffer, label, ctx, kind === 'tgz')
  }
  if (kind === 'sourcemap') {
    scanJson(buffer, label, ctx, { sourceMap: true })
    return {}
  }
  if (kind === 'json') {
    if (/\.(?:jsonl|ndjson)$/i.test(filePath)) {
      scanJsonLines(buffer, label, ctx)
    } else {
      scanJson(buffer, label, ctx)
    }
    return {}
  }
  if (kind === 'png') {
    scanPng(buffer, label, ctx)
    return {}
  }
  if (kind === 'jpeg') {
    scanJpeg(buffer, label, ctx)
    return {}
  }
  if (kind === 'log') {
    return scanLog(buffer, label, ctx, !nested)
  }
  if (kind === 'binary') {
    scanBinaryStrings(buffer, label, ctx)
    return {}
  }
  scanTextArtifact(buffer, label, ctx, filePath)
  return {}
}

function runGitleaks(gitleaks, pending, label) {
  const result = spawnSync(
    gitleaks,
    [
      'stdin',
      '--redact',
      '--no-banner',
      '--ignore-gitleaks-allow',
      '--exit-code',
      '42',
    ],
    { input: pending.join('\n'), maxBuffer: 64 * 1024 * 1024 },
  )
  if (result.error) fail('Gitleaks 未正常完成，已中止')
  if (result.status === 42) hit('Gitleaks 疑似凭据', `${label} 内容`)
  if (result.status !== 0) fail('Gitleaks 未正常完成，已中止')
}

function writeDigestRecord(recordPath, files) {
  const payload = {
    version: 1,
    files: files.map(file => ({ path: file.rel, sha256: file.sha256 })),
  }
  try {
    writeFileSync(recordPath, `${JSON.stringify(payload, null, 2)}\n`)
  } catch {
    fail('无法写入摘要记录，已中止')
  }
}

export function scanArtifacts(targets, options = {}) {
  const cwd = resolve(options.cwd ?? process.cwd())
  const limits = resolveLimits(options.limits ?? {})
  const terms = (options.terms ?? []).map(normalize).filter(Boolean)
  if (options.expected != null && !(options.expected instanceof Map)) {
    fail('摘要清单格式无效')
  }
  const expected = options.expected ?? null
  const files = discoverTargets(targets, cwd, terms)

  for (const file of files) {
    if (file.size > limits.maxFileBytes) {
      fail(`${file.label} 超过扫描上限`)
    }
    if (expected && !expected.has(file.rel)) {
      fail(`摘要清单缺少目标：${file.label}`)
    }
    let kind
    try {
      kind = kindFromPath(file.rel, file.label)
    } catch {
      fail(`${file.label} 的格式不受支持`)
    }
    file.kind = kind
  }
  if (expected && expected.size !== files.length) {
    fail('摘要清单与扫描目标不一致')
  }

  // Hash every artifact before any content is inspected or scanned.
  for (const file of files) {
    let buffer
    try {
      buffer = readFileSync(file.abs)
    } catch {
      fail(`${file.label} 无法读取`)
    }
    if (buffer.length > limits.maxFileBytes) {
      fail(`${file.label} 超过扫描上限`)
    }
    file.sha256 = sha256(buffer)
    if (expected && expected.get(file.rel) !== file.sha256) {
      fail(`摘要校验失败：${file.label}`)
    }
  }
  if (options.record) {
    writeDigestRecord(resolve(cwd, options.record), files)
  }

  const report = { fileCount: files.length, files: [] }
  for (const file of files) {
    let buffer
    try {
      buffer = readFileSync(file.abs)
    } catch {
      fail(`${file.label} 无法读取`)
    }
    if (sha256(buffer) !== file.sha256) {
      fail(`${file.label} 在扫描前发生变化，已中止`)
    }
    const ctx = {
      terms,
      gitleaks: options.gitleaks,
      limits,
      pending: [],
      binaryExtractedBytes: 0,
      binaryStrings: 0,
    }
    const info = scanArtifactBuffer(
      buffer,
      file.label,
      file.kind,
      ctx,
      file.rel,
    )
    if (ctx.gitleaks && ctx.pending.length) {
      runGitleaks(ctx.gitleaks, ctx.pending, file.label)
    }
    report.files.push({
      path: file.rel,
      sha256: file.sha256,
      kind: file.kind,
      bytes: buffer.length,
      ...(info?.tailOnly
        ? {
            tailOnly: true,
            scannedBytes: info.scannedBytes,
            omittedBytes: info.omittedBytes,
          }
        : {}),
    })
  }
  return report
}
