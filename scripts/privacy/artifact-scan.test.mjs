import assert from 'node:assert/strict'
import { spawnSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import {
  mkdirSync,
  mkdtempSync,
  readFileSync,
  rmSync,
  symlinkSync,
  writeFileSync,
} from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'
import { deflateSync, gzipSync } from 'node:zlib'
import {
  PrivacyFindingError,
  crc32,
  parseExpectedManifest,
  scanArtifacts,
} from './artifact-scan.mjs'

const cli = fileURLToPath(new URL('./check-artifacts.mjs', import.meta.url))
const privateWord = 'fictional' + 'tenant'
const fakeMailbox = 'fixture@' + 'mailbox.invalid.example.org'
const fakePhone = ['138', '0000', '0000'].join(' ')
const fakeToken = 'ghp_' + 'a'.repeat(36)

function workspace(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'privacy-artifacts-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const init = spawnSync('git', ['init', '-q'], { cwd, encoding: 'utf8' })
  assert.equal(init.status, 0, init.stderr)
  return cwd
}

function write(cwd, name, data) {
  const path = join(cwd, name)
  const slash = name.lastIndexOf('/')
  if (slash > 0) mkdirSync(join(cwd, name.slice(0, slash)), { recursive: true })
  writeFileSync(path, data)
  return path
}

function runCli(cwd, args) {
  return spawnSync(process.execPath, [cli, ...args], {
    cwd,
    encoding: 'utf8',
    env: {
      PATH: process.env.PATH,
      HOME: cwd,
      GIT_CONFIG_NOSYSTEM: '1',
      GIT_CEILING_DIRECTORIES: tmpdir(),
    },
  })
}

function assertNoEcho(result, sample) {
  assert.ok(!result.stdout.includes(sample))
  assert.ok(!result.stderr.includes(sample))
}

function sha256(data) {
  return createHash('sha256').update(data).digest('hex')
}

function tarHeader(name, size, type = '0') {
  const header = Buffer.alloc(512)
  header.write(name, 0, 'utf8')
  header.write('0000644\0', 100, 'latin1')
  header.write('0000000\0', 108, 'latin1')
  header.write('0000000\0', 116, 'latin1')
  header.write(`${size.toString(8).padStart(11, '0')}\0`, 124, 'latin1')
  header.write('00000000000\0', 136, 'latin1')
  header.fill(0x20, 148, 156)
  header.write(type, 156, 'latin1')
  header.write('ustar\0', 257, 'latin1')
  header.write('00', 263, 'latin1')
  let sum = 0
  for (const byte of header) sum += byte
  header.write(`${sum.toString(8).padStart(6, '0')}\0 `, 148, 'latin1')
  return header
}

function makeTar(entries) {
  const parts = []
  for (const entry of entries) {
    const data = Buffer.isBuffer(entry.data)
      ? entry.data
      : Buffer.from(entry.data ?? '')
    parts.push(tarHeader(entry.path, data.length, entry.type ?? '0'))
    if (data.length) {
      parts.push(data)
      const padding = (512 - (data.length % 512)) % 512
      if (padding) parts.push(Buffer.alloc(padding))
    }
  }
  parts.push(Buffer.alloc(1024))
  return Buffer.concat(parts)
}

function pngChunk(type, data) {
  const typeBuffer = Buffer.from(type, 'latin1')
  const length = Buffer.alloc(4)
  length.writeUInt32BE(data.length)
  const checksum = Buffer.alloc(4)
  checksum.writeUInt32BE(crc32(Buffer.concat([typeBuffer, data])))
  return Buffer.concat([length, typeBuffer, data, checksum])
}

function makePng(extraChunks = []) {
  const ihdr = Buffer.alloc(13)
  ihdr.writeUInt32BE(1, 0)
  ihdr.writeUInt32BE(1, 4)
  ihdr[8] = 8
  ihdr[9] = 2
  const idat = deflateSync(Buffer.from([0, 0, 0, 0]))
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    ...extraChunks,
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ])
}

