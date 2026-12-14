import assert from 'node:assert/strict'
import { execFileSync } from 'node:child_process'
import { existsSync, readFileSync } from 'node:fs'
import { posix as path } from 'node:path'

const repo = 'regpick'
const read = file => readFileSync(file, 'utf8')
const json = file => JSON.parse(read(file))
const site = 'https://akariworks.dev/'
const github = 'https://github.com/akariworks-dev/' + repo
const raw = 'https://raw.githubusercontent.com/akariworks-dev/' + repo + '/main/'
const files = new Set(execFileSync('git', ['ls-files', '-z'], { encoding: 'utf8' }).split('\0').filter(Boolean))
const pages = new Map()

// Ignore sample code. The READMEs use inline Markdown links and HTML images.
function prose(file) {
  return read(file).replace(/^(```|~~~).*?^\1\s*$/gms, '').replace(/`[^`\n]*`/g, '')
}

function checkLink(file, href) {
  const message = file + ': ' + href
  let target = href
  if (/^(?:[a-z]+:|\/\/)/i.test(href)) {
    const url = new URL(href)
    assert.equal(url.protocol, 'https:', message)
    assert.notEqual(url.hostname, 'akariworks-dev.github.io', message)
    if (url.origin === 'https://akariworks.dev') {
      const anchor = url.hash.slice(1)
      url.hash = ''
      if (!pages.has(url.href)) pages.set(url.href, new Set())
      if (anchor) pages.get(url.href).add(decodeURIComponent(anchor))
      return
    }
    const prefix = [raw, github + '/blob/main/', github + '/tree/main/'].find(p => href.startsWith(p))
    if (!prefix) return
    target = href.slice(prefix.length)
  }
  const [name, fragment] = target.split('#')
  const base = target === href ? path.dirname(file) : '.'
  const local = name ? path.join(base, decodeURIComponent(name)) : file
  const tracked = files.has(local) || [...files].some(f => f.startsWith(local + '/'))
  assert(tracked && existsSync(local), message)
  if (fragment && local.endsWith('.md')) {
    const headings = [...prose(local).matchAll(/^#{1,6}\s+(.+)$/gm)]
    const slug = s => s.toLowerCase().replace(/<[^>]*>/g, '').trim().replace(/[^\p{L}\p{N} _-]/gu, '').replaceAll(' ', '-')
    assert(headings.some(m => slug(m[1]) === decodeURIComponent(fragment)), message)
  }
}

function readme(file, required) {
  const md = prose(file)
  const links = [...md.matchAll(/\]\(([^\s)]+)\)|<img\b[^>]*\bsrc="([^"]+)"/gi)].map(m => m[1] ?? m[2])
  for (const link of required) assert(links.includes(link), file + ': missing ' + link)
  for (const link of links) checkLink(file, link)
  console.log(file, links.length, 'links')
}

function manifest(dir, name, homepage) {
  const file = path.join(dir, 'package.json')
  const pkg = json(file)
  assert.equal(pkg.name, name, file)
  assert.equal(pkg.license, 'MIT', file)
  assert.equal(pkg.homepage, homepage, file)
  assert.equal(pkg.repository.type, 'git', file)
  assert.equal(pkg.repository.url, 'git+' + github + '.git', file)
  assert.equal(pkg.repository.directory, dir || undefined, file)
  assert.equal(pkg.bugs.url, github + '/issues', file)
  assert(pkg.description?.trim() && !pkg.private, file + ': expected a public package with a description')
  assert(Array.isArray(pkg.keywords) && pkg.keywords.length && pkg.keywords.every(k => k.trim()), file + ': keywords')
  assert.equal(new Set(pkg.keywords).size, pkg.keywords.length, file + ': duplicate keywords')
  return pkg
}

const home = site + 'regpick/'
const pkg = manifest('', 'regpick', home)
assert.equal(pkg.author, 'AKARI Works (https://akariworks.dev/)')
readme('README.md', [
  raw + 'assets/regpick-banner.svg', home, home + 'playground/', home + 'getting-started/',
  home + 'changelog/', site + 'ai/#regpick-update', 'https://www.npmjs.com/package/regpick',
  github + '/blob/main/website/CLI.md', github + '/blob/main/website/DEVELOPMENT.md',
])
readme('website/CLI.md', ['../README.md#quick-start', 'DEVELOPMENT.md'])
readme('website/DEVELOPMENT.md', ['../README.md', 'CLI.md'])

// Only request first-party pages, once per URL. PR checks never use the network.
if (process.argv.includes('--live')) {
  for (const [url, anchors] of pages) {
    const html = execFileSync('curl', [
      '--fail', '--silent', '--show-error', '--retry', '2', '--max-time', '20', '--', url,
    ], { encoding: 'utf8', maxBuffer: 8 * 1024 * 1024 })
    assert(/<h1\b/i.test(html), url + ': expected a documentation page')
    const ids = new Set([...html.matchAll(/\sid=["']([^"']+)["']/g)].map(m => m[1]))
    for (const id of anchors) assert(ids.has(id), url + '#' + id)
    console.log(url, anchors.size, 'anchors')
  }
}
