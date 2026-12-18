import assert from 'node:assert/strict'
import { execFileSync, spawnSync } from 'node:child_process'
import { existsSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import test from 'node:test'
import { fileURLToPath } from 'node:url'

const script = fileURLToPath(new URL('./check.mjs', import.meta.url))
const empty = '0'.repeat(40)
const privateWord = 'fictional' + 'tenant'
const mailbox = 'fixture@' + 'mailbox.invalid.example.org'

function repo(t) {
  const cwd = mkdtempSync(join(tmpdir(), 'privacy-test-'))
  t.after(() => rmSync(cwd, { recursive: true, force: true }))
  const env = { PATH: process.env.PATH, HOME: cwd, GIT_CONFIG_NOSYSTEM: '1' }
  const options = { cwd, env, encoding: 'utf8' }
  const git = (...args) => execFileSync('git', args, options).trim()
  const write = (name, data) => writeFileSync(join(cwd, name), data)
  const add = (data, name = 'guide.md') => {
    write(name, data)
    git('add', '--', name)
  }
  const commit = message => {
    git('commit', '-qm', message)
    return git('rev-parse', 'HEAD')
  }
  function check(args, expected, input = '') {
    const result = spawnSync(
      process.execPath,
      [script, ...args],
      Object.assign({ input }, options),
    )
    assert.equal(result.status, expected ? 1 : 0, result.stderr)
    if (expected) assert.match(result.stderr, expected)
    assert.equal(result.stdout, '')
    assert.ok(!result.stderr.toLowerCase().includes(privateWord))
    assert.ok(!result.stderr.includes(mailbox))
  }
  git('init', '-q', '-b', 'main')
  git('config', 'user.name', 'fixture')
  git('config', 'user.email', '123+fixture@users.noreply.github.com')
  write('.git/terms', privateWord)
  git('config', 'privacy.termsFile', join(cwd, '.git', 'terms'))
  return { cwd, env, git, write, add, commit, check }
}

test('只检查暂存内容，忽略工作区副本，放行公开示例和清理操作', t => {
  const { git, write, add, commit, check } = repo(t)
  add('++ Fictional-TeNant')
  write('guide.md', 'safe')
  check(['staged'], /标识/)
  const first = commit('initial')
  check(['range', first, empty], /标识/)
  add(
    'contact@example.org\nSigned-off-by: dependabot[bot] <support@github.com>',
  )
  write('guide.md', privateWord)
  check(['staged'])
  git('mv', 'guide.md', `${privateWord}.md`)
  check(['staged'], /文件名/)
})

test('个人信息、凭据、内网与高风险文件均阻断，错误信息隐去匹配值', t => {
  const { git, write, add, commit, check } = repo(t)
  const cases = [
    [mailbox, /邮箱/],
    ['private' + '@github.com', /邮箱/],
    ['1' + '38 0000 0000', /手机号/],
    ['110101' + '19900101' + '000X', /身份证/],
    [['', 'Users', 'fixture', 'code'].join('/'), /主目录/],
    ['10.' + '4.5.6', /内网/],
    [`ghp_${'a'.repeat(36)}`, /令牌/],
    ['-----BEGIN ' + 'OPENSSH PRIVATE KEY-----', /私钥/],
    [`password = "${'a'.repeat(14)}"`, /密钥/],
    [`Bearer ${'v'.repeat(24)}`, /凭据/],
  ]
  for (const [value, reason] of cases) {
    add(value)
    check(['staged'], reason)
  }
  add('safe')
  add('safe', '.env.example')
  check(['staged'])
  add('safe', '.env.production')
  check(['staged'], /高风险/)
  git('rm', '-qf', '.env.production')
  git('config', 'user.email', mailbox)
  check(['staged'], /署名/)
  check(['range', commit('author'), empty], /邮箱/)
  write('.git/message', privateWord)
  check(['message', '.git/message'], /说明/)
})

test('新分支、多个引用、注解标签与中间提交不能绕过推送检查', t => {
  const { git, add, commit, check } = repo(t)
  add('a')
  const base = commit('base')
  git('update-ref', 'refs/remotes/origin/main', base)
  check(['range', base, empty])
  add(privateWord)
  commit('middle')
  add('a')
  const head = commit('clean')
  const push = (tip, old, name = 'refs/heads/demo') =>
    `HEAD ${tip} ${name} ${old}\n`
  check(['push', 'origin'], null, push(empty, head))
  check(['push', 'origin'], /标识/, push(base, empty) + push(head, empty))
  check(['push', 'origin'], /标识/, push(head, base))
  check(
    ['push', 'origin'],
    /引用名/,
    push(base, empty, `refs/heads/${privateWord}`),
  )
  check(['range', head, base], /标识/)
  git('tag', '-a', 'fixture', '-m', privateWord, base)
  check(
    ['push', 'origin'],
    /标签/,
    push(git('rev-parse', 'refs/tags/fixture'), empty, 'refs/tags/fixture'),
  )
  check(['range', 'bad', base], /无效/)
  check(['push', 'origin'], /引用/, 'incomplete')
  git('config', 'privacy.gitleaks', join('.git', 'missing-scanner'))
  check(['staged'], /Gitleaks/)
  git('config', '--unset', 'privacy.gitleaks')
  git('config', 'privacy.termsFile', '.git/missing')
  check(['staged'], /失败/)
})

test('安装后的钩子同时复制规则模块，不依赖仓库 scripts 目录', t => {
  const { cwd, env, add } = repo(t)
  const options = { cwd, env, encoding: 'utf8' }
  const install = spawnSync(process.execPath, [script, 'install'], options)
  assert.equal(install.status, 0, install.stderr)
  assert.ok(existsSync(join(cwd, '.git', 'zeus-privacy.mjs')))
  assert.ok(existsSync(join(cwd, '.git', 'rules.mjs')))
  assert.equal(existsSync(join(cwd, 'scripts')), false)
  const hook = join(cwd, '.git', 'zeus-privacy.mjs')
  add('safe staged content', 'safe.md')
  const clean = spawnSync(process.execPath, [hook, 'staged'], options)
  assert.equal(clean.status, 0, clean.stderr)
  assert.equal(clean.stdout, '')
  add(privateWord, 'leak.md')
  const leak = spawnSync(process.execPath, [hook, 'staged'], options)
  assert.equal(leak.status, 1, leak.stderr)
  assert.match(leak.stderr, /标识/)
  assert.ok(!leak.stderr.includes('ERR_MODULE_NOT_FOUND'))
  assert.ok(!leak.stderr.includes(privateWord))
})
