import { test } from 'node:test'
import assert from 'node:assert/strict'
import { freshDb, es, esFields } from './helpers.ts'
import { OPERATIONS } from '../src/server/access.ts'
import { can } from '../src/lib/permissions.ts'
import { DEFAULT_CUSTOMER_FILTERS, toCustomerFilters, hasCustomerFilters } from '../src/lib/customers.ts'
import { customersSearchSchema } from '../src/lib/route-search.ts'
import { MAX_TAGS, MAX_TAGS_PER_CUSTOMER, TAG_NAME_MAX, tagKey } from '../src/lib/tags.ts'
import { createCustomer, getCustomerDetail, listCustomers, setCustomerTags, updateCustomer } from '../src/server/customers.ts'
import { createTag, deleteTag, listTags, renameTag } from '../src/server/tags.ts'
import { exportCustomersCsv, searchFromQuery } from '../src/server/export.ts'

type Db = ReturnType<typeof freshDb>
const TZ = 'America/Bogota'
const NOW = Date.UTC(2026, 9, 19, 15, 0)
const BOM = '﻿'
const lines = (csv: string) => csv.replace(BOM, '').trimEnd().split('\r\n')

const tag = (db: Db, name: string) => {
  const res = createTag(db, { name }, 1000)
  assert.ok(res.ok, JSON.stringify(res))
  return res.tag.id
}
const make = (db: Db, name: string, phone: string, extra: Record<string, unknown> = {}) => {
  const res = createCustomer(db, { name, countryCode: '+57', phone, ...extra }, 1, 1000)
  assert.ok(res.ok, JSON.stringify(res))
  return res.customer.id
}
const give = (db: Db, customerId: number, ids: number[]) => {
  const res = setCustomerTags(db, customerId, ids)
  assert.ok(res.ok, JSON.stringify(res))
}
const count = (db: Db, table: string) => (db.prepare(`SELECT COUNT(*) AS n FROM ${table}`).get() as { n: number }).n
const names = (db: Db, f: Record<string, unknown> = {}) => listCustomers(db, { ...DEFAULT_CUSTOMER_FILTERS, ...f } as never, '2026-10-19').items.map((c) => c.name)

// --- names ---

test('a tag name is trimmed and collapsed, 1 to 30 characters', () => {
  const db = freshDb()
  const res = createTag(db, { name: '  Cliente   de   prensa ' }, 5)
  assert.ok(res.ok)
  assert.equal(res.tag.name, 'Cliente de prensa')
  assert.deepEqual(listTags(db), [{ id: res.tag.id, name: 'Cliente de prensa', customers: 0 }])
  const empty = createTag(db, { name: '   ' })
  assert.ok(!empty.ok)
  assert.deepEqual(esFields(empty.fields), { name: 'Escribe el nombre' })
  const long = createTag(db, { name: 'x'.repeat(TAG_NAME_MAX + 1) })
  assert.ok(!long.ok)
  assert.deepEqual(esFields(long.fields), { name: 'Máximo 30 caracteres' })
  assert.ok(createTag(db, { name: 'x'.repeat(TAG_NAME_MAX) }).ok)
  assert.ok(!createTag(db, {}).ok)
  assert.equal(count(db, 'tags'), 2)
})

test('the name is unique ignoring case, accents and extra spaces', () => {
  const db = freshDb()
  tag(db, 'Cumpleaños')
  for (const dup of ['cumpleanos', '  CUMPLEAÑOS ', 'Cumpleaños']) {
    const res = createTag(db, { name: dup })
    assert.ok(!res.ok, dup)
    assert.equal(es(res.error), 'Ya existe una etiqueta con ese nombre')
    assert.deepEqual(esFields(res.fields), { name: 'Ya existe una etiqueta con ese nombre' })
  }
  assert.equal(count(db, 'tags'), 1)
  assert.equal(tagKey('  Álvaro   Dúñtest '), 'alvaro duntest')
  assert.throws(() => db.prepare("INSERT INTO tags (name, name_key, created_at) VALUES ('X', 'cumpleanos', 1)").run(), /UNIQUE/)
})

