import { test } from 'node:test'
import assert from 'node:assert/strict'
import { saveAnswer, saveAnswerAnyReason, surveySendAnswer, yesNoAnswer } from '../src/lib/save-answer.ts'

// The one check of what a save may take as the server's own answer. Each form's use of it is in save-answer-forms.test.ts.

const NO_ANSWER = /no usable answer/
// A page or an empty body comes through as the Response itself, which has its own `ok`.
const nothing = [new Response('<html></html>'), new Response(''), null, undefined, '', 'ok', 0, [], {}, { message: 'ok' }, { ok: 'true' }, { ok: 1 }]

test('saveAnswer: a yes counts only with what the call stores', () => {
  const done = { ok: true, reservation: { id: 1 }, changes: 0 }
  assert.equal(saveAnswer(done, 'reservation', 'changes'), done) // 0 changes is an answer
  assert.deepEqual(saveAnswer({ ok: true }), { ok: true })
  for (const answer of [{ ok: true }, { ok: true, reservation: null }, { ok: true, event: {} }]) assert.throws(() => saveAnswer(answer, 'reservation'), NO_ANSWER, JSON.stringify(answer))
})

test('saveAnswer: a refusal counts with a message', () => {
  const refusal = { ok: false, error: { key: 'x' }, fields: { name: { key: 'x' } } }
  assert.equal(saveAnswer(refusal, 'reservation'), refusal)
  for (const answer of [{ ok: false }, { ok: false, error: 'Service unavailable' }, { ok: false, fields: {} }]) assert.throws(() => saveAnswer(answer), NO_ANSWER, JSON.stringify(answer))
  assert.ok(saveAnswerAnyReason({ ok: false, error: 'Service unavailable' }), 'for a form with a text of its own')
  assert.throws(() => saveAnswerAnyReason({ ok: false }), NO_ANSWER)
})

test('saveAnswer: nothing else is an answer', () => {
  for (const answer of nothing) for (const check of [saveAnswer, saveAnswerAnyReason, surveySendAnswer]) assert.throws(() => check(answer), NO_ANSWER, String(answer))
})

test('yesNoAnswer: a bare yes or no, and nothing else', () => {
  for (const answer of [{ ok: true }, { ok: false }]) assert.equal(yesNoAnswer(answer), answer)
  for (const answer of nothing) assert.throws(() => yesNoAnswer(answer), NO_ANSWER, String(answer))
})

test('surveySendAnswer: the states the public survey sends, the wrong fields with `invalid`', () => {
  for (const state of ['sent', 'used', 'expired', 'not-found', 'throttled', 'unavailable']) assert.ok(surveySendAnswer({ state }), state)
  assert.ok(surveySendAnswer({ state: 'invalid', fields: {} }))
  for (const answer of [{ state: 'invalid' }, { state: 'open' }, { state: 'toString' }, { ok: true }]) assert.throws(() => surveySendAnswer(answer), NO_ANSWER, JSON.stringify(answer))
})
