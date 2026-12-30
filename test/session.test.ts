import { test } from 'node:test'
import { createHmac } from 'node:crypto'
import assert from 'node:assert/strict'
import { createPlatformToken, createSessionToken, readPlatformSession, readPlatformToken, readSessionToken } from '../src/server/session.ts'
import { hashPassword, verifyPassword } from '../src/server/password.ts'

process.env.SESSION_SECRET = 'a'.repeat(32)

test('valid restaurant token returns user and restaurant', () => {
  assert.deepEqual(readSessionToken(createSessionToken(7, 3, 5000), 6000), { userId: 7, tenantId: 3, issuedAt: 5000, sessionId: null })
})

test('tampered token is rejected', () => {
  const [p, m] = createSessionToken(7, 3).split('.')
  assert.equal(readSessionToken(`${p}x.${m}`), null)
  const forged = Buffer.from(JSON.stringify({ typ: 't', uid: 7, tid: 99, exp: Date.now() + 1e6 })).toString('base64url') // another restaurant, same signature
  assert.equal(readSessionToken(`${forged}.${m}`), null)
})

test('expired token is rejected', () => {
  const old = createSessionToken(7, 3, Date.now() - 1000 * 60 * 60 * 13)
  assert.equal(readSessionToken(old), null)
})

test('rotation: accepts a token signed with the previous secret', () => {
  const token = createSessionToken(3, 1)
  process.env.SESSION_SECRET = `${'b'.repeat(32)},${'a'.repeat(32)}`
  assert.deepEqual(readSessionToken(token), { userId: 3, tenantId: 1, issuedAt: readSessionToken(token)!.issuedAt, sessionId: null })
  process.env.SESSION_SECRET = 'a'.repeat(32)
})

test('restaurant and platform tokens are not interchangeable', () => {
  assert.equal(readPlatformToken(createSessionToken(7, 3)), null)
  assert.equal(readSessionToken(createPlatformToken(2)), null)
  assert.equal(readPlatformToken(createPlatformToken(2)), 2)
  assert.equal(readPlatformToken(createPlatformToken(2, Date.now() - 1000 * 60 * 60 * 13)), null)
})

test('a pre-multi-tenant session (no type or restaurant) is not valid', () => {
  const body = Buffer.from(JSON.stringify({ uid: 7, exp: Date.now() + 1e6 })).toString('base64url')
  const mac = createHmac('sha256', 'a'.repeat(32)).update(body).digest('base64url')
  assert.equal(readSessionToken(`${body}.${mac}`), null)
})

test('garbage and empty are rejected', () => {
  for (const t of [undefined, '', 'basura', 'a.b', '.']) {
    assert.equal(readSessionToken(t), null)
    assert.equal(readPlatformToken(t), null)
  }
})

test('scrypt verifies passwords', () => {
  const h = hashPassword('secreto')
  assert.ok(verifyPassword('secreto', h))
  assert.ok(!verifyPassword('otro', h))
})

test('a platform token yields its admin id and the time it was issued, derived from its expiry', () => {
  const at = Date.now() - 5000
  assert.deepEqual(readPlatformSession(createPlatformToken(2, at), at + 1), { adminId: 2, issuedAt: at })
  assert.equal(readPlatformSession(createSessionToken(7, 3)), null)
  assert.equal(readPlatformSession(createPlatformToken(2, Date.now() - 1000 * 60 * 60 * 13)), null)
  assert.equal(readPlatformSession(undefined), null)
})
