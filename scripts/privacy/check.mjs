import { spawnSync } from 'node:child_process'
import { copyFileSync, existsSync, readFileSync } from 'node:fs'
import { join } from 'node:path'

// Never print the inspected value, the command line, or Git's diagnostic text.
function stop(reason) {
  console.error(`[privacy] ${reason}`)
  process.exit(1)
}

function git(...args) {
  const result = spawnSync('git', ['--no-replace-objects', ...args], {
    encoding: 'utf8',
    maxBuffer: 64 * 1024 * 1024,
  })
  if (result.status !== 0) {
    stop(
      '无法完整读取 Git 数据，请检查历史是否完整、基线是否已获取或变更是否过大。',
    )
  }
  return result.stdout
}

function setting(key) {
  return git(
    'config',
    '--local',
    '--default',
    '',
    '--get',
    `privacy.${key}`,
  ).trim()
}

function normalize(value) {
  return value
    .normalize('NFKC')
    .replace(/[\p{Cf}\s._/\\-]/gu, '')
    .toLowerCase()
}

const rules = [
  [
    '中国大陆手机号',
    /(?<!\d)(?:\+?86[- ]?)?1[3-9]\d[- ]?\d{4}[- ]?\d{4}(?!\d)/,
  ],
  [
    '身份证号',
    /(?<!\d)[1-9]\d{5}(?:19|20)\d{2}(?:0[1-9]|1[0-2])(?:0[1-9]|[12]\d|3[01])\d{3}[\dx](?!\d)/i,
  ],
  [
    '用户主目录',
    /(?:^|file:\/\/|[\s"'=(\x60:])(?:\/(?:Users|home)\/|[a-z]:[\\/]+Users[\\/]+)[\p{L}\d._-]+(?=[\\/\s"'\x60)]|$)/iu,
  ],
  [
    '内网地址',
    /(?<![\w.])(?:192\.168|172\.(?:1[6-9]|2\d|3[01]))(?:\.\d{1,3}){2}(?![\w.])|(?<![\w.])10(?:\.\d{1,3}){3}(?![\w.])|https?:\/\/[\w.-]+\.(?:corp|internal|intranet)\b/i,
  ],
  ['私钥', /-----BEGIN (?:[A-Z0-9 ]+ )?PRIVATE KEY(?: BLOCK)?-----/],
  [
    '访问令牌',
    /(?<![a-z0-9])(?:gh[pousr]_|github_pat_|npm_|xox[baprs]-|sk-)[\w-]{20,}|(?:AKIA|ASIA)[A-Z0-9]{16}/,
  ],
  [
    '凭据',
    /(?:bearer|authorization:\s*basic)\s+[\w+/=.-]{12,}|[a-z][\w+.-]*:\/\/[^/\s:@]+:[^\s/@]+@/i,
  ],
  [
    '明文密钥',
    /\b(?:api[_-]?key|client[_-]?secret|access[_-]?token|password|auth[_-]?token|_authToken)["']?\s*[:=]\s*(?:["'][\w+/=.!@#%-]{8,}["']|[\w+/=!-]{16,}(?:\s|$))/i,
  ],
]

const riskyFile =
  /(?:^|\/)(?:\.env(?:\.(?!example$|sample$|template$).+)?|\.envrc|\.netrc|\.pypirc|id_(?:rsa|dsa|ecdsa|ed25519)|credentials\.json|.*\.(?:pem|key|p12|pfx|jks|har|log|dump|sqlite3?|kdbx))$/i

function hasPrivateEmail(line) {
  if (!line.includes('@')) return false
  const addresses = line.matchAll(
    /[\w.%+-]{1,64}@([a-z\d-]+(?:\.[a-z\d-]+)*\.[a-z]{2,})\b/gi,
  )
  for (const [email, domain] of addresses) {
    if (
      /^(?:users\.noreply\.github\.com|example\.(?:org|com|net))$|\.(?:test|invalid|example)$/i.test(
        domain,
      )
    ) {
      continue
    }
    if (!/^(?:noreply|support)@github\.com$/i.test(email)) return true
  }
  return false
}

const pending = []
let terms = []
let gitleaks

function inspect(text, location) {
  const value = text.normalize('NFKC').replace(/[\p{Cf}\0]/gu, '')
  const folded = normalize(value)
  if (terms.some(term => folded.includes(term))) {
    stop(`${location} 包含本机禁止公开的标识`)
  }
  if (hasPrivateEmail(value)) stop(`${location} 包含非匿名邮箱`)
  for (const [name, pattern] of rules) {
    if (pattern.test(value)) stop(`${location} 包含疑似${name}`)
  }
  if (gitleaks) pending.push(text)
}

// Read the index or commit objects, never unstaged files. An unusual diff
// indicator disambiguates actual additions starting with "++" from headers.
function changes(args, label) {
  const common = [
    ...args,
    '--no-ext-diff',
    '--no-textconv',
    '--no-color',
    '--no-renames',
    '--diff-filter=ACMT',
  ]
  const paths = git(...common, '--name-only', '-z', '--')
    .split('\0')
    .filter(Boolean)
  if (!paths.length) return
  for (const [index, path] of paths.entries()) {
    const location = `${label} 文件名 #${index + 1}`
    inspect(path, location)
    if (riskyFile.test(path)) stop(`${location} 属于高风险文件`)
  }
  let file = 0
  let number = 0
  const patch = git(
    ...common,
    '--text',
    '--unified=0',
    '--output-indicator-new=>',
    '--',
  )
  for (const line of patch.split('\n')) {
    if (line.startsWith('diff --git ')) file++
    const hunk = /^@@ -[\d,]+ \+(\d+)/.exec(line)
    if (hunk) number = Number(hunk[1])
    if (line.startsWith('>')) {
      inspect(line.slice(1), `${label} 文件 #${file} 第 ${number} 行`)
      number++
    } else if (line.startsWith(' ')) {
      number++
    }
  }
}

const oid = /^(?:[0-9a-f]{40}|[0-9a-f]{64})$/
const zero = /^0+$/
const visited = new Set()

// A final-tree diff would miss leaked content deleted in a later commit.
// Check every newly reachable commit, including merge resolutions and roots.
function history(head, base, remote) {
  if (!oid.test(head) || !oid.test(base)) stop('历史范围无效')
  if (zero.test(head)) return
  let tip = head
  while (git('cat-file', '-t', tip).trim() === 'tag') {
    const tag = git('cat-file', 'tag', tip)
    inspect(tag, '标签元数据')
    tip = tag.split('\n')[0].slice(7)
    if (!oid.test(tip)) stop('标签格式无效')
  }
  if (git('cat-file', '-t', tip).trim() !== 'commit') {
    stop('仅支持指向提交的引用')
  }
  const range = [tip]
  if (!zero.test(base)) {
    range.push(`^${base}`)
  } else if (remote && /^[\w.-]+$/.test(remote)) {
    range.push('--not', `--remotes=${remote}`)
  }
  const records = git(
    'log',
    '-z',
    '--no-show-signature',
    '--format=%H%x00%P%x00%an <%ae>%n%cn <%ce>%n%B',
    ...range,
    '--',
  ).split('\0')
  if ((records.length - 1) % 3 !== 0) stop('Git 历史格式异常，已中止')
  for (let i = 0; i < records.length - 1; i += 3) {
    const hash = records[i]
    if (visited.has(hash)) continue
    visited.add(hash)
    const label = `提交 ${hash.slice(0, 10)}`
    inspect(records[i + 2], `${label} 的署名或说明`)
    const parent = records[i + 1].split(' ')[0]
    if (parent) changes(['diff', parent, hash], label)
    else changes(['diff-tree', '--root', '-r', '--no-commit-id', hash], label)
  }
}

function scan(mode, arg, base, ref) {
  if (mode === 'staged') {
    inspect(
      git('var', 'GIT_AUTHOR_IDENT') + git('var', 'GIT_COMMITTER_IDENT'),
      '提交署名',
    )
    changes(['diff', '--cached'], '暂存区')
  } else if (mode === 'message') {
    inspect(readFileSync(arg, 'utf8'), '提交说明')
  } else if (mode === 'push') {
    for (const line of readFileSync(0, 'utf8').split('\n').filter(Boolean)) {
      const [, head, target, before] = line.split(' ')
      if (!oid.test(head) || !oid.test(before) || !target)
        stop('无法读取待推送的引用')
      if (zero.test(head)) continue
      inspect(target, '远端引用名')
      history(head, before, arg)
    }
  } else if (mode === 'range') {
    if (ref) inspect(ref, '远端引用名')
    history(arg, base)
  } else {
    stop('未知检查类型')
  }
}

try {
  const [mode, arg, base, ref] = process.argv.slice(2)
  if (mode === 'install') {
    // One copy per clone keeps the hook active on older linked worktrees.
    if (existsSync('.git')) {
      const common = git('rev-parse', '--git-common-dir').trim()
      copyFileSync(new URL(import.meta.url), join(common, 'zeus-privacy.mjs'))
    }
  } else {
    const file = setting('termsFile')
    if (file) {
      terms = readFileSync(file, 'utf8')
        .split(/\r?\n/)
        .map(normalize)
        .filter(Boolean)
      if (!terms.length) stop('本机敏感词表为空')
    }
    gitleaks = setting('gitleaks')
    scan(mode, arg, base, ref)
    if (gitleaks && pending.length) {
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
        { input: pending.join('\n') },
      )
      if (result.status === 42) stop('Gitleaks 检测到疑似凭据，请在本地脱敏')
      if (result.status !== 0) stop('Gitleaks 未正常完成，已中止')
    }
  }
} catch {
  stop('读取隐私配置或检查内容失败，已中止')
}
