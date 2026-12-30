import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { registerHooks } from 'node:module'

// What has to hold for the app to serve the documentation site at /docs, checked without building either (test/docs-served.test.ts needs a build).
type Starlight = { head?: { tag: string; content: string }[] }
type Astro = { site?: string; base?: string; integrations: Starlight[] }

// docs-site's packages are not installed with the app: its two imports are stubbed.
const stubs: Record<string, string> = { 'astro/config': 'export const defineConfig = (c) => c', '@astrojs/starlight': 'export default (o) => o' }
registerHooks({
  resolve: (specifier, context, next) => (specifier in stubs ? { url: `data:text/javascript,${encodeURIComponent(stubs[specifier])}`, shortCircuit: true } : next(specifier, context)),
})

const load = async (env: { DOCS_BASE?: string; DOCS_SITE?: string }, key: string): Promise<Astro> => {
  delete process.env.DOCS_BASE
  delete process.env.DOCS_SITE
  Object.assign(process.env, env)
  return (await import(new URL(`../docs-site/astro.config.mjs?${key}`, import.meta.url).href)).default
}
const plain = await load({}, 'plain')

test('the docs take their base and host from the build variables, and name no host of their own', async () => {
  assert.equal(plain.base, undefined)
  assert.equal(plain.site, undefined)
  const built = await load({ DOCS_BASE: '/docs', DOCS_SITE: 'https://example.com' }, 'built')
  assert.equal(built.base, '/docs')
  assert.equal(built.site, 'https://example.com')
})

test('a docs page opened without the trailing slash gets it, so its relative links stay under /docs', () => {
  const script = plain.integrations[0].head?.find((h) => h.tag === 'script')?.content
  assert.ok(script, 'the inline head script')
  const run = (pathname: string, search = '', hash = '') => {
    const went: string[] = []
    new Function('location', script)({ pathname, search, hash, replace: (to: string) => went.push(to) })
    return went
  }
  assert.deepEqual(run('/docs'), ['/docs/'])
  assert.deepEqual(run('/docs/uso/reservas', '?q=1', '#crear'), ['/docs/uso/reservas/?q=1#crear'])
  // the GitHub Pages copy has another base
  assert.deepEqual(run('/app-cubierto-mvp/roles'), ['/app-cubierto-mvp/roles/'])
  for (const pathname of ['/docs/', '/docs/uso/reservas/', '/docs/404.html']) assert.deepEqual(run(pathname), [], pathname)
})

const dockerfile = readFileSync('Dockerfile', 'utf8')

test('the image builds the docs with the /docs base and hands them to the app build', () => {
  assert.match(dockerfile, /^FROM \S+ AS docs$[\s\S]*^RUN pnpm install --frozen-lockfile\nCOPY docs-site \.\/\nRUN DOCS_BASE=\/docs pnpm build$/m)
  // copied in before the app build: Nitro serves only the files it finds while building
  assert.match(dockerfile, /^COPY \. \.\nCOPY --from=docs \/docs\/dist \.\/docs-site\/dist\nRUN pnpm build$/m)
})

test('the image gets the docs sources, not a local install or build of them', () => {
  const ignored = readFileSync('.dockerignore', 'utf8').split('\n')
  assert.ok(!ignored.includes('docs-site'))
  for (const path of ['docs-site/node_modules', 'docs-site/dist', 'docs-site/.astro']) assert.ok(ignored.includes(path), path)
})

test('installing the app does not install the docs', () => {
  assert.doesNotMatch(readFileSync('pnpm-workspace.yaml', 'utf8'), /^packages:|docs-site/m)
  assert.doesNotMatch(readFileSync('pnpm-lock.yaml', 'utf8'), /docs-site|@astrojs|^ {2}astro@/m)
})

test("the docs' text adds no classes to the app CSS", () => {
  assert.match(readFileSync('src/styles.css', 'utf8'), /^@source not '\.\.\/docs-site';/m)
})

test('no app route takes an address under /docs, where the static files would shadow it', () => {
  const routes = [...readFileSync('src/routeTree.gen.ts', 'utf8').matchAll(/fullPath: '([^']*)'/g)].map((m) => m[1])
  assert.ok(routes.includes('/login'), 'the routes are read')
  assert.deepEqual(routes.filter((p) => /^\/(docs|\$)(\/|$)/i.test(p)), [])
})
