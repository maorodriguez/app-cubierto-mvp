import { NotificationType } from '../src/lib/stored-values.ts'
// Solo desarrollo: node scripts/seed-notifications.ts [cantidad] [url]
// Publishes sample notifications to the session's restaurant (COOKIE="session=…") on the `pnpm dev` server.
const count = Number(process.argv[2] ?? 3)
const base = process.argv[3] ?? 'http://localhost:3000'

const samples = [
  { type: NotificationType.created, title: 'Nueva reserva', body: 'Nueva reserva de Ana Pétest para 20/10 - 20:00 por cliente (web)', actor: 'Cliente', message: { key: 'notification.created', params: { name: 'Ana Pétest', shortDate: '2026-10-20', time: '20:00', origin: 'web' } } },
  { type: NotificationType.updated, title: 'Reserva actualizada', body: 'Reserva de Luis Mótest movida a 21:30 por dashboard', actor: 'Reservas' },
  { type: NotificationType.cancelled, title: 'Reserva cancelada', body: 'Reserva de Marta Rítest cancelada', actor: 'Restaurante' },
] as const

for (let i = 0; i < count; i++) {
  const res = await fetch(`${base}/api/dev/notify`, {
    method: 'POST',
    headers: { 'content-type': 'application/json', cookie: process.env.COOKIE ?? '' }, // COOKIE='session=…' from an open restaurant session
    body: JSON.stringify(samples[i % samples.length]),
  })
  if (!res.ok) throw new Error(`${res.status} ${await res.text()}`)
  console.log('created', (await res.json()).id)
}
