import { platform, restaurant, switchPage, booking, stored, NOW, DAY, link } from './survey-harness.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DatabaseSync } from 'node:sqlite'
import { createSessionToken } from '../src/server/session.ts'
import { answerSurvey } from '../src/server/surveys.ts'

const g = globalThis as unknown as { __platform: DatabaseSync; __session?: string; __request?: Request }
g.__platform = platform
type Fn = (o?: { data: unknown }) => Promise<any>
const api = (await import('../src/server/api.ts')) as unknown as Record<'getSurveyLink' | 'createSurveyLink' | 'getQrTarget' | 'getPublicPage' | 'getPublicSurvey' | 'submitPublicSurvey', Fn>

const BASE = 'https://qr-check.cubierto.zzqrcheck'
// Runs with these settings and no others of theirs, then puts the process back.
async function withEnv<T>(env: Record<string, string>, run: () => Promise<T>): Promise<T> {
  const keys = ['APP_URL', 'MAIL_DRIVER']
  const before = keys.map((k) => [k, process.env[k]] as const)
  for (const k of keys) delete process.env[k]
  Object.assign(process.env, env)
  try {
    return await run()
  } finally {
    for (const [k, v] of before) if (v === undefined) delete process.env[k]
    else process.env[k] = v
  }
}
const PUBLIC = { APP_URL: `${BASE}/` }

test('the link answers say whether there is a public address, and nothing else about it; the link state does not change', async () => {
  const h = restaurant('enlaces')
  g.__session = createSessionToken(h.userId, h.id)
  const [none, active, expired, answered] = [booking(h), booking(h), booking(h), booking(h)]
  link(h, active, null, Date.now())
  link(h, expired, null, NOW - 30 * DAY)
  assert.equal(answerSurvey(platform, { slug: h.slug, token: link(h, answered, null, Date.now()), food: 5, ambience: 4, experience: 3, service: 2 }).state, 'sent')
  for (const [bookingId, state] of [[none, 'none'], [active, 'active'], [expired, 'expired'], [answered, 'answered']] as const) {
    const blocked = await withEnv({ APP_URL: 'http://qr-check.cubierto.zzqrcheck' }, () => api.getSurveyLink({ data: { bookingId } }))
    const open = await withEnv(PUBLIC, () => api.getSurveyLink({ data: { bookingId } }))
    assert.deepEqual(blocked.publicAddress, { available: false })
    assert.deepEqual(open.publicAddress, { available: true, address: BASE })
    assert.deepEqual(blocked.link, open.link)
    assert.equal(open.link.state, state)
  }
  const made = await withEnv(PUBLIC, () => api.createSurveyLink({ data: { bookingId: none, seen: null } }))
  assert.deepEqual(made.publicAddress, { available: true, address: BASE })
  assert.match(made.path, /^\/r\/enlaces\/survey\//)
  assert.deepEqual((await withEnv({}, () => api.createSurveyLink({ data: { bookingId: booking(h), seen: null } }))).publicAddress, { available: false })
})

test('the QR target is the session\'s restaurant, only for an administrator, whatever the mail setup says', async () => {
  const [a, b] = [restaurant('uno'), restaurant('dos')]
  switchPage(a, true)
  g.__session = createSessionToken(a.userId, a.id)
  const bad = { MAIL_DRIVER: 'nope' }
  assert.deepEqual(await withEnv({ APP_URL: 'http://localhost:3000', ...bad }, () => api.getQrTarget()), { pageOn: true, available: false })
  assert.deepEqual(await withEnv({ ...PUBLIC, ...bad }, () => api.getQrTarget({ data: { slug: b.slug } })), { pageOn: true, available: true, slug: 'uno', address: `${BASE}/r/uno?src=qr` })
  g.__session = createSessionToken(b.userId, b.id)
  assert.deepEqual(await withEnv({}, () => api.getQrTarget()), { pageOn: false, available: false })
  assert.deepEqual(await withEnv(PUBLIC, () => api.getQrTarget()), { pageOn: false, available: true, slug: 'dos', address: `${BASE}/r/dos?src=qr` })
  b.db.exec("UPDATE users SET role = 'host'")
  await assert.rejects(() => api.getQrTarget(), /No autorizado/)
  g.__session = undefined
  await assert.rejects(() => api.getQrTarget(), /No autenticado/)
})

// The two ends together: the address the card encodes is the one the public page counts.
test('the card\'s address: with the page off it is not found and not counted while survey links keep working; with it on it counts', async () => {
  const h = restaurant('tarjeta')
  g.__session = createSessionToken(h.userId, h.id)
  const id = booking(h)
  const token = link(h, id, null, Date.now())
  const scans = () => (h.db.prepare('SELECT coalesce(sum(count), 0) AS n FROM qr_scans').get() as { n: number }).n
  const scan = async () => {
    const { address } = await withEnv(PUBLIC, () => api.getQrTarget())
    g.__request = new Request(address, { headers: { 'user-agent': 'Mozilla/5.0 (iPhone) Mobile Safari' } })
    try {
      return (await api.getPublicPage({ data: { slug: h.slug } })).state
    } finally {
      g.__request = undefined
    }
  }

  assert.equal(await scan(), 'not-found')
  assert.equal(scans(), 0)
  assert.equal((await api.getPublicSurvey({ data: { slug: h.slug, token } })).state, 'open')
  assert.equal((await api.submitPublicSurvey({ data: { slug: h.slug, token, src: 'qr', food: 5, ambience: 4, experience: 3, service: 2 } })).state, 'sent')
  assert.equal(stored(h, id).origin, 'qr')
  assert.equal(scans(), 0)

  switchPage(h, true)
  assert.equal(await scan(), 'ok')
  assert.equal(scans(), 1)
})
