import { test } from 'node:test'
import assert from 'node:assert/strict'
import { resolveAppearance, resolveLocale } from '../src/server/look.ts'

const tenant = { locale: 'es' as const, theme: 'classic' as const, mode: 'system' as const }
const platform = { locale: 'en' as const, theme: 'ocean' as const, mode: 'dark' as const }

test('platform pages use the platform administrator even with a restaurant session open', () => {
  assert.equal(resolveLocale({ tenant, platform, scope: 'platform' }), 'en')
  assert.deepEqual(resolveAppearance({ tenant, platform, scope: 'platform' }), { theme: 'ocean', mode: 'dark' })
})

test('restaurant pages use the restaurant user even with a platform session open', () => {
  assert.equal(resolveLocale({ tenant, platform, scope: 'tenant' }), 'es')
  assert.deepEqual(resolveAppearance({ tenant, platform, scope: 'tenant' }), { theme: 'classic', mode: 'system' })
})

test('a platform page with only a restaurant session does not borrow its look: cookies or defaults', () => {
  assert.deepEqual(resolveAppearance({ tenant, platform: null, scope: 'platform', cookie: 'theme=forest; mode=light' }), { theme: 'forest', mode: 'light' })
  assert.equal(resolveLocale({ tenant, platform: null, scope: 'platform' }), 'en')
  assert.deepEqual(resolveAppearance({ tenant, platform: null, scope: 'platform' }), { theme: 'classic', mode: 'system' })
})

test('without a scope the restaurant comes first, then the platform (previous behavior)', () => {
  assert.equal(resolveLocale({ tenant, platform }), 'es')
  assert.equal(resolveLocale({ tenant: null, platform }), 'en')
  assert.deepEqual(resolveAppearance({ tenant: null, platform }), { theme: 'ocean', mode: 'dark' })
})

test('a signed-in Spanish user sees Spanish; the same user signed out sees English', () => {
  assert.equal(resolveLocale({ tenant, platform: null }), 'es')
  assert.equal(resolveLocale({ tenant: null, platform: null }), 'en')
})

test('no session: English language; cookies and defaults for the look', () => {
  // The language ignores any cookie or browser language, even when passed in.
  const old = { tenant: null, platform: null, cookie: 'locale=es', acceptLanguage: 'es-CO,es;q=0.9' }
  assert.equal(resolveLocale(old), 'en')
  assert.equal(resolveLocale({ tenant: null, platform: null }), 'en')
  assert.deepEqual(resolveAppearance({ tenant: null, platform: null, cookie: 'theme=sunset; mode=dark' }), { theme: 'sunset', mode: 'dark' })
  assert.deepEqual(resolveAppearance({ tenant: null, platform: null, cookie: 'theme=neon' }), { theme: 'classic', mode: 'system' })
})
