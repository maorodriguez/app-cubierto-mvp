import { test } from 'node:test'
import assert from 'node:assert/strict'
import { all, expand, fakes, i18n, load, reactFakes, render, text, type Element } from './load-component.ts'
import { msg, tr, type Locale } from '../src/i18n/core.ts'

// The events screen: the month grid, the rows, the search box and the form's errors, on the real components.

const event = { id: 7, name: 'Cena', date: '2026-10-25', start: '19:00', end: '21:00', capacity: 40, price: '$5.000', description: null, active: false, version: 1 }

test('the month grid uses short day names and says the date and the number of events of each day', async () => {
  const page = await render(
    'src/components/events/month-calendar.tsx',
    'MonthCalendar',
    { selected: '2026-10-19', today: '2026-10-19', counts: { '2026-10-25': 2 }, onPick: () => {} },
    { msg },
  )
  assert.deepEqual(all(page, (e) => e.type === 'th').map(text), ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'])
  const day = (date: string) => all(page, (e) => e.props['data-testid'] === `day-${date}`)[0].props
  assert.equal(day('2026-10-25')['aria-label'], '10/25/2026, 2 events')
  assert.deepEqual([day('2026-10-19')['aria-current'], day('2026-10-19')['aria-pressed'], day('2026-10-25')['aria-pressed']], ['date', true, false])
})

test('a row labels the capacity, names "Edit" after the event and marks only the inactive ones', async () => {
  const row = async (locale: Locale, active: boolean) => {
    const page = await render('src/components/events/event-list.tsx', 'EventList', { items: [{ ...event, active }], onEdit: () => {} }, { useT: i18n(locale), msg })
    return { lines: all(page, (e) => e.type === 'p').map(text), edit: all(page, (e) => e.type === 'button')[0].props['aria-label'] }
  }
  const es = await row('es', false)
  assert.ok(es.lines.includes('Capacidad: 40 personas') && es.lines.includes('$5.000') && es.lines.includes('Inactivo'))
  assert.equal(es.edit, 'Editar Cena')
  const en = await row('en', true)
  assert.ok(en.lines.includes('Capacity: 40 people') && !en.lines.includes('Active') && !en.lines.includes('Inactive'))
})

test('the search box sends the text after a pause and only an outside change replaces what is typed', async (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] })
  const react = reactFakes()
  const { useSearchText } = await load<any>('src/components/events/use-search-text.ts', ['useSearchText'], { ...react.fakes, useRouter: fakes().useRouter })
  const sent: string[] = []
  let q = ''
  const view = react.mount<any>(() => useSearchText(q, (v: string) => sent.push(v)))
  view.current.type('ci')
  t.mock.timers.tick(300)
  view.current.type('cine ')
  q = 'ci' // the URL gets the earlier text only now, with newer letters already typed
  view.current.type('cine d') // renders, and runs the effect of the new `q`
  assert.equal(view.current.text, 'cine d')
  view.current.type('cine ')
  t.mock.timers.tick(300)
  assert.deepEqual(sent, ['ci', 'cine'])
  assert.equal(view.current.text, 'cine ')
  q = 'gala' // a text from outside: the back button
  view.current.type('cine x')
  assert.equal(view.current.text, 'gala')
  view.current.type('nada')
  view.current.reset() // picking a day also drops the text still waiting
  t.mock.timers.tick(300)
  assert.deepEqual([view.current.text, sent.length], ['', 2])
})

