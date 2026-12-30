import { test } from 'node:test'
import assert from 'node:assert/strict'
import { freshDb } from './helpers.ts'
import { tr, type Msg } from '../src/i18n/core.ts'
import { notificationText } from '../src/i18n/notification.ts'
import { busFor, type AppEvent } from '../src/server/events.ts'
import { list as listNotifications } from '../src/server/notifications.ts'
import { cancelReservation, createReservation, ERR_PAST } from '../src/server/reservations.ts'
import { saveRules, saveSchedule } from '../src/server/availability.ts'
import { saveLimit } from '../src/server/capacity-limits.ts'
import { listConfigLog } from '../src/server/tracking.ts'
import { reservationSchema, fieldErrors } from '../src/lib/reservations.ts'
import { checkReservation, DEFAULT_RULES } from '../src/lib/availability.ts'

const NOW = Date.UTC(2026, 9, 19, 15, 0) // Monday Oct 19 10:00 in Bogotá
const TZ = 'America/Bogota'
const booking = { customer: { name: 'Ana Pétest', countryCode: '+57', phone: '300 123-4567' }, date: '2026-10-20', time: '20:00', pax: 3, tableId: '5S', origin: 'telefono' }

test('an error is a message that reads in both languages', () => {
  assert.equal(tr('es', ERR_PAST), 'No se puede reservar en una fecha pasada')
  assert.equal(tr('en', ERR_PAST), 'Cannot book a past date')
})

test('a past booking is rejected with the message, not a sentence', () => {
  const db = freshDb()
  const res = createReservation(db, { ...booking, date: '2026-10-18' }, 1, NOW, TZ)
  assert.ok(!res.ok)
  if (!res.ok) assert.deepEqual(res.error, ERR_PAST)
})

test('validation messages from the shared schema read in both languages', () => {
  const parsed = reservationSchema.safeParse({ ...booking, customer: { ...booking.customer, name: '' } })
  assert.ok(!parsed.success)
  const fields = fieldErrors(parsed.error)
  assert.equal(tr('es', fields['customer.name']), 'Escribe el nombre')
  assert.equal(tr('en', fields['customer.name']), 'Enter the name')
})

test('a message with parameters keeps them and translates the nested messages', () => {
  const rules = { ...DEFAULT_RULES, maxAdvanceDays: 30 }
  const r = checkReservation(rules, { date: '2026-12-30', time: '20:00' }, { date: '2026-10-19', time: '10:00' })
  assert.ok(r)
  assert.equal(tr('es', r!.error), 'No se aceptan reservas con más de 30 días de anticipación')
  assert.equal(tr('en', r!.error), 'Bookings more than 30 days in advance are not accepted')
})

test('a notification is stored with key and parameters and reads in the viewer\'s language', () => {
  const db = freshDb()
  const events: AppEvent[] = []
  busFor(db).on('event', (e: AppEvent) => events.push(e))
  const res = createReservation(db, booking, 1, NOW, TZ)
  assert.ok(res.ok)
  const [n] = listNotifications(db)
  assert.equal(n.message?.key, 'notification.created')
  assert.deepEqual(notificationText('es', n), { title: 'Nueva reserva', body: 'Nueva reserva de Ana Pétest para 20/10 - 20:00 por teléfono' })
  assert.deepEqual(notificationText('en', n), { title: 'New booking', body: 'New booking from Ana Pétest for 10/20 - 20:00 via phone' })
  assert.equal(n.title, 'Nueva reserva') // the stored text is still the Spanish rendering
  const live = events.find((e) => e.type === 'notification.created')
  assert.ok(live && live.type === 'notification.created' && live.notification.message?.key === 'notification.created') // the SSE payload carries it
})

test('cancelling notifies with the cancelled message in both languages', () => {
  const db = freshDb()
  const made = createReservation(db, booking, 1, NOW, TZ)
  assert.ok(made.ok)
  if (made.ok) cancelReservation(db, { id: made.reservation.id, userId: 1 }, NOW)
  const n = listNotifications(db)[0]
  assert.equal(notificationText('en', n).title, 'Booking cancelled')
  assert.match(notificationText('en', n).body, /Booking for Ana Pétest for 10\/20 - 20:00 cancelled/)
})

test('a notification row from before messages had keys shows its stored text', () => {
  const db = freshDb()
  db.prepare("INSERT INTO notifications (type, title, body, actor, created_at) VALUES ('reserva.creada', 'Nueva reserva', 'texto viejo', 'Cliente', 1)").run()
  const n = listNotifications(db)[0]
  assert.equal(n.message, null)
  assert.deepEqual(notificationText('en', n), { title: 'Nueva reserva', body: 'texto viejo' })
})

test('the change log keeps its Spanish text and also a message for each viewer', () => {
  const db = freshDb()
  saveRules(db, { rotationMinutes: 90, anticipationMinutes: 0, maxAdvanceDays: null }, 1, 1000)
  const days = [1, 2, 3, 4, 5, 6, 0].map((weekday) => ({ weekday, mode: weekday === 1 ? 'open' : 'none', start: '12:00', end: '22:00' }))
  saveSchedule(db, { kind: 'atencion', days }, 1, 2000)
  const [schedule, rule] = listConfigLog(db)
  assert.equal(schedule.action, 'Horario de atención · lunes: sin definir → 12:00 - 22:00')
  assert.equal(tr('es', schedule.message as Msg), schedule.action)
  assert.equal(tr('en', schedule.message as Msg), 'Opening hours · Monday: not set → 12:00 - 22:00')
  assert.equal(tr('en', rule.message as Msg), 'Turnover: 120 → 90 min')
})

test('a change log row from before messages had keys shows its stored text', () => {
  const db = freshDb()
  db.prepare("INSERT INTO config_log (kind, action, user_id, created_at) VALUES ('regla', 'cambio viejo', 1, 5)").run()
  const [row] = listConfigLog(db)
  assert.equal(row.message, null)
  assert.equal(row.action, 'cambio viejo')
})

test('a limit change is logged with a nested message and a date in the viewer\'s format', () => {
  const db = freshDb()
  const res = saveLimit(db, { kind: 'personas', date: '2026-12-24', start: '20:00', end: '22:00', max: 10 }, 1, '2026-10-19', NOW)
  assert.ok(res.ok)
  const [row] = listConfigLog(db)
  assert.equal(tr('es', row.message as Msg), 'Límite de personas · 24/12/2026 · 20:00 - 22:00: sin límite → 10')
  assert.equal(tr('en', row.message as Msg), 'Limit of people · 12/24/2026 · 20:00 - 22:00: no limit → 10')
})
