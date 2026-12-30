import { test } from 'node:test'
import assert from 'node:assert/strict'
import { createSaver } from '../src/themes/saver.ts'
import type { Appearance } from '../src/themes/cookies.ts'

const START: Appearance = { theme: 'classic', mode: 'system' }
const later = <T>(ms: number, v: T) => new Promise<T>((r) => setTimeout(() => r(v), ms))
const fail = (ms: number) => new Promise<never>((_, rej) => setTimeout(() => rej(new Error('network')), ms))

function harness(persist?: (look: Appearance) => Promise<unknown>) {
  const log = { applied: [] as Appearance[], failed: [] as boolean[], saved: [] as Appearance[], settled: 0 }
  const saver = createSaver({
    initial: START,
    persist: persist ? () => async (look) => (log.saved.push(look), persist(look)) : undefined,
    apply: (l) => log.applied.push(l),
    failed: (f) => log.failed.push(f),
    settled: () => log.settled++,
  })
  return { saver, log }
}

test('a choice is applied at once and saved with the whole look', async () => {
  const { saver, log } = harness(async () => ({ ok: true }))
  const done = saver.choose({ theme: 'ocean' })
  assert.deepEqual(saver.current(), { theme: 'ocean', mode: 'system' }) // before the save finishes
  await done
  assert.deepEqual(log.saved, [{ theme: 'ocean', mode: 'system' }])
  assert.deepEqual(log.failed, [false])
})

test('the same look again does nothing', async () => {
  const { saver, log } = harness(async () => ({ ok: true }))
  await saver.choose({ theme: 'classic' })
  assert.equal(log.saved.length, 0)
  assert.equal(log.applied.length, 0)
})

test('two quick choices, the first save fails: the second is kept and the server ends with the whole look', async () => {
  let n = 0
  const { saver, log } = harness(() => (++n === 1 ? fail(30) : later(5, { ok: true })))
  const a = saver.choose({ theme: 'forest' })
  const b = saver.choose({ mode: 'dark' })
  await Promise.all([a, b])
  assert.deepEqual(saver.current(), { theme: 'forest', mode: 'dark' })
  assert.deepEqual(log.saved.at(-1), { theme: 'forest', mode: 'dark' }) // the last save carries both choices
  assert.equal(log.failed.at(-1), false)
  assert.ok(!log.applied.some((l) => l.theme === 'classic' && l.mode === 'dark'), 'never shows a look the user did not choose')
})

test('the latest save is refused: the screen goes back to the last confirmed look and says so', async () => {
  let n = 0
  const { saver, log } = harness(async () => (++n === 1 ? { ok: true } : { ok: false }))
  await saver.choose({ theme: 'sunset' }) // confirmed
  await saver.choose({ mode: 'dark' }) // refused
  assert.deepEqual(saver.current(), { theme: 'sunset', mode: 'system' })
  assert.deepEqual(log.applied.at(-1), { theme: 'sunset', mode: 'system' })
  assert.equal(log.failed.at(-1), true)
})

test('a failed save (network) also rolls back to the confirmed look', async () => {
  const { saver, log } = harness(() => fail(1))
  await saver.choose({ theme: 'ocean' })
  assert.deepEqual(saver.current(), START)
  assert.equal(log.failed.at(-1), true)
})

test('an older failure does not roll back over a newer choice', async () => {
  let n = 0
  const { saver } = harness(() => (++n === 1 ? fail(20) : later(40, { ok: true })))
  const a = saver.choose({ theme: 'ocean' })
  const b = saver.choose({ theme: 'forest' })
  await Promise.all([a, b])
  assert.equal(saver.current().theme, 'forest')
})

test('the server look is ignored while a save is in flight and adopted afterwards', async () => {
  const { saver } = harness(() => later(20, { ok: true }))
  const p = saver.choose({ theme: 'ocean' })
  saver.sync(START) // a navigation brings the old look back before the save lands
  assert.equal(saver.current().theme, 'ocean')
  await p
  saver.sync({ theme: 'ocean', mode: 'system' })
  assert.equal(saver.current().theme, 'ocean')
  saver.sync({ theme: 'sunset', mode: 'dark' }) // e.g. signed in as someone else
  assert.deepEqual(saver.current(), { theme: 'sunset', mode: 'dark' })
})

test('without a session there is nothing to save: the choice is only applied', async () => {
  const { saver, log } = harness()
  await saver.choose({ mode: 'dark' })
  assert.deepEqual(saver.current(), { theme: 'classic', mode: 'dark' })
  assert.deepEqual(log.failed, [])
})

test('settled is announced once, when the last save in flight finishes', async () => {
  const { saver, log } = harness(() => later(10, { ok: true }))
  const a = saver.choose({ theme: 'ocean' })
  const b = saver.choose({ mode: 'dark' })
  assert.equal(log.settled, 0)
  await Promise.all([a, b])
  assert.equal(log.settled, 1)
})

test('a new choice clears the message of a previous failure', async () => {
  let n = 0
  const { saver, log } = harness(() => (++n === 1 ? fail(1) : later(1, { ok: true })))
  await saver.choose({ theme: 'ocean' })
  assert.equal(log.failed.at(-1), true)
  const p = saver.choose({ theme: 'forest' })
  assert.equal(log.failed.at(-1), false) // cleared as soon as the user chooses again
  await p
})