test('rename keeps the assignments, allows a change of case or accents and rejects another tag name', () => {
  const db = freshDb()
  const a = tag(db, 'Prensa')
  const b = tag(db, 'Vecinos')
  const c = make(db, 'Ana', '3001111111')
  give(db, c, [a, b])
  const renamed = renameTag(db, a, { name: ' Prensa y blogs ' })
  assert.ok(renamed.ok)
  assert.deepEqual(getCustomerDetail(db, c, '2026-10-19')?.customer.tags.map((t) => t.name), ['Prensa y blogs', 'Vecinos'])
  assert.ok(renameTag(db, a, { name: 'PRENSA Y BLOGS' }).ok) // same tag, only case
  assert.ok(renameTag(db, b, { name: 'Vecinós' }).ok) // only accents
  const clash = renameTag(db, b, { name: 'prensa y blogs' })
  assert.ok(!clash.ok)
  assert.deepEqual(esFields(clash.fields), { name: 'Ya existe una etiqueta con ese nombre' })
  const missing = renameTag(db, 999, { name: 'X' })
  assert.ok(!missing.ok)
  assert.equal(es(missing.error), 'La etiqueta no existe')
  assert.ok(!renameTag(db, a, { name: '' }).ok)
})

test('limit of 30 tags per restaurant', () => {
  const db = freshDb()
  for (let i = 0; i < MAX_TAGS; i++) tag(db, `Etiqueta ${i}`)
  const over = createTag(db, { name: 'Una más' })
  assert.ok(!over.ok)
  assert.equal(es(over.error), 'Cada restaurante puede tener hasta 30 etiquetas')
  assert.deepEqual(esFields(over.fields), { name: 'Cada restaurante puede tener hasta 30 etiquetas' })
  assert.equal(count(db, 'tags'), MAX_TAGS)
  const first = listTags(db)[0]
  assert.ok(deleteTag(db, first.id).ok)
  assert.ok(createTag(db, { name: 'Una más' }).ok) // frees a place
})

// --- assignment ---

test('assign, replace and remove tags; the rest of the customer does not change; usage counts follow', () => {
  const db = freshDb()
  const [a, b, c] = ['Prensa', 'Alérgico', 'VIP local'].map((n) => tag(db, n))
  const ana = make(db, 'Ana', '3001111111', { notes: 'Mesa tranquila' })
  const luis = make(db, 'Luis', '3002222222')
  const before = JSON.stringify(db.prepare('SELECT * FROM customers WHERE id = ?').get(ana))
  const res = setCustomerTags(db, ana, [a, b])
  assert.ok(res.ok)
  assert.deepEqual(res.tags.map((t) => t.name), ['Alérgico', 'Prensa']) // by name
  give(db, luis, [a])
  assert.deepEqual(listTags(db).map((t) => [t.name, t.customers]), [['Alérgico', 1], ['Prensa', 2], ['VIP local', 0]])
  give(db, ana, [c, c, c]) // duplicates collapse, replaces the set
  assert.deepEqual(getCustomerDetail(db, ana, '2026-10-19')?.customer.tags.map((t) => t.name), ['VIP local'])
  give(db, ana, [])
  assert.deepEqual(getCustomerDetail(db, ana, '2026-10-19')?.customer.tags, [])
  assert.equal(JSON.stringify(db.prepare('SELECT * FROM customers WHERE id = ?').get(ana)), before)
})

test('limit of 10 tags per customer and unknown tags change nothing', () => {
  const db = freshDb()
  const ids = Array.from({ length: MAX_TAGS_PER_CUSTOMER + 1 }, (_, i) => tag(db, `T${i}`))
  const ana = make(db, 'Ana', '3001111111')
  give(db, ana, ids.slice(0, MAX_TAGS_PER_CUSTOMER)) // exactly 10 is fine
  const over = setCustomerTags(db, ana, ids)
  assert.ok(!over.ok)
  assert.equal(es(over.error), 'Un cliente puede tener hasta 10 etiquetas')
  assert.deepEqual(esFields(over.fields), { tagIds: 'Un cliente puede tener hasta 10 etiquetas' })
  assert.equal(count(db, 'customer_tags'), MAX_TAGS_PER_CUSTOMER)
  const unknown = setCustomerTags(db, ana, [ids[0], 9999])
  assert.ok(!unknown.ok)
  assert.equal(es(unknown.error), 'La etiqueta no existe')
  assert.equal(count(db, 'customer_tags'), MAX_TAGS_PER_CUSTOMER)
  const none = setCustomerTags(db, 999, [])
  assert.ok(!none.ok)
  assert.equal(es(none.error), 'Cliente no existe')
})