function pngText(keyword, text) {
  return pngChunk(
    'tEXt',
    Buffer.concat([
      Buffer.from(keyword, 'latin1'),
      Buffer.from([0]),
      Buffer.from(text, 'latin1'),
    ]),
  )
}

function pngZtxt(keyword, text) {
  return pngChunk(
    'zTXt',
    Buffer.concat([
      Buffer.from(keyword, 'latin1'),
      Buffer.from([0, 0]),
      deflateSync(Buffer.from(text, 'latin1')),
    ]),
  )
}

function pngItxt(keyword, text) {
  return pngChunk(
    'iTXt',
    Buffer.concat([
      Buffer.from(keyword, 'latin1'),
      Buffer.from([0, 0, 0]),
      Buffer.from('\0\0', 'latin1'),
      Buffer.from(text, 'utf8'),
    ]),
  )
}

function jpegSegment(marker, payload) {
  const length = Buffer.alloc(2)
  length.writeUInt16BE(payload.length + 2)
  return Buffer.concat([Buffer.from([0xff, marker]), length, payload])
}

function cleanNativeBinary() {
  return Buffer.concat([
    Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00]),
    Buffer.from('clean native addon payload\0safe text'),
  ])
}

function cleanWasmBinary() {
  return Buffer.concat([
    Buffer.from([0x00, 0x61, 0x73, 0x6d, 0x01, 0x00, 0x00, 0x00]),
    Buffer.from('clean wasm section text'),
  ])
}

function makeJpeg(metadata = []) {
  const sof = jpegSegment(0xc0, Buffer.from([8, 0, 1, 0, 1, 1, 1, 0x11, 0]))
  const sos = jpegSegment(0xda, Buffer.from([1, 1, 0, 0, 63, 0]))
  return Buffer.concat([
    Buffer.from([0xff, 0xd8]),
    ...metadata,
    sof,
    sos,
    Buffer.from([0xff, 0xd9]),
  ])
}

test('干净制品覆盖文本、JSON、source map、日志、PNG、JPEG 与 tarball', t => {
  const cwd = workspace(t)
  const tar = gzipSync(
    makeTar([
      { path: 'package/', type: '5' },
      { path: 'package/package.json', data: '{"name":"fixture"}' },
      { path: 'package/LICENSE', data: 'public fixture license' },
      { path: 'package/index.js', data: 'export const value = 1\n' },
    ]),
  )
  write(cwd, 'site/index.html', '<p>contact@example.org</p>')
  write(cwd, 'site/app.js', 'console.log("clean")\n')
  write(cwd, 'site/style.css', 'body { color: black; }\n')
  write(cwd, 'reports/report.json', '{"note":"clean"}')
  write(
    cwd,
    'site/bundle.js.map',
    JSON.stringify({
      version: 3,
      sources: ['app.js'],
      sourcesContent: ['console.log("clean")'],
      mappings: 'AAAA',
    }),
  )
  write(cwd, 'logs/app.log', 'safe log line\n'.repeat(20_000))
  write(cwd, 'images/clean.png', makePng([pngText('Comment', 'clean')]))
  write(
    cwd,
    'images/clean.jpg',
    makeJpeg([jpegSegment(0xe1, Buffer.from('clean metadata', 'latin1'))]),
  )
  write(cwd, 'artifacts/fixture.tgz', tar)
  write(cwd, 'notes.txt', 'public fixture')
  const result = runCli(cwd, [
    'site',
    'reports/report.json',
    'logs/app.log',
    'images/clean.png',
    'images/clean.jpg',
    'artifacts/fixture.tgz',
    'notes.txt',
  ])
  assert.equal(result.status, 0, result.stderr)
  assert.equal(result.stderr, '')
  assert.match(result.stdout, /制品扫描通过/)
  assert.match(result.stdout, /日志仅扫描尾部/)
  assert.ok(!result.stdout.includes('safe log line'))
})

