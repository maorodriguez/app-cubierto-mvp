import { test, after, mock } from 'node:test'
import assert from 'node:assert/strict'
import { existsSync, mkdirSync, mkdtempSync, readdirSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { DatabaseSync } from 'node:sqlite'
import './api-harness.ts'
import { loginTenant } from '../src/server/auth.ts'
import { ERR_UNAUTHENTICATED } from '../src/server/context.ts'
import { hashPassword } from '../src/server/password.ts'
import { openPlatform } from '../src/server/platform-db.ts'
import * as ops from '../src/server/platform-ops.ts'
import { createPlatformToken, createSessionToken, SESSION_TTL_SECONDS } from '../src/server/session.ts'
import { createTenant, deleteTenant, setTenantStatus } from '../src/server/tenants.ts'
import { todayIn, addDays } from '../src/lib/dates.ts'
import { zonedToEpoch } from '../src/lib/block-range.ts'
import { TenantStatus } from '../src/lib/stored-values.ts'
import { msg, tr } from '../src/i18n/core.ts'
import { es, tenantDb } from './helpers.ts'
import { all, expand, fakes, load, reactFakes, text, type Element } from './load-component.ts'

process.env.SESSION_SECRET = 'a'.repeat(32)
const roots: string[] = []
after(() => roots.forEach((r) => rmSync(r, { recursive: true, force: true })))

const TZ = 'America/Bogota'
const NOW = zonedToEpoch('2030-03-10', '12:00', TZ)
const FORM = { confirm: true, adminEmail: 'admin@example.com', adminPassword: 'clave-de-prueba' }

function setup() {
  const dir = mkdtempSync(join(tmpdir(), 'cubierto-'))
  roots.push(dir)
  const platform = openPlatform(':memory:')
  const cfg = { tenantsDir: join(dir, 'tenants'), defaultTimezone: TZ }
  platform.prepare("INSERT INTO platform_admins (email, password_hash, created_at) VALUES ('root@example.com', ?, 1)").run(hashPassword('rootroot'))
  const login = ops.platformLoginOp(platform, { email: 'root@example.com', password: 'rootroot' })
  assert.ok(login.ok)
  const count = () => (platform.prepare('SELECT COUNT(*) AS n FROM tenants').get() as { n: number }).n
  const files = () => (existsSync(cfg.tenantsDir) ? readdirSync(cfg.tenantsDir).filter((f) => f.endsWith('.db')) : [])
  const demo = (input: unknown = FORM, now = NOW, token: string | undefined = login.token) => ops.demoDataCreateOp(platform, token, input, cfg, now)
  return { platform, cfg, token: login.token, count, files, demo }
}

test('only the platform administrator can load it', () => {
  const s = setup()
  const staff = createSessionToken(1, 1)
  for (const token of ['', 'garbage', staff]) {
    assert.throws(() => s.demo(FORM, NOW, token), { message: ERR_UNAUTHENTICATED })
  }
  assert.throws(() => ops.demoDataCreateOp(s.platform, undefined, FORM, s.cfg))
  assert.equal(s.count(), 0)
  assert.deepEqual(s.files(), [])
})

test('nothing is created without an explicit confirmation', () => {
  const s = setup()
  for (const input of [null, 'yes', {}, { ...FORM, confirm: undefined }, { ...FORM, confirm: false }, { ...FORM, confirm: 'true' }]) {
    const r = s.demo(input)
    assert.equal(r.ok ? '' : es(r.error), 'Confirma que quieres cargar los datos de demostración')
  }
  assert.equal(s.count(), 0)
  assert.deepEqual(s.files(), [])
})

test('a bad administrator email or password is a field error and creates nothing', () => {
  const s = setup()
  const r = s.demo({ confirm: true, adminEmail: 'no-es-correo', adminPassword: 'corta' })
  assert.ok(!r.ok && r.fields?.adminEmail && r.fields.adminPassword)
  assert.equal(s.count(), 0)
  assert.ok(s.demo().ok, 'the option is still there afterwards')
})

test('refused once any restaurant exists, whether active, suspended or deleted', () => {
  const s = setup()
  const real = createTenant(s.platform, { name: 'Alfa', adminEmail: 'alfa@example.com', adminPassword: 'secreto123' }, s.cfg)
  assert.ok(real.ok)
  const id = real.ok ? real.tenant.id : 0
  const refused = () => {
    const r = s.demo()
    assert.match(r.ok ? '' : es(r.error), /incluidos los eliminados/)
    assert.equal(s.count(), 1)
    assert.deepEqual(s.files(), ['alfa.db'])
  }
  refused()
  setTenantStatus(s.platform, id, TenantStatus.suspended)
  refused()
  assert.ok(deleteTenant(s.platform, id, 1, { confirmName: 'Alfa' }).ok)
  refused()
})

test('loads one restaurant labelled as demonstration, with invented customers and bookings', () => {
  const s = setup()
  const r = s.demo()
  assert.ok(r.ok)
  if (!r.ok) return
  assert.equal(r.tenant.name, 'Restaurante de demostración')
  assert.equal(s.count(), 1)
  assert.ok(loginTenant(s.platform, { email: FORM.adminEmail, password: FORM.adminPassword }).ok)

  const db = tenantDb(s.platform, r.tenant.id)!
  const customers = db.prepare('SELECT name, country_code, phone, email, notes FROM customers').all() as Record<string, string>[]
  assert.equal(customers.length, 8)
  for (const c of customers) {
    assert.match(c.name, / Demo$/)
    assert.match(c.email, /@example\.com$/)
    assert.match(`${c.country_code}${c.phone}`, /^\+1\d{3}55501\d\d$/, 'a number reserved for fiction')
    assert.equal(c.notes, 'Cliente ficticio de demostración')
  }
  const bookings = db.prepare('SELECT date, status, notes, customer_id FROM bookings').all() as { date: string; status: string; notes: string; customer_id: number }[]
  assert.equal(bookings.length, 10)
  const today = todayIn(TZ, NOW)
  assert.deepEqual([...new Set(bookings.map((b) => b.date))].sort(), [0, 1, 2, 3].map((n) => addDays(today, n)))
  assert.ok(bookings.every((b) => b.notes === 'Reserva ficticia de demostración' && b.status === 'proxima' && b.customer_id))
  for (const table of ['bookings', 'notifications', 'customers']) {
    assert.deepEqual({ ...db.prepare(`SELECT MIN(created_at) AS first, MAX(created_at) AS last FROM ${table}`).get() }, { first: r.tenant.createdAt, last: r.tenant.createdAt }, `${table}: not dated before the restaurant`)
  }
  // No other time written by the load is older either (updated_at, settings, floor plan). 0 means "never".
  for (const { name: table } of db.prepare("SELECT name FROM sqlite_master WHERE type = 'table'").all() as { name: string }[]) {
    for (const { name: column } of db.prepare('SELECT name FROM pragma_table_info(?)').all(table) as { name: string }[]) {
      if (!column.endsWith('_at') || table === 'schema_migrations') continue
      const { first } = db.prepare(`SELECT MIN(NULLIF(${column}, 0)) AS first FROM ${table}`).get() as { first: number | null }
      assert.ok(first === null || first >= r.tenant.createdAt, `${table}.${column}: ${first}`)
    }
  }
  // Once loaded it is not offered again.
  assert.ok(!s.demo().ok)
})

test('today still has bookings when loaded just before midnight', () => {
  const s = setup()
  const late = zonedToEpoch('2030-03-10', '23:55', TZ)
  const r = s.demo(FORM, late)
  assert.ok(r.ok)
  const db = tenantDb(s.platform, r.ok ? r.tenant.id : 0)!
  assert.equal((db.prepare("SELECT COUNT(*) AS n FROM bookings WHERE date = '2030-03-10'").get() as { n: number }).n, 4)
})

const tenant = { id: 1, name: 'Alfa', slug: 'alfa', timezone: TZ, status: TenantStatus.active, createdAt: 1, suspendedAt: null, deletedAt: null, activeUsers: 1 }

async function panel(tenants: object[], deleted: object[]) {
  const react = reactFakes()
  const { TenantsPanel } = await load('src/components/platform/tenants-panel.tsx', ['TenantsPanel'], fakes(react.fakes))
  return react.mount<any>(() => expand(TenantsPanel({ tenants, deleted, defaultTimezone: TZ })))
}
const byId = (view: unknown, id: string) => all(view, (e: Element) => e.props['data-testid'] === id)

test('the option is offered only on the empty list of a platform that never had a restaurant', async () => {
  const empty = await panel([], [])
  assert.equal(text(byId(empty.current, 'demo-load')), 'Load demonstration data')
  assert.equal(byId((await panel([tenant], [])).current, 'demo-load').length, 0)
  assert.equal(byId((await panel([], [{ ...tenant, deletedAt: 2 }])).current, 'demo-load').length, 0)
})

test('the dialog asks for the email and password and sends the confirmation only on submit', async () => {
  const react = reactFakes()
  const calls: unknown[] = []
  const { DemoDialog } = await load(
    'src/components/platform/demo-dialog.tsx',
    ['DemoDialog'],
    fakes({ ...react.fakes, useModalFocus: () => () => {}, FormField: (p: { children: unknown }) => p.children, getTenants: async () => ({}), createDemoDataFn: async (a: { data: unknown }) => (calls.push(a.data), { ok: true, tenant: { name: 'Restaurante de demostración' } }) }),
  )
  ;(globalThis as any).document ??= { activeElement: null, addEventListener() {}, removeEventListener() {} }
  const view = react.mount<any>(() => expand(DemoDialog({ onClose: () => {}, onLoaded: () => {}, onList: () => {} })))
  assert.deepEqual(all(view.current, (e) => e.type === 'input').map((e) => [e.props.name, e.props.type, e.props.value]), [['adminEmail', 'email', ''], ['adminPassword', 'password', '']])
  assert.equal(all(view.current, (e) => e.type === 'form')[0].props.method, 'post')
  assert.deepEqual(calls, [])
  all(view.current, (e) => e.type === 'input').forEach((e, i) => e.props.onChange({ target: { value: [FORM.adminEmail, FORM.adminPassword][i] } }))
  await all(view.current, (e) => e.type === 'form')[0].props.onSubmit({ preventDefault() {} })
  assert.deepEqual(calls, [FORM])
})

test('it loads on every day of the week', () => {
  for (let day = 0; day < 7; day++) {
    const r = setup().demo(FORM, NOW + day * 86_400_000)
    assert.ok(r.ok, `weekday offset ${day}`)
  }
})

test('a leftover database file of the demo restaurant is named in the refusal and left as it was', () => {
  const s = setup()
  const file = join(s.cfg.tenantsDir, 'restaurante-de-demostracion.db')
  mkdirSync(s.cfg.tenantsDir, { recursive: true })
  writeFileSync(file, 'data of an earlier installation')
  for (const end of ['-wal', '-shm']) writeFileSync(file + end, `${end} of an earlier installation`)
  const r = s.demo()
  assert.ok(!r.ok && !r.fields, 'a general message: the dialog has no identifier field')
  if (r.ok) return
  // Its write-ahead files go with it: moved alone, the .db can lose what is still in them.
  for (const lang of ['es', 'en'] as const) {
    for (const name of [/restaurante-de-demostracion\.db /, /restaurante-de-demostracion\.db-wal/, /restaurante-de-demostracion\.db-shm/]) assert.match(tr(lang, r.error), name)
    // A renamed .db no longer matches the name of its -wal.
    assert.doesNotMatch(tr(lang, r.error), /rename|nombre/i)
  }
  assert.equal(s.count(), 0)
  assert.deepEqual(s.files(), ['restaurante-de-demostracion.db'])
  assert.equal(readFileSync(file, 'utf8'), 'data of an earlier installation')
  for (const end of ['-wal', '-shm']) assert.equal(readFileSync(file + end, 'utf8'), `${end} of an earlier installation`)
})

// Answers one of the load's own checks with what makes the server refuse, as a change in its rules would.
test('a refused customer or booking stops the load and leaves nothing behind', () => {
  const prepare = DatabaseSync.prototype.prepare
  // The same parameters, another answer: the phone is always taken, the table is never found.
  for (const [sql, instead, key] of [
    ['SELECT 1 FROM customers WHERE country_code', 'SELECT 1 WHERE ? IS NOT 0 AND ? IS NOT 0 AND ? IS NOT 0', 'error.customer.duplicatePhone'],
    ['SELECT max_pax FROM tables', 'SELECT 1 AS max_pax WHERE ? IS NULL', 'error.table.missing'],
  ] as const) {
    const s = setup()
    const spy = mock.method(DatabaseSync.prototype, 'prepare', function (this: DatabaseSync, asked: string) {
      return prepare.call(this, asked.startsWith(sql) ? instead : asked)
    })
    try {
      assert.throws(() => s.demo(), { message: `Demonstration data refused: ${key}` })
    } finally {
      spy.mock.restore()
    }
    assert.equal(s.count(), 0, key)
    assert.equal(s.platform.prepare('SELECT 1 FROM user_emails').get(), undefined, key)
    assert.deepEqual(readdirSync(s.cfg.tenantsDir), [], key)
    assert.ok(s.demo().ok, `${key}: retry`)
  }
})

// Fails the nth write statement of a load, on either database; returns how many write statements ran and the one that failed.
function failingWrite(nth: number, run: () => void) {
  const prepare = DatabaseSync.prototype.prepare
  let writes = 0
  let failed = ''
  const spy = mock.method(DatabaseSync.prototype, 'prepare', function (this: DatabaseSync, sql: string) {
    if (/^\s*(INSERT|UPDATE|DELETE)/i.test(sql) && ++writes === nth) {
      failed = sql
      throw new Error('disk full')
    }
    return prepare.call(this, sql)
  })
  try {
    run()
  } finally {
    spy.mock.restore()
  }
  return { writes, failed }
}

test('a failure at any write leaves nothing behind and the load can be tried again', () => {
  const probe = setup()
  const total = failingWrite(0, () => assert.ok(probe.demo().ok)).writes
  assert.ok(total > 20, 'restaurant, email, administrator, customers and bookings')
  for (let nth = 1; nth <= total; nth++) {
    const s = setup()
    let loaded = false
    const { failed } = failingWrite(nth, () => {
      try {
        loaded = s.demo().ok
      } catch (err) {
        assert.match((err as Error).message, /disk full/, `write ${nth}`)
      }
    })
    if (loaded) {
      // A booking's bell notification is best effort everywhere (notifications.ts): the load is complete without it.
      assert.match(failed, /INSERT INTO notifications/, `write ${nth} was swallowed`)
      const db = tenantDb(s.platform, 1)!
      assert.deepEqual({ ...db.prepare('SELECT (SELECT COUNT(*) FROM customers) AS c, (SELECT COUNT(*) FROM bookings) AS b').get() }, { c: 8, b: 10 })
      continue
    }
    assert.equal(s.count(), 0, `write ${nth}: restaurant`)
    assert.equal(s.platform.prepare('SELECT 1 FROM user_emails').get(), undefined, `write ${nth}: reserved email`)
    assert.deepEqual(existsSync(s.cfg.tenantsDir) ? readdirSync(s.cfg.tenantsDir) : [], [], `write ${nth}: files`)
    assert.ok(s.demo().ok, `write ${nth}: retry`)
  }
})

test('the restaurant is registered only once its database is complete, so a process that dies midway registers nothing', () => {
  const s = setup()
  let seeded = false
  const r = createTenant(s.platform, { name: 'Alfa', adminEmail: 'alfa@example.com', adminPassword: 'secreto123' }, s.cfg, NOW, () => {
    seeded = true
    assert.ok(s.platform.isTransaction, 'the record is not committed yet')
  })
  assert.ok(r.ok && seeded && !s.platform.isTransaction)
})

test('the server function acts with the platform session cookie and nothing else', async () => {
  const s = setup()
  const g = globalThis as any
  const before = { platform: g.__platform, dir: process.env.TENANTS_DIR }
  g.__platform = s.platform
  process.env.TENANTS_DIR = s.cfg.tenantsDir
  try {
    const { createDemoDataFn } = await import('../src/server/platform-api.ts')
    const call = createDemoDataFn as unknown as (a: { data: unknown }) => Promise<{ ok: boolean }>
    g.__session = undefined
    await assert.rejects(call({ data: FORM }), { message: ERR_UNAUTHENTICATED })
    assert.equal(s.count(), 0)
    g.__session = s.token
    assert.ok((await call({ data: FORM })).ok)
    assert.equal(s.count(), 1)
  } finally {
    g.__platform = before.platform
    g.__session = undefined
    if (before.dir === undefined) delete process.env.TENANTS_DIR
    else process.env.TENANTS_DIR = before.dir
  }
})

// The fake React attaches no refs: give every ref of the tree a focus target before the effects run.
const withRefs = (tree: any, focused: string[]) => {
  for (const e of all(tree, (e) => !!e.props.ref)) e.props.ref.current ??= { focus: () => focused.push(e.props.name ?? e.props['data-testid']) }
  return tree
}

test('the button only opens the dialog, and loading ends with a focused success message', async () => {
  const react = reactFakes()
  const DemoDialog = () => null
  const { TenantsPanel } = await load('src/components/platform/tenants-panel.tsx', ['TenantsPanel'], fakes({ ...react.fakes, DemoDialog, msg }))
  const focused: string[] = []
  const view = react.mount<any>(() => withRefs(expand(TenantsPanel({ tenants: [], deleted: [], defaultTimezone: TZ })), focused))
  const dialog = () => all(view.current, (e) => e.type === DemoDialog)
  assert.equal(dialog().length, 0, 'nothing is asked until the button is pressed')
  byId(view.current, 'demo-load')[0].props.onClick()
  assert.equal(dialog().length, 1)
  assert.equal(byId(view.current, 'demo-loaded').length, 0)
  const { onLoaded, onClose } = dialog()[0].props
  onLoaded('Restaurante de demostración')
  onClose()
  assert.equal(dialog().length, 0)
  const [done] = byId(view.current, 'demo-loaded')
  assert.match(text(done), /Restaurante de demostración/)
  assert.equal(done.props.role, 'status')
  assert.deepEqual(focused, ['demo-loaded'])
})

test('Back, which draws the cached load again, shows the list the dialog read, until a newer load', async () => {
  // One loaded module, as in the app, under a fresh React for each time the screen is drawn.
  let react = reactFakes()
  const hooks = Object.fromEntries(Object.keys(react.fakes).map((name) => [name, (...args: unknown[]) => (react.fakes as any)[name](...args)]))
  const DemoDialog = () => null
  const { TenantsPanel } = await load('src/components/platform/tenants-panel.tsx', ['TenantsPanel'], fakes({ ...hooks, DemoDialog, msg }))
  const empty = () => ({ tenants: [], deleted: [], defaultTimezone: TZ })
  const open = (loaded: object) => {
    react = reactFakes()
    return react.mount<any>(() => withRefs(expand(TenantsPanel(loaded)), []))
  }
  const cached = empty()
  const view = open(cached)
  byId(view.current, 'demo-load')[0].props.onClick()
  all(view.current, (e) => e.type === DemoDialog)[0].props.onList({ ...empty(), tenants: [{ id: 1, slug: 'demo', name: 'Demo', status: 'activo' }] })
  assert.equal(byId(view.current, 'tenants-empty').length, 0)
  assert.equal(byId(open(cached).current, 'tenants-empty').length, 0, 'Back')
  assert.equal(byId(open(empty()).current, 'tenants-empty').length, 1, 'a newer load wins')
})

// `me` is the platform session. The restaurant one, which only tells that the server answers, has nobody signed in.
async function dialog(answer: () => Promise<unknown>, me: () => Promise<unknown> = async () => ({ id: 1 })) {
  const react = reactFakes()
  const keys: ((e: object) => void)[] = []
  ;(globalThis as any).document = { activeElement: null, addEventListener: (_: string, f: any) => keys.push(f), removeEventListener: (_: string, f: any) => keys.splice(keys.indexOf(f), 1) }
  const log = { calls: 0, closed: 0, loaded: [] as string[], invalidated: 0, listed: 0, focused: [] as string[] }
  const { DemoDialog } = await load(
    'src/components/platform/demo-dialog.tsx',
    ['DemoDialog'],
    fakes({
      ...react.fakes,
      msg,
      useRouter: () => ({ invalidate: async () => void log.invalidated++ }),
      useModalFocus: () => () => {},
      FormField: (p: { children: unknown; name: string; error?: string }) => ({ type: 'field', props: { name: `field-${p.name}`, error: p.error, children: p.children } }),
      createDemoDataFn: () => (log.calls++, answer()),
      getTenants: async () => {
        if (!(await me())) throw new Error(ERR_UNAUTHENTICATED)
        return { tenants: [], deleted: [], defaultTimezone: TZ }
      },
      getPlatformMe: me,
    }),
  )
  const view = react.mount<any>(() => withRefs(expand(DemoDialog({ onClose: () => void log.closed++, onLoaded: (n: string) => void log.loaded.push(n), onList: () => void log.listed++ })), log.focused))
  log.focused.length = 0
  return {
    log,
    submit: () => all(view.current, (e) => e.type === 'form')[0].props.onSubmit({ preventDefault() {} }),
    escape: () => keys.forEach((f) => f({ key: 'Escape', stopPropagation() {} })),
    cancel: () => byId(view.current, 'demo-cancel')[0].props.onClick(),
    backdrop: () => view.current.props.onMouseDown({ target: 1, currentTarget: 1 }),
    type: (value: string) => all(view.current, (e) => e.type === 'input')[0].props.onChange({ target: { value } }),
    confirm: () => byId(view.current, 'demo-confirm')[0],
    fieldErrors: () => all(view.current, (e) => e.type === 'field').map((e) => e.props.error),
    alert: () => text(byId(view.current, 'demo-error')),
  }
}

test('cancel, Escape and the backdrop close the dialog without loading anything', async () => {
  const d = await dialog(async () => assert.fail('not sent'))
  d.cancel()
  d.escape()
  d.backdrop()
  assert.equal(d.log.closed, 3)
  d.type('a')
  d.backdrop()
  assert.equal(d.log.closed, 3, 'a stray click does not throw away what was typed')
  assert.equal(d.log.calls, 0)
})

test('while loading, the dialog stays open and does not send twice', async () => {
  let finish = (_: unknown) => {}
  const pending = new Promise((r) => (finish = r)) // one promise for every call: a second send fails the count instead of hanging
  const d = await dialog(() => pending)
  const first = d.submit()
  assert.equal(d.confirm().props['aria-disabled'], true)
  const second = d.submit()
  d.cancel()
  d.escape()
  d.backdrop()
  assert.deepEqual([d.log.calls, d.log.closed], [1, 0])
  finish({ ok: true, tenant: { name: 'Demo' } })
  await Promise.all([first, second])
  assert.deepEqual([d.log.loaded, d.log.closed, d.log.invalidated, d.log.listed], [['Demo'], 1, 0, 1])
})

test('a load that succeeds is reported and closes the dialog before the list is read again', async () => {
  // The check before the refresh never comes back, as on a connection dropping right then.
  const d = await dialog(async () => ({ ok: true, tenant: { name: 'Demo' } }), () => new Promise(() => {}))
  void d.submit()
  await new Promise((r) => setImmediate(r))
  assert.deepEqual([d.log.loaded, d.log.closed, d.log.invalidated, d.log.listed], [['Demo'], 1, 0, 0])
})

test('field errors are shown on their field, which takes the focus', async () => {
  for (const [fields, shown, focus] of [
    [{ adminEmail: msg('error.email.deletedTenant'), adminPassword: msg('error.email.deletedTenant') }, [true, true], 'adminEmail'],
    [{ adminPassword: msg('error.email.deletedTenant') }, [false, true], 'adminPassword'],
  ] as const) {
    const d = await dialog(async () => ({ ok: false, error: msg('error.tenant.invalid'), fields }))
    await d.submit()
    assert.deepEqual(d.fieldErrors().map(Boolean), shown)
    assert.deepEqual(d.log.focused, [focus])
    assert.equal(d.alert(), '')
    assert.deepEqual([d.log.closed, d.log.loaded], [0, []])
  }
})

test('a refusal or a failed request is announced in the dialog, which stays open', async () => {
  const refused = await dialog(async () => ({ ok: false, error: msg('error.demo.notEmpty') }))
  await refused.submit()
  assert.match(refused.alert(), /restaurants registered already/)
  refused.cancel()
  await new Promise((r) => setImmediate(r))
  assert.deepEqual([refused.log.invalidated, refused.log.listed], [0, 1], 'the list behind is refreshed')
  // A field the dialog does not have (the identifier) must not leave the refusal silent.
  const hidden = await dialog(async () => ({ ok: false, error: msg('error.tenant.invalid'), fields: { slug: msg('error.slug.format') } }))
  await hidden.submit()
  assert.notEqual(hidden.alert(), '')
  const failed = await dialog(async () => Promise.reject(new Error('network')))
  await failed.submit()
  assert.equal(failed.alert(), tr('en', msg('settings.failed')))
  assert.equal(failed.confirm().props['aria-disabled'], false, 'it can be tried again')
  assert.equal(failed.log.closed, 0)
  failed.escape()
  await new Promise((r) => setImmediate(r))
  assert.deepEqual([failed.log.invalidated, failed.log.listed], [0, 1], 'the response may be lost after the restaurant was created')
})

test('with no server the dialog stays and the page is not reloaded; with the session gone it is, which goes to sign-in', async () => {
  const lost = async () => Promise.reject(new Error('network'))
  const offline = await dialog(lost, lost)
  await offline.submit()
  assert.deepEqual([offline.log.invalidated, offline.log.listed], [0, 0], 'refreshing would put the error page in place of the dialog')
  assert.equal(offline.alert(), tr('en', msg('settings.failed')))
  assert.equal(offline.confirm().props['aria-disabled'], false)
  assert.deepEqual([offline.log.closed, offline.log.loaded], [0, []])
  // The server answers (no restaurant session): the refresh runs the route guard, which redirects.
  const expired = await dialog(lost, async () => null)
  await expired.submit()
  assert.deepEqual([expired.log.invalidated, expired.log.listed], [1, 0])
})

test('once the connection is back, the same dialog loads the data', async () => {
  let online = false
  const answer = async () => (online ? { ok: true, tenant: { name: 'Demo' } } : Promise.reject(new Error('network')))
  const d = await dialog(answer, async () => (online ? { id: 1 } : Promise.reject(new Error('network'))))
  await d.submit()
  online = true
  await d.submit()
  assert.deepEqual([d.log.calls, d.log.loaded, d.log.closed, d.log.invalidated, d.log.listed], [2, ['Demo'], 1, 0, 1])
  assert.equal(d.alert(), '')
})

test('closing the dialog with an ended session goes to sign-in', async () => {
  let ended = false
  const d = await dialog(async () => ({ ok: false, error: msg('error.demo.notEmpty') }), async () => (ended ? null : { id: 1 }))
  await d.submit()
  assert.deepEqual([d.log.invalidated, d.log.listed], [0, 0])
  ended = true
  d.cancel()
  await new Promise((r) => setImmediate(r))
  assert.deepEqual([d.log.closed, d.log.invalidated, d.log.listed], [1, 1, 0], 'no list is handed over: the guard is run')
})

// The other half of the refresh above: what an ended session gets from the server and from the guard of the /platform screens.
test('with an ended session nothing is created and the refresh goes to sign-in', async () => {
  const s = setup()
  const ended = createPlatformToken(1, Date.now() - (SESSION_TTL_SECONDS + 60) * 1000)
  assert.throws(() => s.demo(FORM, NOW, ended), { message: ERR_UNAUTHENTICATED })
  assert.equal(s.count(), 0)
  const g = globalThis as any
  const before = g.__platform
  g.__platform = s.platform
  g.__session = ended
  try {
    const { getPlatformMe } = await import('../src/server/platform-api.ts')
    const { Route } = await load(
      'src/routes/_platform.tsx',
      ['Route'],
      fakes({ createFileRoute: () => (options: unknown) => options, redirect: (to: object) => to, getPlatformMe }),
    )
    await assert.rejects(Route.beforeLoad(), { to: '/platform/login' })
    g.__session = s.token
    assert.equal((await Route.beforeLoad()).admin.email, 'root@example.com')
  } finally {
    g.__platform = before
    g.__session = undefined
  }
})

test('the dialog focuses the email, keeps Tab inside and gives the focus back to the opener', async () => {
  const react = reactFakes()
  const controls = new Map<string, { name: string; focus: () => void }>()
  const doc = { activeElement: null as unknown, addEventListener() {}, removeEventListener() {} }
  ;(globalThis as any).document = doc
  const control = (name: string) => controls.get(name) ?? controls.set(name, { name, focus: () => void (doc.activeElement = controls.get(name)) }).get(name)!
  const nameOf = (e: Element) => e.props.name ?? e.props['data-testid']
  const { DemoDialog } = await load('src/components/platform/demo-dialog.tsx', ['DemoDialog'], fakes({ ...react.fakes, useModalFocus: () => () => {}, FormField: (p: { children: unknown }) => p.children }))
  const box = Object.assign(control('demo-dialog'), {
    querySelectorAll: () => all(view.current, (e) => e.type === 'input' || e.type === 'button').map((e) => control(nameOf(e))),
  })
  control('demo-load').focus() // the opener
  const view: { current: unknown; unmount: () => void } = react.mount<any>(() => {
    const tree = expand(DemoDialog({ onClose: () => {}, onLoaded: () => {} }))
    for (const e of all(tree, (e) => !!e.props.ref)) e.props.ref.current = control(nameOf(e))
    return tree
  })
  const focused = () => (doc.activeElement as { name: string }).name
  assert.equal(focused(), 'adminEmail')
  const tab = (from: string, shiftKey = false) => {
    control(from).focus()
    let trapped = false
    all(view.current, (e) => e.props['data-testid'] === 'demo-dialog')[0].props.onKeyDown({ key: 'Tab', shiftKey, preventDefault: () => (trapped = true) })
    return [trapped, focused()]
  }
  assert.deepEqual(tab('demo-confirm'), [true, 'adminEmail'], 'Tab on the last control wraps to the first')
  assert.deepEqual(tab('adminEmail', true), [true, 'demo-confirm'], 'Shift+Tab on the first wraps to the last')
  assert.deepEqual(tab(box.name, true), [true, 'demo-confirm'], 'Shift+Tab on the dialog itself stays inside')
  assert.deepEqual(tab('adminPassword'), [false, 'adminPassword'], 'in between the browser moves it')
  assert.deepEqual(tab('adminPassword', true), [false, 'adminPassword'])
  view.unmount()
  assert.equal(focused(), 'demo-load')
})

test('with the real focus hook, a lost focus and a Tab from outside go back to the email', async () => {
  const react = reactFakes()
  const controls = new Map<string, { name: string; focus: () => void; contains?: (e: unknown) => boolean }>()
  const keys: ((e: object) => void)[] = []
  const doc = { activeElement: null as unknown, body: {}, addEventListener: (_: string, f: (e: object) => void) => keys.push(f), removeEventListener() {} }
  ;(globalThis as any).document = doc
  const control = (name: string) => controls.get(name) ?? controls.set(name, { name, focus: () => void (doc.activeElement = controls.get(name)) }).get(name)!
  const inside = ['demo-dialog', 'adminEmail', 'adminPassword', 'demo-cancel', 'demo-confirm']
  control('demo-dialog').contains = (e) => inside.some((name) => control(name) === e)
  const { DemoDialog } = await load('src/components/platform/demo-dialog.tsx', ['DemoDialog'], fakes({ ...react.fakes, FormField: (p: { children: unknown }) => p.children }))
  const view = react.mount<any>(() => {
    const tree = expand(DemoDialog({ onClose: () => {}, onLoaded: () => {} }))
    for (const e of all(tree, (e) => !!e.props.ref)) e.props.ref.current = control(e.props.name ?? e.props['data-testid'])
    return tree
  })
  const tab = () => {
    let prevented = false
    keys.forEach((f) => f({ key: 'Tab', preventDefault: () => (prevented = true) }))
    return prevented
  }
  doc.activeElement = doc.body // what was focused left the screen
  all(view.current, (e) => e.type === 'input')[0].props.onChange({ target: { value: 'a' } }) // renders
  await new Promise((resolve) => setTimeout(resolve)) // the hook looks one tick later
  assert.equal(doc.activeElement, control('adminEmail'))
  doc.activeElement = control('demo-load')
  assert.equal(tab(), true)
  assert.equal(doc.activeElement, control('adminEmail'))
  doc.activeElement = control('adminPassword')
  assert.equal(tab(), false)
})

test('a connection lost just after the server answered leaves the dialog in place, without the error page', async () => {
  const lost = async () => Promise.reject(new Error('network'))
  const refused = await dialog(async () => ({ ok: false, error: msg('error.demo.notEmpty') }), lost)
  await refused.submit()
  assert.deepEqual([refused.log.invalidated, refused.log.listed], [0, 0])
  assert.match(refused.alert(), /restaurants registered already/)
  const done = await dialog(async () => ({ ok: true, tenant: { name: 'Demo' } }), lost)
  await done.submit()
  assert.deepEqual([done.log.invalidated, done.log.listed, done.log.loaded, done.log.closed], [0, 0, ['Demo'], 1])
})

test('a dialog that stays open reads no list until it closes, so a dropped connection cannot take its place', async () => {
  for (const answer of [async () => ({ ok: false, error: msg('error.tenant.invalid') }), async () => Promise.reject(new TypeError('Failed to fetch'))]) {
    const d = await dialog(answer)
    await d.submit()
    assert.deepEqual([d.log.invalidated, d.log.listed, d.log.closed], [0, 0, 0])
    d.cancel()
    await new Promise((r) => setImmediate(r))
    assert.deepEqual([d.log.invalidated, d.log.listed, d.log.closed], [0, 1, 1])
  }
})

test('the owed list is read however the dialog is closed, and not with the server gone or with nothing sent', async () => {
  const refusal = async () => ({ ok: false, error: msg('error.tenant.invalid') })
  const settled = () => new Promise((r) => setImmediate(r))
  for (const how of ['cancel', 'escape', 'backdrop'] as const) {
    const sent = await dialog(refusal)
    await sent.submit()
    sent[how]()
    await settled()
    assert.deepEqual([sent.log.invalidated, sent.log.listed, sent.log.closed], [0, 1, 1], how)

    const untouched = await dialog(refusal)
    untouched[how]()
    await settled()
    assert.deepEqual([untouched.log.invalidated, untouched.log.listed, untouched.log.closed], [0, 0, 1], how)

    let up = true
    const gone = await dialog(refusal, async () => (up ? { id: 1 } : Promise.reject(new Error('network'))))
    await gone.submit()
    up = false
    gone[how]()
    await settled()
    assert.deepEqual([gone.log.invalidated, gone.log.listed, gone.log.closed], [0, 0, 1], how)
  }
})

test('a session found ended after a refusal goes to sign-in without waiting for the dialog to close', async () => {
  const d = await dialog(async () => Promise.reject(new TypeError('Failed to fetch')), async () => null)
  await d.submit()
  assert.deepEqual([d.log.invalidated, d.log.listed, d.log.closed], [1, 0, 0])
})

test('a dialog opened again while the server is asked keeps the list owed until it closes', async () => {
  for (const loads of [true, false]) {
    let react = reactFakes()
    const hooks = Object.fromEntries(Object.keys(react.fakes).map((name) => [name, (...args: unknown[]) => (react.fakes as any)[name](...args)]))
    ;(globalThis as any).document = { activeElement: null, addEventListener() {}, removeEventListener() {} }
    let answer = () => {}
    let refreshed = 0
    const { DemoDialog } = await load(
      'src/components/platform/demo-dialog.tsx',
      ['DemoDialog'],
      fakes({
        ...hooks,
        msg,
        useRouter: () => ({ invalidate: async () => void refreshed++ }),
        useModalFocus: () => () => {},
        FormField: (p: { children: unknown }) => p.children,
        createDemoDataFn: async () => (loads ? { ok: true, tenant: { name: 'Demo' } } : { ok: false, error: msg('error.demo.notEmpty') }),
        getTenants: () => new Promise<object>((done) => (answer = () => done({}))),
        getPlatformMe: async () => ({ id: 1 }),
      }),
    )
    const open = () => {
      react = reactFakes()
      return react.mount<any>(() => expand(DemoDialog({ onClose: () => {}, onLoaded: () => {}, onList: () => void refreshed++ })))
    }
    const flush = () => new Promise((r) => setImmediate(r))
    const first = open()
    const sent = all(first.current, (e) => e.type === 'form')[0].props.onSubmit({ preventDefault() {} })
    await flush()
    if (!loads) byId(first.current, 'demo-cancel')[0].props.onClick()
    first.unmount()
    const again = open()
    answer()
    await sent
    await flush()
    assert.equal(refreshed, 0, 'never read under an open dialog')
    byId(again.current, 'demo-cancel')[0].props.onClick()
    again.unmount()
    answer()
    await flush()
    assert.equal(refreshed, 1, 'read once it is closed')
    byId(open().current, 'demo-cancel')[0].props.onClick()
    answer()
    await flush()
    assert.equal(refreshed, 1, 'nothing more is owed')
  }
})

test('no load of the screen is under way below a dialog opened again, and one left out under it changes nothing', async () => {
  let react = reactFakes()
  const hooks = Object.fromEntries(Object.keys(react.fakes).map((name) => [name, (...args: unknown[]) => (react.fakes as any)[name](...args)]))
  ;(globalThis as any).document = { activeElement: null, addEventListener() {}, removeEventListener() {} }
  const flush = () => new Promise((r) => setImmediate(r))
  let loading = 0
  const read: unknown[] = []
  // What the server says to a request for the list: held until the test answers.
  const answers: ((answer: unknown) => void)[] = []
  const { DemoDialog } = await load(
    'src/components/platform/demo-dialog.tsx',
    ['DemoDialog'],
    fakes({
      ...hooks,
      msg,
      useRouter: () => ({ invalidate: () => (loading++, new Promise(() => {})) }), // a load that does not end
      useModalFocus: () => () => {},
      FormField: (p: { children: unknown }) => p.children,
      createDemoDataFn: async () => ({ ok: false, error: msg('error.demo.notEmpty') }),
      getMe: async () => null,
      getTenants: () => new Promise((done, fail) => answers.push((answer) => (answer instanceof Error ? fail(answer) : done(answer)))),
      getPlatformMe: async () => ({ id: 1 }),
    }),
  )
  const open = () => {
    react = reactFakes()
    return react.mount<any>(() => expand(DemoDialog({ onClose: () => {}, onLoaded: () => {}, onList: (list: unknown) => void read.push(list) })))
  }
  const close = async (view: ReturnType<typeof open>) => {
    byId(view.current, 'demo-cancel')[0].props.onClick()
    view.unmount()
    await flush()
  }
  const first = open()
  await all(first.current, (e) => e.type === 'form')[0].props.onSubmit({ preventDefault() {} })
  await close(first)
  const again = open()
  assert.equal(loading, 0, 'its failure would put the error page in the place of the dialog')
  answers[0]({ late: true })
  await flush()
  await close(again)
  // No answer, or a page of something in front of the server: still owed.
  for (const none of [new Error('network'), new Response('<html></html>')]) {
    answers.at(-1)!(none)
    await flush()
    await close(open())
  }
  assert.deepEqual([read, loading, answers.length], [[], 0, 4])
  answers[3]({ fresh: true })
  await flush()
  assert.deepEqual([read, loading], [[{ fresh: true }], 0])
})

test('the list read again after the dialog closes replaces the one on screen, until the screen loads another', async () => {
  const react = reactFakes()
  const DemoDialog = () => null
  const { TenantsPanel } = await load('src/components/platform/tenants-panel.tsx', ['TenantsPanel'], fakes({ ...react.fakes, DemoDialog, msg }))
  let loaded = { tenants: [] as object[], deleted: [], defaultTimezone: TZ }
  const view = react.mount<any>(() => expand(TenantsPanel(loaded)))
  const empty = () => byId(view.current, 'tenants-empty').length
  byId(view.current, 'demo-load')[0].props.onClick()
  const { onList } = all(view.current, (e) => e.type === DemoDialog)[0].props
  onList({ tenants: [tenant], deleted: [], defaultTimezone: TZ })
  assert.equal(empty(), 0)
  loaded = { ...loaded, tenants: [] }
  view.rerender()
  assert.equal(empty(), 1)
  onList({ tenants: [tenant], deleted: [], defaultTimezone: TZ }) // asked before that load
  assert.equal(empty(), 1)
})