test('the form carries the tags: create and edit replace them, absent leaves them, an invalid set saves nothing', () => {
  const db = freshDb()
  const [a, b] = ['Prensa', 'Alérgico'].map((n) => tag(db, n))
  const created = createCustomer(db, { name: 'Ana', countryCode: '+57', phone: '3001111111', tagIds: [a] }, 1)
  assert.ok(created.ok)
  const id = created.customer.id
  const tagsOf = () => getCustomerDetail(db, id, '2026-10-19')?.customer.tags.map((t) => t.name)
  assert.deepEqual(tagsOf(), ['Prensa'])
  const edit = (over: Record<string, unknown>) => updateCustomer(db, id, { name: 'Ana P.', countryCode: '+57', phone: '3001111111', ...over }, 1)
  assert.ok(edit({}).ok) // without tagIds: untouched
  assert.deepEqual(tagsOf(), ['Prensa'])
  assert.ok(edit({ tagIds: [a, b] }).ok)
  assert.deepEqual(tagsOf(), ['Alérgico', 'Prensa'])
  const bad = edit({ name: 'Cambio', tagIds: [9999] })
  assert.ok(!bad.ok)
  assert.equal((db.prepare('SELECT name FROM customers WHERE id = ?').get(id) as { name: string }).name, 'Ana P.') // nothing was saved
  const badNew = createCustomer(db, { name: 'Luis', countryCode: '+57', phone: '3002222222', tagIds: [9999] }, 1)
  assert.ok(!badNew.ok)
  assert.equal(count(db, 'customers'), 1)
  assert.ok(edit({ tagIds: [] }).ok)
  assert.deepEqual(tagsOf(), [])
})

test('deleting a tag removes its assignments only and reports how many customers lost it', () => {
  const db = freshDb()
  const [a, b] = ['Prensa', 'Alérgico'].map((n) => tag(db, n))
  const ids = ['3001111111', '3002222222', '3003333333'].map((p, i) => make(db, `C${i}`, p))
  for (const c of ids) give(db, c, [a, b])
  const res = deleteTag(db, a)
  assert.deepEqual(res, { ok: true, removed: 3 })
  assert.equal(count(db, 'customer_tags'), 3)
  assert.deepEqual(db.prepare('SELECT DISTINCT tag_id FROM customer_tags').all().map((r) => ({ ...r })), [{ tag_id: b }])
  assert.equal(count(db, 'customers'), 3)
  assert.deepEqual(listTags(db), [{ id: b, name: 'Alérgico', customers: 3 }])
  assert.deepEqual(deleteTag(db, a).ok, false)
  assert.deepEqual(deleteTag(db, b), { ok: true, removed: 3 })
  assert.equal(count(db, 'customer_tags'), 0)
})

test('deleting a customer removes their assignments (cascade)', () => {
  const db = freshDb()
  const a = tag(db, 'Prensa')
  const c = make(db, 'Ana', '3001111111')
  give(db, c, [a])
  db.prepare('DELETE FROM customers WHERE id = ?').run(c)
  assert.equal(count(db, 'customer_tags'), 0)
  assert.equal(count(db, 'tags'), 1)
})

// --- filter ---

