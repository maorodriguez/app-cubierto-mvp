// Fails the build when a page of dist/ links to a page, file or anchor that the site does not have.
import { readdirSync, readFileSync } from 'node:fs'
import { join, sep } from 'node:path'
import { fileURLToPath } from 'node:url'

export function brokenLinks(dist, base = '') {
  base = base.replace(/\/$/, '')
  // An exact-case list: the file system of a Mac would accept links that the published site does not.
  const files = new Set(readdirSync(dist, { recursive: true }).map((f) => f.split(sep).join('/')))
  const broken = []
  for (const page of files) {
    // 404.html is served at any depth, so its relative links mean nothing.
    if (!page.endsWith('.html') || page === '404.html') continue
    const url = new URL(`${base}/${page.replace(/index\.html$/, '')}`, 'http://site.invalid')
    for (const [, ref] of readFileSync(join(dist, page), 'utf8').matchAll(/\s(?:href|src)="([^"]*)"/g)) {
      const to = new URL(ref.replaceAll('&amp;', '&'), url)
      if (to.origin !== url.origin) continue
      const path = decodeURIComponent(to.pathname)
      let file = path.slice(base.length + 1).replace(/\/$/, '')
      if (!files.has(file) || !/\.[^/]+$/.test(file)) file = file ? `${file}/index.html` : 'index.html'
      const anchor = decodeURIComponent(to.hash.slice(1))
      const found = path.startsWith(`${base}/`) && files.has(file) && (!anchor || !file.endsWith('.html') || readFileSync(join(dist, file), 'utf8').includes(`id="${anchor}"`))
      if (!found) broken.push(`${page}: ${ref}`)
    }
  }
  return broken
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const broken = brokenLinks(fileURLToPath(new URL('dist', import.meta.url)), process.env.DOCS_BASE)
  if (broken.length) {
    console.error(`${broken.length} broken internal links:\n${broken.join('\n')}`)
    process.exit(1)
  }
  console.log('Internal links: ok')
}