test('虚构敏感值命中阻断且日志不回显样本', t => {
  const cwd = workspace(t)
  const git = args => spawnSync('git', args, { cwd, encoding: 'utf8' })
  assert.equal(git(['init', '-q']).status, 0)
  write(cwd, '.git/terms', privateWord)
  assert.equal(
    git(['config', '--local', 'privacy.termsFile', '.git/terms']).status,
    0,
  )

  const cases = [
    ['private.txt', `x ${privateWord} y`, /标识/],
    ['phone.txt', `call ${fakePhone}`, /手机号/],
    ['token.js', `const token = '${fakeToken}'\n`, /令牌/],
    [
      'report.json',
      '{"contact":"fixture\\u0040mailbox.invalid.example.org"}',
      /邮箱/,
    ],
    [
      'site/index.html',
      '<p>fixture&#64;mailbox.invalid.example.org</p>',
      /邮箱/,
    ],
    [
      'site/bundle.js.map',
      JSON.stringify({
        version: 3,
        sources: ['app.js'],
        sourcesContent: [`const phone = '${fakePhone}'`],
        mappings: 'AAAA',
      }),
      /手机号/,
    ],
    [
      'site/inline.js',
      `const x = 1\n//# sourceMappingURL=data:application/json;base64,${Buffer.from(
        JSON.stringify({ version: 3, sourcesContent: [fakeMailbox] }),
      ).toString('base64')}\n`,
      /邮箱/,
    ],
    ['images/text.png', makePng([pngText('Comment', fakeMailbox)]), /邮箱/],
    ['images/ztxt.png', makePng([pngZtxt('Comment', fakePhone)]), /手机号/],
    ['images/itxt.png', makePng([pngItxt('Comment', fakeMailbox)]), /邮箱/],
    [
      'images/app1.jpg',
      makeJpeg([
        jpegSegment(0xe1, Buffer.from(`Exif\0\0${fakePhone}`, 'latin1')),
      ]),
      /手机号/,
    ],
    [
      'artifacts/leak.tgz',
      gzipSync(
        makeTar([
          {
            path: 'package/index.js.map',
            data: JSON.stringify({
              version: 3,
              sourcesContent: [fakePhone],
            }),
          },
        ]),
      ),
      /手机号/,
    ],
  ]
  const samples = [privateWord, fakePhone, fakeToken, fakeMailbox]
  for (const [name, data, expected] of cases) {
    write(cwd, name, data)
    const result = runCli(cwd, [name])
    assert.equal(result.status, 1, `${name}: ${result.stderr}`)
    assert.match(result.stderr, expected, name)
    assert.match(result.stderr, /制品隐私命中/, name)
    for (const sample of samples) assertNoEcho(result, sample)
  }

  write(
    cwd,
    'logs/tail.log',
    `${'safe padding line\n'.repeat(20_000)}end ${fakePhone}\n`,
  )
  const logResult = runCli(cwd, ['logs/tail.log'])
  assert.equal(logResult.status, 1, logResult.stderr)
  assert.match(logResult.stderr, /日志尾部/)
  assert.match(logResult.stderr, /手机号/)
  assertNoEcho(logResult, fakePhone)

  write(
    cwd,
    'artifacts/private.tgz',
    gzipSync(makeTar([{ path: 'package/a.txt', data: privateWord }])),
  )
  const tarResult = runCli(cwd, ['artifacts/private.tgz'])
  assert.equal(tarResult.status, 1, tarResult.stderr)
  assert.match(tarResult.stderr, /条目/)
  assert.match(tarResult.stderr, /标识/)
  assertNoEcho(tarResult, privateWord)
})

