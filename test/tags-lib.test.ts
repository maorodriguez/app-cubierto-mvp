import { test } from 'node:test'
import assert from 'node:assert/strict'
import { isMissingTagError, tagIdsToSend } from '../src/lib/tags.ts'
import { msg } from '../src/i18n/core.ts'

const all = [{ id: 1, name: 'Prensa' }, { id: 2, name: 'Local' }]

test('tagIdsToSend: an untouched picker sends nothing, so the customer tags stay as they are', () => {
  assert.equal(tagIdsToSend(false, [1, 2], all, []), undefined)
  assert.equal(tagIdsToSend(false, [], all, []), undefined)
})

test('tagIdsToSend: a touched picker sends the ids that still exist, deduplicated, ghosts dropped', () => {
  assert.deepEqual(tagIdsToSend(true, [1, 9, 2, 1], all, []), [1, 2])
  assert.deepEqual(tagIdsToSend(true, [], all, []), []) // cleared on purpose: send the empty set
  assert.deepEqual(tagIdsToSend(true, [9], all, []), []) // only a ghost: nothing left
})

test('tagIdsToSend: tags created in this form count even before the list reloads', () => {
  assert.deepEqual(tagIdsToSend(true, [1, 7], all, [7]), [1, 7])
  assert.deepEqual(tagIdsToSend(true, [7], [], [7]), [7])
})

test('isMissingTagError is only the "tag does not exist" answer, not the limit or other errors', () => {
  assert.equal(isMissingTagError(msg('error.tag.missing')), true)
  assert.equal(isMissingTagError(msg('error.customer.tagLimit', { max: 10 })), false)
  assert.equal(isMissingTagError(undefined), false)
})