test('filter by one tag, combined, with the total; an unknown tag is ignored', () => {
  const db = freshDb()
  const [press, local] = ['Prensa', 'Local'].map((n) => tag(db, n))
  const ana = make(db, 'Ana', '3001111111')
  const beto = make(db, 'Beto', '3002222222')
  make(db, 'Carla', '3003333333')
  give(db, ana, [press, local])
  give(db, beto, [press])
  db.prepare('UPDATE customers SET vip = 1 WHERE id = ?').run(beto)
  assert.deepEqual(names(db, { tag: press }), ['Ana', 'Beto'])
  assert.deepEqual(names(db, { tag: local }), ['Ana'])
  assert.deepEqual(names(db, { tag: press, vip: 'vip' }), ['Beto'])
  assert.deepEqual(names(db, { tag: press, q: 'ana' }), ['Ana'])
  assert.equal(listCustomers(db, { ...DEFAULT_CUSTOMER_FILTERS, tag: press }, '2026-10-19').total, 2)
  assert.deepEqual(names(db, { tag: 9999 }), ['Ana', 'Beto', 'Carla']) // unknown: ignored
  const row = listCustomers(db, DEFAULT_CUSTOMER_FILTERS, '2026-10-19').items.find((c) => c.name === 'Ana')!
  assert.deepEqual(row.tags.map((t) => t.name), ['Local', 'Prensa'])
})

test('filter in the URL: a valid id is kept, invalid values are ignored, it counts as a criterion', () => {
  assert.equal(customersSearchSchema.parse({ tag: 3 }).tag, 3)
  assert.equal(customersSearchSchema.parse({ tag: 'x' }).tag, undefined)
  assert.equal(customersSearchSchema.parse({ tag: 1.5 }).tag, undefined)
  assert.equal(toCustomerFilters({}).tag, null)
  assert.equal(toCustomerFilters({ tag: 4 }).tag, 4)
  assert.equal(hasCustomerFilters({ ...DEFAULT_CUSTOMER_FILTERS, tag: 4 }), true)
})

// --- export ---

test('export: last column with the names joined by "; ", formula-like names neutralized, filter applies', () => {
  const db = freshDb()
  const [press, formula, local] = ['Prensa', '=SUM(1)', 'VIP local'].map((n) => tag(db, n))
  const ana = make(db, 'Ana', '3001111111')
  const beto = make(db, 'Beto', '3002222222')
  make(db, 'Carla', '3003333333')
  give(db, ana, [press, local])
  give(db, beto, [local, formula, press])
  const es_ = lines(exportCustomersCsv(db, {}, TZ, 'es', NOW).csv)
  assert.match(es_[0], /;Etiquetas$/)
  assert.match(es_[1], /;"Prensa; VIP local"$/)
  assert.match(es_[2], /;"'=SUM\(1\); Prensa; VIP local"$/) // ordered by name; the formula-like one is neutralized
  assert.match(es_[3], /;No;;$/) // no tags: empty cell
  assert.match(lines(exportCustomersCsv(db, {}, TZ, 'en', NOW).csv)[0], /;Tags$/)
  const only = lines(exportCustomersCsv(db, searchFromQuery(new URLSearchParams(`tag=${local}`)), TZ, 'es', NOW).csv)
  assert.equal(only.length, 3)
  assert.deepEqual(only.slice(1).map((l) => l.split(';')[0]), ['Ana', 'Beto'])
  const garbage = lines(exportCustomersCsv(db, searchFromQuery(new URLSearchParams('tag=abc')), TZ, 'es', NOW).csv)
  assert.equal(garbage.length, 4) // ignored
})

test('export: a tag name starting with a formula character stays safe when it is not the first', () => {
  const db = freshDb()
  const [a, b] = ['#tag', '=SUM(1)'].map((n) => tag(db, n))
  give(db, make(db, 'Ana', '3001111111'), [a, b])
  assert.match(lines(exportCustomersCsv(db, {}, TZ, 'es', NOW).csv)[1], /;"#tag; '=SUM\(1\)"$/)
})

// --- permissions ---

test('every tag operation needs the customers permission: a host cannot', () => {
  for (const op of ['getTags', 'createTag', 'renameTag', 'deleteTag', 'setCustomerTags'] as const) {
    assert.equal(OPERATIONS[op], 'customers', op)
    assert.equal(can('host', OPERATIONS[op]), false, op)
    assert.equal(can('admin', OPERATIONS[op]), true, op)
  }
})

// --- atomicity and identity ---

// A trigger makes the insert of one tag fail in the middle of the writes (after the earlier ones succeeded).
const failOnTag = (db: Db, tagId: number) => db.exec(`CREATE TRIGGER boom BEFORE INSERT ON customer_tags WHEN NEW.tag_id = ${tagId} BEGIN SELECT RAISE(ABORT, 'boom'); END`)

