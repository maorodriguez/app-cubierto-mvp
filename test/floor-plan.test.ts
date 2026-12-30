import { test } from 'node:test'
import assert from 'node:assert/strict'
import { freshDb } from './helpers.ts'
import { getPlan } from '../src/server/floor-plan.ts'
import { seatWalkIn } from '../src/server/walk-ins.ts'
import { zoneOccupancy } from '../src/lib/floor-plan.ts'

test('getPlan returns zones in order, tables and the server time', () => {
  const db = freshDb()
  const plan = getPlan(db, 12345)
  assert.deepEqual(plan.zones.map((z) => z.name), ['Salón Principal', 'Segundo Piso', 'Terraza'])
  assert.ok(plan.tables.length > 0)
  assert.equal(plan.serverNow, 12345)
  assert.ok(plan.tables.every((t) => t.occupation === null))
})

test('a table with an active walk-in has its occupancy and the others stay free', () => {
  const db = freshDb()
  seatWalkIn(db, { tableId: '3S', pax: 3, userId: 1 }, 1000)
  const plan = getPlan(db, 2000)
  const t3 = plan.tables.find((t) => t.id === '3S')!
  assert.equal(t3.occupation?.pax, 3)
  assert.equal(t3.occupation?.seatedAt, 1000)
  assert.equal(plan.tables.filter((t) => t.occupation).length, 1)
})

test('occupancy per zone comes from the plan', () => {
  const db = freshDb()
  seatWalkIn(db, { tableId: '3S', pax: 3, userId: 1 })
  const plan = getPlan(db)
  const mainRoom = plan.zones.find((z) => z.name === 'Salón Principal')!
  const occ = zoneOccupancy(plan.tables.filter((t) => t.zoneId === mainRoom.id))
  assert.equal(occ.seated, 3)
  assert.ok(occ.capacity >= 16)
  const terrace = plan.zones.find((z) => z.name === 'Terraza')!
  assert.equal(zoneOccupancy(plan.tables.filter((t) => t.zoneId === terrace.id)).seated, 0)
})

test('the tables of a zone are in reading order (top to bottom, left to right)', () => {
  const plan = getPlan(freshDb())
  for (const z of plan.zones) {
    const tables = plan.tables.filter((t) => t.zoneId === z.id)
    for (let i = 1; i < tables.length; i++) {
      const [a, b] = [tables[i - 1], tables[i]]
      assert.ok(a.y < b.y || (a.y === b.y && a.x <= b.x), `${a.id} antes de ${b.id}`)
    }
  }
})