test('摘要校验、路径逃逸、符号链接、格式不支持与超限均 fail-closed', t => {
  const cwd = workspace(t)
  write(cwd, 'clean.txt', 'clean content')
  const recorded = runCli(cwd, ['--record', 'record.json', 'clean.txt'])
  assert.equal(recorded.status, 0, recorded.stderr)
  const record = JSON.parse(readFileSync(join(cwd, 'record.json'), 'utf8'))
  assert.equal(record.version, 1)
  assert.equal(record.files.length, 1)
  assert.equal(record.files[0].path, 'clean.txt')
  assert.equal(record.files[0].sha256, sha256('clean content'))

  const verified = runCli(cwd, ['--expect', 'record.json', 'clean.txt'])
  assert.equal(verified.status, 0, verified.stderr)

  write(cwd, 'clean.txt', 'changed content')
  const mismatch = runCli(cwd, ['--expect', 'record.json', 'clean.txt'])
  assert.equal(mismatch.status, 1)
  assert.match(mismatch.stderr, /摘要校验失败/)
  assertNoEcho(mismatch, 'changed content')

  write(cwd, 'other.txt', 'another clean file')
  const missing = runCli(cwd, ['--expect', 'record.json', 'other.txt'])
  assert.equal(missing.status, 1)
  assert.match(missing.stderr, /摘要清单/)

  write(
    cwd,
    'bad-manifest.json',
    JSON.stringify({ version: 1, files: { '../outside.txt': '0'.repeat(64) } }),
  )
  assert.throws(
    () =>
      parseExpectedManifest(
        '{"version":1,"files":{"../x.txt":"' + '0'.repeat(64) + '"}}',
      ),
    /逃逸/,
  )
  const escapeManifest = runCli(cwd, [
    '--expect',
    'bad-manifest.json',
    'clean.txt',
  ])
  assert.equal(escapeManifest.status, 1)
  assert.match(escapeManifest.stderr, /逃逸|摘要清单/)

  write(cwd, 'outside.txt', 'outside')
  const escapeTarget = runCli(cwd, ['../outside.txt'])
  assert.equal(escapeTarget.status, 1)
  assert.match(escapeTarget.stderr, /路径逃逸|无效路径|不存在/)

  write(cwd, 'dir/real.txt', 'clean')
  symlinkSync(join(cwd, 'outside.txt'), join(cwd, 'dir/link.txt'))
  const linked = runCli(cwd, ['dir'])
  assert.equal(linked.status, 1)
  assert.match(linked.stderr, /符号链接/)

  write(cwd, 'unknown.bin', Buffer.from([1, 2, 3]))
  const unknown = runCli(cwd, ['unknown.bin'])
  assert.equal(unknown.status, 1)
  assert.match(unknown.stderr, /格式不受支持/)

  const missingTarget = runCli(cwd, ['not-there.txt'])
  assert.equal(missingTarget.status, 1)
  assert.match(missingTarget.stderr, /不存在|无法读取/)

  write(cwd, 'bad.json', '{')
  const badJson = runCli(cwd, ['bad.json'])
  assert.equal(badJson.status, 1)
  assert.match(badJson.stderr, /JSON 格式无效/)

  write(cwd, 'bad.png', Buffer.from([1, 2, 3]))
  const badPng = runCli(cwd, ['bad.png'])
  assert.equal(badPng.status, 1)
  assert.match(badPng.stderr, /PNG/)

  write(cwd, 'bad.jpg', Buffer.from([0xff, 0xd8, 0xff]))
  const badJpeg = runCli(cwd, ['bad.jpg'])
  assert.equal(badJpeg.status, 1)
  assert.match(badJpeg.stderr, /JPEG/)

  const traversalTar = gzipSync(
    makeTar([{ path: 'package/../../escape.txt', data: 'clean' }]),
  )
  write(cwd, 'escape.tgz', traversalTar)
  const traversal = runCli(cwd, ['escape.tgz'])
  assert.equal(traversal.status, 1)
  assert.match(traversal.stderr, /路径/)

  const nestedTar = gzipSync(
    makeTar([{ path: 'package/inner.zip', data: 'PK' }]),
  )
  write(cwd, 'nested.tgz', nestedTar)
  const nested = runCli(cwd, ['nested.tgz'])
  assert.equal(nested.status, 1)
  assert.match(nested.stderr, /格式不受支持/)

  write(cwd, 'broken.tgz', Buffer.from('not gzip'))
  const broken = runCli(cwd, ['broken.tgz'])
  assert.equal(broken.status, 1)
  assert.match(broken.stderr, /压缩包/)

  write(cwd, 'too-big.txt', 'x'.repeat(32))
  assert.throws(
    () => scanArtifacts(['too-big.txt'], { cwd, limits: { maxTextBytes: 8 } }),
    /超过文本扫描上限/,
  )
  write(cwd, 'entry-big.txt', 'x'.repeat(64))
  const bigEntryTar = gzipSync(
    makeTar([{ path: 'package/big.txt', data: 'x'.repeat(64) }]),
  )
  write(cwd, 'entry-big.tgz', bigEntryTar)
  assert.throws(
    () =>
      scanArtifacts(['entry-big.tgz'], {
        cwd,
        limits: { maxEntryBytes: 32 },
      }),
    /超过扫描上限/,
  )
  assert.throws(
    () =>
      scanArtifacts(['nested.tgz'], {
        cwd,
        limits: { maxEntries: 1 },
      }),
    /条目数超过上限|格式不受支持/,
  )
})