test('the repeated-event error leaves the name once the date or the start changes', async (t) => {
  Object.assign(globalThis, { document: { addEventListener() {}, removeEventListener() {}, activeElement: null } })
  t.after(() => delete (globalThis as { document?: unknown }).document)
  const dup = msg('error.event.duplicate')
  const react = reactFakes()
  const { EventForm } = await load<any>('src/components/events/event-form.tsx', ['EventForm'], {
    ...fakes(),
    ...react.fakes,
    useT: () => ({ t: (k: any) => tr('es', msg(k)), tr: (m: any) => tr('es', m), trFields: (f: any = {}) => Object.fromEntries(Object.entries(f).map(([k, m]: [string, any]) => [k, tr('es', m)])) }),
    Field: () => null, // stays in the tree with its `error`
    createCalendarEvent: async () => ({ ok: false, error: dup, fields: { name: dup } }),
  })
  const view = react.mount<any>(() => expand(EventForm({ date: '2999-01-01', today: '2999-01-01', onClose: () => {}, onSend: () => {}, onSaved: () => {}, onStale: () => {} })))
  const find = (match: (e: Element) => boolean) => all(view.current, match)[0]
  const type = (name: string, value: string) => find((e) => e.props.name === name).props.onChange({ target: { value } })
  const nameError = () => find((e) => e.props.field === 'name').props.error
  for (const [name, value] of [['name', 'Cena'], ['start', '19:00'], ['end', '21:00']]) type(name, value)
  for (const field of ['date', 'start']) {
    await find((e) => e.type === 'form').props.onSubmit({ preventDefault: () => {} })
    assert.match(nameError(), /Ya existe/, field)
    type(field, field === 'date' ? '2999-01-02' : '20:00')
    assert.equal(nameError(), undefined, field)
  }
})

test('a refused save puts the focus on the first wrong field, from the form or from the server', async (t) => {
  const body = {}
  const doc = { addEventListener() {}, removeEventListener() {}, body, activeElement: body as object }
  Object.assign(globalThis, { document: doc })
  t.after(() => delete (globalThis as { document?: unknown }).document)
  const react = reactFakes()
  const { EventForm } = await load<any>('src/components/events/event-form.tsx', ['EventForm'], {
    ...fakes(),
    ...react.fakes,
    useT: () => ({ t: String, tr: String, trFields: (f: object = {}) => ({ ...f }) }),
    Field: () => null,
    createCalendarEvent: async () => answer(),
  })
  let answer = (): object => ({ ok: false, error: 'x', fields: { end: 'x', capacity: 'x' } })
  const view = react.mount<any>(() => expand(EventForm({ date: '2999-01-01', today: '2999-01-01', onClose: () => {}, onSend: () => {}, onSaved: () => {}, onStale: () => {} })))
  const find = (match: (e: Element) => boolean) => all(view.current, match)[0]
  const focused: string[] = []
  // The dialog answers with the controls the form really drew, so a field that loses its `name` or its tag is not found.
  const fields = (tags: string) => all(view.current, (e) => tags.split(', ').includes(e.type as string)).map((e) => ({ name: e.props.name, focus: () => focused.push(e.props.name) }))
  // The first control the form marks as wrong: the one inside the first field drawn with an error.
  const marked = (selector: string) => {
    assert.equal(selector, '[aria-invalid="true"]')
    const wrong = all(view.current, (e) => e.props.field !== undefined && !!e.props.error)[0]
    const name = wrong && all(wrong.props.children, (e) => !!e.props.name)[0].props.name
    return name ? { focus: () => focused.push(name) } : null
  }
  find((e) => e.props.role === 'dialog').props.ref.current = { contains: () => true, querySelectorAll: fields, querySelector: marked }
  const submit = () => find((e) => e.type === 'form').props.onSubmit({ preventDefault: () => {} })
  const type = (name: string, value: string) => find((e) => e.props.name === name).props.onChange({ target: { value } })

  await submit()
  await submit() // the same errors again still move the focus
  assert.deepEqual(focused, ['name', 'name'])
  type('name', 'Cena')
  await submit()
  assert.equal(focused.at(-1), 'start')
  type('start', '19:00')
  type('end', '21:00')
  await submit() // accepted by the form, refused by the server
  assert.equal(focused.at(-1), 'end')

  const moved = focused.length
  answer = () => ({ ok: false, error: 'x' }) // refused with no field to blame
  await submit()
  answer = () => {
    throw new Error('Failed to fetch')
  }
  await submit()
  assert.equal(focused.length, moved)
  type('description', 'x'.repeat(1001)) // the textarea counts too
  await submit()
  assert.equal(focused.at(-1), 'description')

  // Submitted with Enter from inside a field, and nothing done since: refused at once or by a slow server, the focus still moves.
  const form = () => find((e) => e.type === 'form').props
  const field = { tagName: 'INPUT' }
  doc.activeElement = field
  let reply = () => {}
  const slow = () => new Promise<object>((resolve) => (reply = () => resolve({ ok: false, error: 'x', fields: { end: 'x' } })))
  const count = focused.length
  await submit() // the form refuses the long description
  assert.deepEqual(focused.slice(count), ['description'], 'Enter from a field, refused at once')
  type('description', '')
  // What the user does while the server answers, and whether the focus still moves afterwards.
  const meanwhile: [string, () => void, number][] = [
    ['nothing', () => {}, 1],
    ['a button takes the focus or a key', () => (form().onFocus?.({ target: { tagName: 'BUTTON' } }), form().onKeyDown?.({ key: ' ', target: { tagName: 'BUTTON' } })), 1],
    ['Enter again', () => form().onKeyDown?.({ key: 'Enter', target: field }), 1],
    ['typing', () => type('description', 'Traer velas'), 0],
    ['moving to another field', () => form().onFocus?.({ target: { tagName: 'TEXTAREA' } }), 0],
    ['a key in a time field, not yet a value', () => form().onKeyDown?.({ key: '9', target: field }), 0],
    ['nothing, on the next save', () => {}, 1],
  ]
  answer = slow
  for (const [what, act, moves] of meanwhile) {
    const before = focused.length
    const saved = submit()
    act()
    reply()
    await saved
    assert.equal(focused.length - before, moves, what)
  }
})

