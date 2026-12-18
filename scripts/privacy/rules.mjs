export function normalize(value) {
  return value
    .normalize('NFKC')
    .replace(/[\p{Cf}\s._/\\-]/gu, '')
    .toLowerCase()
}

export const rules = [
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

export const riskyFile =
  /(?:^|\/)(?:\.env(?:\.(?!example$|sample$|template$).+)?|\.envrc|\.netrc|\.pypirc|id_(?:rsa|dsa|ecdsa|ed25519)|credentials\.json|.*\.(?:pem|key|p12|pfx|jks|har|log|dump|sqlite3?|kdbx))$/i

export function hasPrivateEmail(line) {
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

export function classify(text, terms = []) {
  const value = text.normalize('NFKC').replace(/[\p{Cf}\0]/gu, '')
  const folded = normalize(value)
  if (terms.some(term => term && folded.includes(term))) {
    return '本机禁止公开的标识'
  }
  if (hasPrivateEmail(value)) return '非匿名邮箱'
  for (const [name, pattern] of rules) {
    if (pattern.test(value)) return `疑似${name}`
  }
  return null
}
