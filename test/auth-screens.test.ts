import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'

// The four sign-in screens share the platform sign-in's tokens (src/components/auth-form.ts): no ad-hoc card or field classes.
const ROUTES = ['login', 'forgot-password', 'reset-password', 'platform.login']

for (const name of ROUTES) {
  test(`${name} uses the shared auth classes`, () => {
    const src = readFileSync(`src/routes/${name}.tsx`, 'utf8')
    for (const banned of ['rounded-2xl', 'rounded-lg', 'border-line', 'shadow-sm']) assert.ok(!src.includes(banned), `${name} contains ${banned}`)
    assert.match(src, /auth-form/)
  })
}

test('login inputs declare their autofill purpose and the button is disabled while busy', () => {
  const src = readFileSync('src/routes/login.tsx', 'utf8')
  assert.match(src, /name="email"[^>]*autoComplete="username"/)
  assert.match(src, /name="password"[^>]*autoComplete="current-password"/)
  assert.match(src, /disabled=\{busy\}/)
})

test('forgot-password declares the e-mail purpose and disables the button while busy', () => {
  const src = readFileSync('src/routes/forgot-password.tsx', 'utf8')
  assert.match(src, /name="email"[^>]*autoComplete="email"/)
  assert.match(src, /disabled=\{busy\}/)
})
