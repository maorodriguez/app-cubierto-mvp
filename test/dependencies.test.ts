import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// The fixed versions of the audit findings, read from the lockfile (what gets installed). `pnpm audit` needs the network; this does not.
const lock = readFileSync('pnpm-lock.yaml', 'utf8')
const locked = (name: string) => [...lock.matchAll(new RegExp(`^  ${name}@(\\d+)\\.(\\d+)\\.(\\d+)`, 'gm'))].map((m) => m.slice(1).map(Number))
const atLeast = (v: number[], min: number[]) => (v[0] - min[0] || v[1] - min[1] || v[2] - min[2]) >= 0

for (const [name, min] of [
  ['vite', [8, 3, 7]],
  ['cross-spawn', [7, 1, 1]],
  ['semver', [6, 3, 2]],
] as const) {
  test(`every locked ${name} is at least ${min.join('.')}`, () => {
    const versions = locked(name)
    // Nothing depends on cross-spawn today; the override (pnpm-workspace.yaml) holds if something brings it back.
    if (name !== 'cross-spawn') assert.ok(versions.length, `${name} found in the lockfile`)
    for (const v of versions) assert.ok(atLeast(v, [...min]), `${name}@${v.join('.')}`)
  })
}

// vite 8.4 folds the React chunk into the main entry chunk, which more than doubles it (243.7 kB to 541.9 kB with 8.4.6): re-measure before moving.
test('vite stays pinned to 8.3', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
  assert.equal(pkg.devDependencies.vite, '~8.3.7')
  for (const [major, minor] of locked('vite')) assert.deepEqual([major, minor], [8, 3])
})

test('the lockfile holds one copy of srvx', () => {
  assert.equal(new Set(locked('srvx').map(String)).size, 1)
})

// corepack runs the version named here, and pnpm records that same version at the top of the lockfile.
test('pnpm is pinned to 12.31.0 or newer, the version the lockfile records', () => {
  const pkg = JSON.parse(readFileSync('package.json', 'utf8'))
  const [, version] = /^pnpm@(\d+\.\d+\.\d+)(?:\+sha512\.[0-9a-f]+)?$/.exec(pkg.packageManager) ?? []
  assert.ok(version, `packageManager names an exact pnpm version: ${pkg.packageManager}`)
  assert.ok(atLeast(version.split('.').map(Number), [12, 31, 0]), version)
  const exact = version.replaceAll('.', '\\.')
  assert.match(lock, new RegExp(`^      pnpm:\\n        specifier: ${exact}\\n        version: ${exact}$`, 'm'))
})

test('the image build enables corepack before it installs, so it gets the pinned pnpm', () => {
  assert.match(readFileSync('Dockerfile', 'utf8'), /^RUN corepack enable$[\s\S]*^COPY package\.json [\s\S]*^RUN pnpm install/m)
})

test('the image build gets the overrides file before the frozen install', () => {
  assert.match(readFileSync('Dockerfile', 'utf8'), /COPY [^\n]*pnpm-workspace\.yaml[^\n]*\nRUN pnpm install --frozen-lockfile/)
})

// Railway rejects a VOLUME line; the volume is attached in the service settings.
test('the Dockerfile declares no volume', () => {
  assert.doesNotMatch(readFileSync('Dockerfile', 'utf8'), /^\s*VOLUME\b/im)
})