test('库 API 命中抛出不含原文的类别与位置', t => {
  const cwd = workspace(t)
  write(cwd, 'secret.txt', `prefix ${privateWord} suffix`)
  assert.throws(
    () => scanArtifacts(['secret.txt'], { cwd, terms: [privateWord] }),
    error => {
      assert.ok(error instanceof PrivacyFindingError)
      assert.equal(error.category, '本机禁止公开的标识')
      assert.match(error.location, /secret\.txt|目标/)
      assert.ok(!error.message.includes(privateWord))
      assert.ok(!String(error.location).includes(privateWord))
      return true
    },
  )
  write(cwd, 'clean.txt', 'clean')
  const report = scanArtifacts(['clean.txt'], { cwd, terms: [privateWord] })
  assert.equal(report.fileCount, 1)
  assert.equal(report.files[0].path, 'clean.txt')
  assert.equal(report.files[0].sha256, sha256('clean'))
})

test('二进制 .node/.wasm 扫描 UTF-8/UTF-16LE 字符串且日志不回显', t => {
  const cwd = workspace(t)
  write(
    cwd,
    'native.node',
    Buffer.concat([
      Buffer.from([0x7f, 0x45, 0x4c, 0x46, 0x02, 0x01, 0x01, 0x00, 0, 1, 2]),
      Buffer.from(`addon marker ${fakePhone}\n`, 'utf8'),
      Buffer.from([0x00, 0xff]),
    ]),
  )
  let result = runCli(cwd, ['native.node'])
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /手机号/)
  assert.match(result.stderr, /偏移/)
  assertNoEcho(result, fakePhone)

  write(cwd, 'disguised.wasm', Buffer.from(`not wasm ${fakeMailbox}`, 'latin1'))
  result = runCli(cwd, ['disguised.wasm'])
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /邮箱/)
  assertNoEcho(result, fakeMailbox)

  write(
    cwd,
    'utf16.node',
    Buffer.concat([
      Buffer.from([0x7f, 0x01, 0x02]),
      Buffer.from(fakePhone, 'utf16le'),
      Buffer.from([0xff, 0xff]),
    ]),
  )
  result = runCli(cwd, ['utf16.node'])
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /手机号/)
  assert.match(result.stderr, /UTF-16LE/)
  assert.match(result.stderr, /偏移/)
  assertNoEcho(result, fakePhone)

  write(cwd, 'clean.node', cleanNativeBinary())
  write(cwd, 'clean.wasm', cleanWasmBinary())
  result = runCli(cwd, ['clean.node', 'clean.wasm'])
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /2 个文件/)

  assert.throws(
    () =>
      scanArtifacts(['clean.node'], {
        cwd,
        limits: { maxBinaryExtractedBytes: 8 },
      }),
    /二进制可打印字符串/,
  )

  write(
    cwd,
    'private-utf16.node',
    Buffer.concat([
      Buffer.from([0xff, 0x00]),
      Buffer.from(privateWord, 'utf16le'),
    ]),
  )
  assert.throws(
    () =>
      scanArtifacts(['private-utf16.node'], {
        cwd,
        terms: [privateWord],
      }),
    error => {
      assert.ok(error instanceof PrivacyFindingError)
      assert.equal(error.category, '本机禁止公开的标识')
      assert.match(error.location, /UTF-16LE/)
      assert.ok(!error.message.includes(privateWord))
      assert.ok(!String(error.location).includes(privateWord))
      return true
    },
  )

  write(cwd, 'payload.bin', Buffer.from('clean text in unknown binary'))
  result = runCli(cwd, ['payload.bin'])
  assert.equal(result.status, 1)
  assert.match(result.stderr, /格式不受支持/)
})