// The event form over a server that refuses with `fields`, with the focus recorded by field name.
async function refusingForm(t: { after: (run: () => void) => void }, answer: () => Promise<object>) {
  Object.assign(globalThis, { document: { addEventListener() {}, removeEventListener() {}, activeElement: null } })
  t.after(() => delete (globalThis as { document?: unknown }).document)
  const react = reactFakes()
  const { EventForm } = await load<any>('src/components/events/event-form.tsx', ['EventForm'], {
    ...fakes(),
    ...react.fakes,
    useT: () => ({ t: String, tr: String, trFields: (f: object = {}) => ({ ...f }) }),
    Field: () => null,
    createCalendarEvent: () => answer(),
  })
  const view = react.mount<any>(() => expand(EventForm({ date: '2999-01-01', today: '2999-01-01', onClose: () => {}, onSend: () => {}, onSaved: () => {}, onStale: () => {} })))
  const find = (match: (e: Element) => boolean) => all(view.current, match)[0]
  const focused: string[] = []
  find((e) => e.props.role === 'dialog').props.ref.current = {
    contains: () => true,
    querySelectorAll: () => all(view.current, (e) => e.type === 'input' || e.type === 'textarea').map((e) => ({ name: e.props.name, focus: () => focused.push(e.props.name) })),
    querySelector: () => {
      const wrong = all(view.current, (e) => e.props.field !== undefined && !!e.props.error)[0]
      return wrong ? { focus: () => focused.push(wrong.props.field) } : null
    },
  }
  return {
    find,
    focused,
    submit: (): Promise<void> => find((e) => e.type === 'form').props.onSubmit({ preventDefault: () => {} }),
    type: (name: string, value: string) => find((e) => e.props.name === name).props.onChange({ target: { value } }),
  }
}

