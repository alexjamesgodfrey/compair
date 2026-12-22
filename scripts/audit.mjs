// Audit the index. This also works before the first commit.
import { execFileSync } from 'node:child_process'
import { createHash } from 'node:crypto'
import { readFileSync } from 'node:fs'
const git = (...args) => execFileSync('git', args, { maxBuffer: 12 * 1024 * 1024 })
const files = git('ls-files', '-s', '-z').toString().trimEnd().split('\0').filter(Boolean)
const allow = JSON.parse(readFileSync('config/asset-hashes.json', 'utf8'))
const seen = new Set(),
  issues = []
for (const entry of files) {
  const [id, path] = entry.split('\t')
  if (!path || !/^100(644|755) /.test(id) || !/^[-A-Za-z0-9_./]+$/.test(path)) throw Error('Unsafe git entry')
  if (
    /(^|\/)(private|intake|scratch|export|media|archive|contacts|owners|backup|backup[s]|catalog[.]json|[.]build|[.]cache|[.]env[^/]*|[.]alchemy|__pycache__|[.]wrangler|node_modules)(\/|$)/i.test(
      path
    )
  ) {
    issues.push('Private path rejected')
    continue
  }
  const content = git('show', ':' + path)
  if (/\.(?:png|svg|webp|ico)$/.test(path)) {
    const sha = createHash('sha256').update(content).digest('hex')
    if (!Object.hasOwn(allow, path) || allow[path] !== sha)
      issues.push('Review changed artwork and its checksum')
    seen.add(path)
    continue
  }
  if (
    !/\.(?:tsx?|css|mjs|md|html|yml|json|sql|txt)$/.test(path) &&
    !['LICENSE', 'Dockerfile', '.dockerignore', '.gitignore', '.prettierignore', '.gitleaks.toml'].includes(
      path
    )
  )
    issues.push('Unexpected file type')
  const plain = content.toString()
  if (/\b(?:PAIR-|CompairUpload\s+)[a-f0-9]{64}\b|"format"\s*:\s*"compair-photo-1"/i.test(plain))
    issues.push('Pairing material or private photo review')
  if (
    content.includes(0) ||
    content.length > 2_000_000 ||
    /data:image\/[a-z+_-]+;base64,[a-z0-9+/=]{170}/i.test(plain)
  )
    issues.push('Embedded or binary content')
  if (
    /[\\/]Users[\\/][^./\\\s]+[\\/]|\/Library\/Messages\/|\/private\/var\/folders\/|BEGIN (?:RSA |EC |OPENSSH )?PRIVATE KEY|(?:sk|rk)_(?:test|live)_[a-z0-9]{12,}|github_pat[_][a-z0-9_]{30,}|gh[pousr]_[a-z0-9]{25,}/i.test(
      plain
    )
  )
    issues.push('Local or secret material')
  // NANP 555-01xx numbers are reserved for fiction.
  const cleaned = plain.replace(/\+1[ .-]?202[ .-]?555[ .-]?01(?:[0-9]{0,2})/g, '')
  if (/\+[1-9][0-9]{9,14}(?!\d)|[a-z0-9._-]+@(gmail|icloud|me|outlook|yahoo)\.com/i.test(cleaned))
    issues.push('Possible contact data')
}
if (seen.size !== Object.keys(allow).length) issues.push('Missing reviewed artwork')
if (issues.length) throw Error([...new Set(issues)].join('. '))
console.log('Public tree checked', files.length, 'files including', seen.size, 'reviewed assets')