test('a failure in the middle of assigning tags leaves nothing half done (set, create, update)', () => {
  const db = freshDb()
  const [a, b, c] = ['Prensa', 'Alérgico', 'Local'].map((n) => tag(db, n))
  const ana = make(db, 'Ana', '3001111111')
  give(db, ana, [a])
  failOnTag(db, c)
  const keeps = () => getCustomerDetail(db, ana, '2026-10-19')?.customer.tags.map((t) => t.name)
  assert.throws(() => setCustomerTags(db, ana, [b, c]), /boom/)
  assert.deepEqual(keeps(), ['Prensa']) // the old set is intact, not emptied
  assert.throws(() => updateCustomer(db, ana, { name: 'Cambio', countryCode: '+57', phone: '3001111111', tagIds: [b, c] }, 1), /boom/)
  assert.equal((db.prepare('SELECT name FROM customers WHERE id = ?').get(ana) as { name: string }).name, 'Ana') // the UPDATE was rolled back too
  assert.deepEqual(keeps(), ['Prensa'])
  assert.throws(() => createCustomer(db, { name: 'Luis', countryCode: '+57', phone: '3002222222', tagIds: [b, c] }, 1), /boom/)
  assert.equal(count(db, 'customers'), 1) // no customer without its tags
  db.exec('DROP TRIGGER boom')
  assert.ok(createCustomer(db, { name: 'Luis', countryCode: '+57', phone: '3002222222', tagIds: [b, c] }, 1).ok) // the connection is still usable
})

test('a unique-name clash that slips past the pre-check becomes the duplicate-name field error', () => {
  const db = freshDb()
  const a = tag(db, 'Prensa')
  tag(db, 'Local')
  // A database whose duplicate pre-check finds nothing, as if the other tag appeared between the check and the write.
  const blind = new Proxy(db, {
    get: (target, prop) =>
      prop === 'prepare'
        ? (sql: string) => (/SELECT 1 FROM tags WHERE name_key/.test(sql) ? { get: () => undefined } : target.prepare(sql))
        : (target[prop as keyof typeof target] as { bind?: (t: unknown) => unknown }).bind?.(target) ?? target[prop as keyof typeof target],
  }) as typeof db
  const created = createTag(blind, { name: 'local' })
  assert.ok(!created.ok)
  assert.deepEqual(esFields(created.fields), { name: 'Ya existe una etiqueta con ese nombre' })
  const renamed = renameTag(blind, a, { name: 'LOCAL' })
  assert.ok(!renamed.ok)
  assert.deepEqual(esFields(renamed.fields), { name: 'Ya existe una etiqueta con ese nombre' })
  assert.equal(count(db, 'tags'), 2)
})

test('tag identity applies NFKC: fullwidth and ligature forms are the same tag', () => {
  const db = freshDb()
  tag(db, 'prensa')
  const res = createTag(db, { name: 'ＰＲＥＮＳＡ' })
  assert.ok(!res.ok)
  assert.deepEqual(esFields(res.fields), { name: 'Ya existe una etiqueta con ese nombre' })
  assert.equal(tagKey('ＰＲＥＮＳＡ'), 'prensa')
  assert.equal(tagKey('Pre nsa'), 'pre nsa')
  assert.equal(count(db, 'tags'), 1)
})

test('a name of only combining marks has an empty identity and is rejected on create and rename', () => {
  const db = freshDb()
  const a = tag(db, 'Prensa')
  for (const bad of ['́', ' ́̂ ']) {
    const res = createTag(db, { name: bad })
    assert.ok(!res.ok, JSON.stringify(bad))
    assert.deepEqual(esFields(res.fields), { name: 'Escribe el nombre' })
    assert.ok(!renameTag(db, a, { name: bad }).ok)
  }
  assert.equal(count(db, 'tags'), 1)
  assert.equal(listTags(db)[0].name, 'Prensa')
})

test('a name with ";" is allowed (known ambiguity of the export separator)', () => {
  const db = freshDb()
  const t = tag(db, 'a; b')
  give(db, make(db, 'Ana', '3001111111'), [t])
  assert.match(lines(exportCustomersCsv(db, {}, TZ, 'es', NOW).csv)[1], /;"a; b"$/)
})