test('含 .node/.wasm 条目的 tarball 完整扫描二进制与其它文件', t => {
  const cwd = workspace(t)
  write(
    cwd,
    'clean-binary.tgz',
    gzipSync(
      makeTar([
        { path: 'package/package.json', data: '{"name":"fixture"}' },
        { path: 'package/native.node', data: cleanNativeBinary() },
        { path: 'package/compiler.wasm', data: cleanWasmBinary() },
        { path: 'package/index.js', data: 'export const value = 1\n' },
        { path: 'package/report.txt', data: 'clean report\n' },
      ]),
    ),
  )
  let result = runCli(cwd, ['clean-binary.tgz'])
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /制品扫描通过/)

  write(
    cwd,
    'leak-binary.tgz',
    gzipSync(
      makeTar([
        { path: 'package/clean.js', data: 'safe' },
        {
          path: 'package/native.node',
          data: Buffer.concat([
            Buffer.from([0, 1, 2, 3]),
            Buffer.from(`addon ${fakeToken}`),
          ]),
        },
        { path: 'package/later.js', data: 'safe later file' },
      ]),
    ),
  )
  result = runCli(cwd, ['leak-binary.tgz'])
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /条目/)
  assert.match(result.stderr, /令牌/)
  assertNoEcho(result, fakeToken)

  write(
    cwd,
    'leak-other.tgz',
    gzipSync(
      makeTar([
        { path: 'package/native.node', data: cleanNativeBinary() },
        { path: 'package/compiler.wasm', data: cleanWasmBinary() },
        {
          path: 'package/report.json',
          data: JSON.stringify({ contact: fakeMailbox }),
        },
      ]),
    ),
  )
  result = runCli(cwd, ['leak-other.tgz'])
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /邮箱/)
  assert.match(result.stderr, /条目/)
  assertNoEcho(result, fakeMailbox)
})

test('非 Git 目录无显式配置失败，--terms-file 可运行', t => {
  const cwd = mkdtempSync(join(tmpdir(), 'privacy-no-git-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  write(cwd, 'clean.txt', 'clean content')
  let result = runCli(cwd, ['clean.txt'])
  assert.equal(result.status, 1)
  assert.match(result.stderr, /Git 检出|terms/)
  assert.match(result.stderr, /显式/)
  write(cwd, 'terms.txt', privateWord)
  result = runCli(cwd, ['--terms-file', 'terms.txt', 'clean.txt'])
  assert.equal(result.status, 0, result.stderr)
  assert.match(result.stdout, /制品扫描通过/)
  write(cwd, 'leak.txt', `contains ${privateWord}`)
  result = runCli(cwd, ['--terms-file', 'terms.txt', 'leak.txt'])
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /标识/)
  assertNoEcho(result, privateWord)
})

test('tarball 内日志全量扫描，开头敏感值不会被尾部策略绕过', t => {
  const cwd = workspace(t)
  const bigLog = `${fakePhone}\n${'safe padding line\n'.repeat(20_000)}`
  write(
    cwd,
    'log-leading.tgz',
    gzipSync(
      makeTar([
        { path: 'package/audit.log', data: bigLog },
        { path: 'package/index.js', data: 'export const value = 1\n' },
      ]),
    ),
  )
  let result = runCli(cwd, ['log-leading.tgz'])
  assert.equal(result.status, 1, result.stderr)
  assert.match(result.stderr, /手机号/)
  assert.match(result.stderr, /条目/)
  assert.ok(!result.stderr.includes('日志尾部'))
  assertNoEcho(result, fakePhone)

  write(
    cwd,
    'log-big.tgz',
    gzipSync(
      makeTar([{ path: 'package/big.log', data: 'line\n'.repeat(500) }]),
    ),
  )
  assert.throws(
    () =>
      scanArtifacts(['log-big.tgz'], {
        cwd,
        limits: { maxTextBytes: 100 },
      }),
    /超过文本扫描上限/,
  )
})
