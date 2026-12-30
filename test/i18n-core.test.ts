import { test } from 'node:test'
import assert from 'node:assert/strict'
import { DEFAULT_LOCALE, SIGNED_OUT_LOCALE, isLocale, isTextKey, msg, t, tr, type TextKey } from '../src/i18n/core.ts'
import { formatDate, formatDateTime, formatPct, formatShortDate } from '../src/i18n/format.ts'

test('t interpolates parameters in each language', () => {
  assert.equal(t('es', 'time.minutesAgo', { count: 5 }), 'Hace 5 min')
  assert.equal(t('en', 'time.minutesAgo', { count: 5 }), '5 min ago')
})

test('plural pairs pick the right form per language', () => {
  assert.equal(t('es', 'people.count', { count: 1 }), '1 persona')
  assert.equal(t('es', 'people.count', { count: 4 }), '4 personas')
  assert.equal(t('en', 'people.count', { count: 1 }), '1 person')
  assert.equal(t('en', 'people.count', { count: 0 }), '0 people')
})

test('a missing key never shows the key: unknown gives an empty text', () => {
  assert.equal(t('en', 'does.not.exist' as TextKey), '')
  assert.equal(t('es', 'does.not.exist' as TextKey), '')
})

test('tr translates a message value and msg builds it', () => {
  assert.deepEqual(msg('common.loading'), { key: 'common.loading' })
  assert.equal(tr('en', msg('time.hoursAgo', { count: 2 })), '2 h ago')
  assert.equal(tr('es', msg('time.now')), 'ahora')
})

test('isTextKey recognizes keys and plural bases only', () => {
  assert.ok(isTextKey('common.loading'))
  assert.ok(isTextKey('people.count'))
  assert.ok(!isTextKey('Escribe el nombre'))
})

test('signed-out pages are English while missing keys still fall back to Spanish', () => {
  assert.equal(SIGNED_OUT_LOCALE, 'en')
  assert.equal(DEFAULT_LOCALE, 'es')
})

test('isLocale accepts only the supported languages', () => {
  assert.ok(isLocale('es') && isLocale('en'))
  assert.ok(!isLocale('fr') && !isLocale(undefined) && !isLocale(1))
})

test('formats follow the language and keep 24-hour times', () => {
  assert.equal(formatShortDate('es', '2026-10-21'), '21/10')
  assert.equal(formatShortDate('en', '2026-10-21'), '10/21')
  assert.equal(formatDate('es', '2026-10-21'), '21/10/2026')
  assert.equal(formatDate('en', '2026-10-21'), '10/21/2026')
  const ms = Date.parse('2026-10-22T00:30:00Z') // 19:30 on the 21st in Bogotá (UTC-5)
  assert.equal(formatDateTime('es', ms, 'America/Bogota'), '21/10/2026 19:30')
  assert.equal(formatDateTime('en', ms, 'America/Bogota'), '10/21/2026 19:30')
})

test('percentages keep a decimal point and drop zero decimals', () => {
  assert.equal(formatPct(30), '30%')
  assert.equal(formatPct(30.14), '30.1%')
  assert.equal(formatPct(0), '0%')
})