test('a slow refused save leaves the focus on "Cancelar" or "X"; the save button does not count', async (t) => {
  let reply = () => {}
  const form = await refusingForm(t, () => new Promise((resolve) => (reply = () => resolve({ ok: false, error: 'x', fields: { name: 'x' } }))))
  for (const [name, value] of [['name', 'Cena'], ['start', '19:00'], ['end', '21:00']]) form.type(name, value)
  const button = (label: string) => form.find((e) => e.type === 'button' && (e.props['aria-label'] === label || [e.props.children].flat().includes(label)))
  const onForm = form.find((e) => e.type === 'form').props.onFocus
  for (const [what, reach, moves] of [
    ['Cancelar', () => (button('common.cancel'), onForm({ target: { tagName: 'BUTTON', type: 'button' } })), 0],
    ['X, outside the form', () => button('common.close').props.onFocus?.({ target: { tagName: 'BUTTON', type: 'button' } }), 0],
    ['the save button', () => onForm({ target: { tagName: 'BUTTON', type: 'submit' } }), 1],
  ] as const) {
    const before = form.focused.length
    const saved = form.submit()
    reach()
    reply()
    await saved
    assert.equal(form.focused.length - before, moves, what)
  }
})

test('a second refusal goes to the first field still marked wrong, not the first one of this refusal', async (t) => {
  const form = await refusingForm(t, async () => ({ ok: false, error: 'x', fields: { name: 'x' } }))
  for (const [name, value] of [['name', 'Cena'], ['start', '19:00'], ['end', '21:00']]) form.type(name, value)
  await form.submit() // the server marks the name
  form.type('capacity', 'abc') // the name is not touched: it stays marked
  await form.submit()
  assert.deepEqual(form.focused, ['name', 'name'])
})

test('leaving a box does not pull the focus to the dialog: the box clicked or tabbed to gets it', async (t) => {
  const body = {}
  const doc = { addEventListener() {}, removeEventListener() {}, body, activeElement: body as object }
  Object.assign(globalThis, { document: doc })
  t.after(() => delete (globalThis as { document?: unknown }).document)
  const react = reactFakes()
  const { EventForm } = await load<any>('src/components/events/event-form.tsx', ['EventForm'], { ...fakes(), ...react.fakes, Field: () => null })
  const view = react.mount<any>(() => expand(EventForm({ date: '2999-01-01', today: '2999-01-01', onClose: () => {}, onSend: () => {}, onSaved: () => {}, onStale: () => {} })))
  const find = (match: (e: Element) => boolean) => all(view.current, match)[0]
  let pulled = 0
  const dialog = { contains: (e: unknown) => e !== body, focus: () => (pulled++, (doc.activeElement = dialog)) }
  find((e) => e.props.role === 'dialog').props.ref.current = dialog

  const stolen: string[] = []
  for (const name of ['name', 'date', 'start', 'end', 'capacity', 'price', 'description']) {
    const before = pulled
    const next = {}
    doc.activeElement = body // a browser drops the old box first, and focuses the next one only if nothing else took the focus meanwhile
    find((e) => e.props.name === name).props.onBlur()
    await null // and runs queued microtasks in between, so a check put off that little still comes too early
    if (pulled === before) doc.activeElement = next
    await new Promise((resolve) => setTimeout(resolve))
    if (doc.activeElement !== next) stolen.push(name)
  }
  assert.deepEqual(stolen, [], 'boxes whose leaving sent the focus to the dialog')
})

test('the focused save button is disabled while saving: the focus goes back to the dialog', async (t) => {
  let reply = () => {}
  const form = await refusingForm(t, () => new Promise((resolve) => (reply = () => resolve({ ok: false, error: 'x' }))))
  for (const [name, value] of [['name', 'Cena'], ['start', '19:00'], ['end', '21:00']]) form.type(name, value)
  let pulled = 0
  form.find((e) => e.props.role === 'dialog').props.ref.current.focus = () => pulled++
  Object.assign(document, { activeElement: { disabled: true } }) // the button, as the browser still reports it at that render
  const saved = form.submit()
  assert.equal(pulled, 1)
  reply()
  await saved
})
