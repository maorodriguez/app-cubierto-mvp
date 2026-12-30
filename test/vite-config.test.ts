import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { resolve } from 'node:path'

// Response headers and compressed assets exist only in a build. What the config hands to Nitro is checked here: the plugins are stubbed, nothing is built.
type NitroOptions = { compressPublicAssets?: boolean; publicAssets?: { baseURL: string; dir: string; fallthrough?: boolean }[]; routeRules?: Record<string, { headers?: Record<string, string> }> }

const stubs: Record<string, string> = {
  vite: 'export const defineConfig = (c) => c',
  '@tanstack/react-start/plugin/vite': 'export const tanstackStart = () => null',
  'nitro/vite': 'export const nitro = (options) => ({ nitroOptions: options })',
  '@vitejs/plugin-react': 'export default () => null',
  '@tailwindcss/vite': 'export default () => null',
}
registerHooks({
  resolve: (specifier, context, next) => (specifier in stubs ? { url: `data:text/javascript,${encodeURIComponent(stubs[specifier])}`, shortCircuit: true } : next(specifier, context)),
})

const config = (await import(new URL('../vite.config.ts', import.meta.url).href)).default as { plugins: ({ nitroOptions: NitroOptions } | null)[] }
const nitro = config.plugins.find((p) => p?.nitroOptions)!.nitroOptions

test('built static assets are compressed ahead of time', () => {
  assert.equal(nitro.compressPublicAssets, true)
})

test('the built documentation site is published at /docs', () => {
  assert.deepEqual(nitro.publicAssets, [{ baseURL: '/docs', dir: resolve('docs-site/dist'), fallthrough: true }])
})

test('every route sends the security headers', () => {
  assert.deepEqual(nitro.routeRules?.['/**']?.headers, {
    'X-Frame-Options': 'DENY',
    'Content-Security-Policy': "frame-ancestors 'none'",
    'X-Content-Type-Options': 'nosniff',
    'Referrer-Policy': 'strict-origin-when-cross-origin',
    'Strict-Transport-Security': 'max-age=31536000',
  })
})

test('the reset page, whose URL carries the token, sends no referrer', () => {
  assert.deepEqual(nitro.routeRules?.['/reset-password']?.headers, { 'Referrer-Policy': 'no-referrer' })
})

test('public pages are never cached or indexed, and send no referrer', () => {
  assert.deepEqual(nitro.routeRules?.['/r/**']?.headers, { 'Cache-Control': 'no-store', 'X-Robots-Tag': 'noindex', 'Referrer-Policy': 'no-referrer' })
})
