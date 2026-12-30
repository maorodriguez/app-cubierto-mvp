import { test } from 'node:test'
import assert from 'node:assert/strict'
import { registerHooks } from 'node:module'
import { load, find, reactFakes, type Element } from './load-component.ts'
import { msg } from '../src/i18n/core.ts'
import { stampVersion } from '../src/lib/config-version.ts'
import { ScheduleKind } from '../src/lib/stored-values.ts'

// Node picks the router's server build; these tests need the one the browser runs.
registerHooks({
  resolve: (spec, ctx, next) => next(spec, spec === '@tanstack/router-core/isServer' ? { ...ctx, conditions: ['browser', ...ctx.conditions] } : ctx),
})
// The little of a window its scroll handling reaches for.
Object.assign(globalThis, { self: globalThis, scrollTo: () => {}, document: { getElementById: () => null, querySelector: () => null } })

const testId = (page: unknown, id: string) => find(page, (e) => e.props['data-testid'] === id)!
const locked = (page: unknown, id: string) => !!(testId(page, id).props.disabled || testId(page, id).props['aria-readonly'])
const stamp = (at: number) => ({ at, by: 'ana@example.com' })
const turnover = (rotationMinutes: number, maxAdvanceDays: number | null, at: number) => ({
  rules: { rotationMinutes, anticipationMinutes: 90, maxAdvanceDays },
  stamps: { rotationMinutes: stamp(at) },
})

// Mounts one editor with fake server functions and the given router. `update` hands it new props.
async function editor(file: string, name: string, initial: object, server: Record<string, unknown>, router: unknown) {
  const react = reactFakes()
  let props: any = { timezone: 'America/Lima', ...initial }
  const mod = await load<any>(`src/components/config/${file}.tsx`, [name], {
    ...react.fakes,
    ...server,
    msg,
    useT: () => ({ t: String, tr: String, trFields: (fields: object = {}) => fields, weekday: String, fmt: { date: String } }),
    useRouter: () => router,
  })
  const view = react.mount<Element>(() => mod[name](props))
  return {
    page: () => view.current,
    update: (next: object) => {
      props = { ...props, ...next }
      view.rerender()
    },
    submit: (): Promise<void> => find(view.current, (e) => e.type === 'form')!.props.onSubmit({ preventDefault() {} }),
  }
}

const formOf = (page: unknown) => find(page, (e) => e.type === 'form')!.props
// Focus and blur of a field, as its form hears them through React.
const leave = (page: unknown, target: object) => formOf(page).onBlur?.({ target, relatedTarget: null, currentTarget: { contains: () => false } })
function focus(page: () => unknown) {
  const target = { tagName: 'INPUT', blur: () => leave(page(), target) }
  formOf(page()).onFocus?.({ target })
  return target
}

// A focused text field as the browser treats it: a key goes in at the caret, and a value set by the app moves the caret to the end.
// Every change the browser makes reaches `onChange`; a controlled field then shows whatever the component renders.
function keyboard(page: () => unknown, id: string) {
  const field = () => testId(page(), id).props
  let shown: string = field().value
  let caret = shown.length
  let focused = true
  const dom = { tagName: 'INPUT', blur: () => ((focused = false), leave(page(), dom)) }
  formOf(page()).onFocus?.({ target: dom })
  // An edit from any source: a key, the clipboard, a drop, undo or an input method.
  const change = (value: string) => {
    if (focused && !field().disabled) field().onChange({ target: { value }, currentTarget: dom })
  }
  const press = (key: string) => {
    if (field().value !== shown) caret = (shown = field().value).length
    const from = key === 'Backspace' ? Math.max(0, caret - 1) : caret
    const insert = key === 'Backspace' ? '' : key
    const next = shown.slice(0, from) + insert + shown.slice(caret)
    change(next)
    if (field().value === next) [shown, caret] = [next, from + insert.length]
  }
  return { press, change, type: (keys: string) => [...keys].forEach(press) }
}

test('turnover editor: a correction that passes through the loaded value is saved as typed, never merged with a newer one', async () => {
  for (const [loaded, first, others, correction, meant] of [
    [null, '1', 3, ['Backspace', '4', '5'], 45],
    [3, '0', 6, ['Backspace', '5'], 35],
  ] as const) {
    const sent: any[] = []
    const form = await editor('rules-editor', 'RulesEditor', turnover(100, loaded, 1), {
      // Like the real one: refused when the version sent is not the stored one.
      saveRules: async ({ data }: any) => (sent.push(data), data.seen === stampVersion({ rotationMinutes: stamp(2) }) ? { ok: true, changes: 1 } : { ok: false, stale: true, error: msg('error.config.changed') }),
    }, { invalidate: async () => {} })
    const keys = keyboard(form.page, 'max-days')
    keys.type(first)
    form.update(turnover(100, others, 2)) // another administrator stored it; a save in another section brought it in
    correction.forEach(keys.press)
    const typed = testId(form.page(), 'max-days').props.value
    await form.submit()
    assert.deepEqual([typed, sent[0].form.maxAdvanceDays], [String(meant), meant], `loaded ${loaded}, meant ${meant}`)
  }
})

test('turnover editor: keys typed across the end of a save are never appended to the saved value', async () => {
  let answer = (_: object) => {}
  const form = await editor('rules-editor', 'RulesEditor', turnover(100, null, 1), { saveRules: () => new Promise((done) => (answer = done)) }, {
    invalidate: async () => form.update(turnover(90, null, 2)),
  })
  const keys = keyboard(form.page, 'rotation')
  ;['Backspace', 'Backspace', 'Backspace', '9', '0'].forEach(keys.press) // the admin's own value, typed over 100
  const saving = form.submit() // Enter
  keys.type('1')
  answer({ ok: true, changes: 1 })
  await saving
  keys.type('234')
  const value = testId(form.page(), 'rotation').props.value
  // All or nothing: every key typed after Enter replaces the saved value, or none is kept and the editor says so.
  const sign = () => find(form.page(), (e) => e.props['data-testid'] === 'dropped-rules')
  assert.ok(value === '1234' || (value === '90' && sign()), `rotation shows ${value}${sign() ? '' : ', with no sign of discarded keys'}`)

  // Enter on its own drops nothing: the field keeps the focus.
  const back = keyboard(form.page, 'rotation') // the admin is in the field again
  const again = form.submit()
  answer({ ok: true, changes: 1 })
  await again
  back.type('5')
  assert.deepEqual([testId(form.page(), 'rotation').props.value, sign()], [`${value}5`, undefined])
})

const notice = (page: unknown) => find(page, (e) => e.props['data-testid'] === 'dropped-rules')

test('turnover editor: every edit tried during a save is discarded and said, whatever its source', async () => {
  for (const [name, result] of [
    ['typing', '1234'],
    ['Ctrl or Cmd+Backspace', ''],
    ['Ctrl or Cmd+Delete', '9'],
    ['undo', '5'],
    ['paste', '345'],
    ['cut', ''],
    ['drop', '4530'],
    ['autofill or an input method', '77'],
  ] as const) {
    for (const id of ['rotation', 'anticipation', 'max-days']) {
      let answer = (_: object) => {}
      const form = await editor('rules-editor', 'RulesEditor', turnover(100, 30, 1), { saveRules: () => new Promise((done) => (answer = done)) }, {
        invalidate: async () => form.update(turnover(100, 30, 2)),
      })
      const value = () => testId(form.page(), id).props.value
      const keys = keyboard(form.page, id)
      const sent = value()
      const saving = form.submit() // Enter
      keys.change(result)
      answer({ ok: true, changes: 1 })
      await saving
      keys.type('45') // meant to replace what is there
      assert.deepEqual([value(), !!notice(form.page())], [sent, true], `${name} on ${id}`)
      // Another administrator's values refill the form: the notice was about the ones before.
      leave(form.page(), {})
      form.update(turnover(120, 6, 3))
      assert.equal(notice(form.page()), undefined, `${name} on ${id}`)
    }
  }
})

test('turnover editor: the discard notice comes into view, and the next edit or save takes it away', async () => {
  let answer = (_: object) => {}
  const form = await editor('rules-editor', 'RulesEditor', turnover(100, null, 1), { saveRules: () => new Promise((done) => (answer = done)) }, { invalidate: async () => {} })
  const discard = async () => {
    const saving = form.submit()
    keyboard(form.page, 'rotation').type('1')
    answer({ ok: true, changes: 1 })
    await saving
    assert.ok(notice(form.page()))
  }
  await discard()
  let shown = 0
  // Not with scrollIntoView, which would move the place Tab goes on from to the notice, past the rest of the form.
  const real = { requestAnimationFrame: globalThis.requestAnimationFrame, scrollBy: globalThis.scrollBy, innerHeight: globalThis.innerHeight }
  try {
    Object.assign(globalThis, { requestAnimationFrame: (run: () => void) => run(), scrollBy: (_: number, by: number) => (shown += by), innerHeight: 800 })
    notice(form.page())!.props.ref({ getBoundingClientRect: () => ({ bottom: 900 }), scrollIntoView: () => assert.fail('scrollIntoView') })
    assert.equal(shown, 196) // clear of the 96 px the bottom bar may take
  } finally {
    Object.assign(globalThis, real)
  }
  keyboard(form.page, 'max-days').type('1')
  assert.equal(notice(form.page()), undefined, 'after an edit')
  await discard()
  const saving = form.submit()
  assert.equal(notice(form.page()), undefined, 'after another save')
  answer({ ok: true, changes: 1 })
  await saving
})

test('weekly schedule editor: the discard notice comes into view, and the next save or newer values take it away', async () => {
  let answer = (_: object) => {}
  const monday = (end: string, at: number) => ({ week: { 1: { open: true, start: '12:00', end } }, stamps: { 1: stamp(at) } })
  const form = await editor('schedule-editor', 'ScheduleEditor', { kind: ScheduleKind.service, title: '', description: '', ...monday('20:00', 1) }, { saveSchedule: () => new Promise((done) => (answer = done)) }, { invalidate: async () => {} })
  const dropped = () => find(form.page(), (e) => e.props['data-testid'] === 'dropped-atencion')
  const discard = async () => {
    const saving = form.submit()
    testId(form.page(), 'end-atencion-1').props.onChange({ target: { value: '23:00' }, currentTarget: { blur() {} } })
    answer({ ok: true, changes: 0 })
    await saving
    assert.ok(dropped())
  }
  await discard()
  let shown = 0
  const real = { requestAnimationFrame: globalThis.requestAnimationFrame, scrollBy: globalThis.scrollBy, innerHeight: globalThis.innerHeight }
  try {
    Object.assign(globalThis, { requestAnimationFrame: (run: () => void) => run(), scrollBy: (_: number, by: number) => (shown += by), innerHeight: 800 })
    dropped()!.props.ref?.({ getBoundingClientRect: () => ({ bottom: 900 }) })
    assert.equal(shown, 196) // clear of the 96 px the bottom bar may take
  } finally {
    Object.assign(globalThis, real)
  }
  const saving = form.submit()
  assert.equal(dropped(), undefined, 'after another save')
  answer({ ok: true, changes: 0 })
  await saving
  await discard()
  form.update(monday('21:00', 2)) // someone else's values
  assert.equal(dropped(), undefined, 'after newer values')
})

test('turnover editor: a reload between focusing a field and the first key does not refill it', async () => {
  for (const [id, loaded, newer, key, typed] of [
    ['max-days', turnover(100, null, 1), turnover(100, 1, 2), 'maxAdvanceDays', '45'],
    ['rotation', turnover(30, null, 1), turnover(40, null, 2), 'rotationMinutes', '0'],
  ] as const) {
    const sent: any[] = []
    const form = await editor('rules-editor', 'RulesEditor', loaded, { saveRules: async ({ data }: any) => (sent.push(data), { ok: false, error: msg('error.config.changed') }) }, { invalidate: async () => {} })
    const before = testId(form.page(), id).props.value
    const keys = keyboard(form.page, id)
    form.update(newer) // another administrator stored it; the reload lands now
    keys.type(typed)
    await form.submit()
    assert.deepEqual([testId(form.page(), id).props.value, sent[0]?.form[key], sent[0]?.seen], [before + typed, Number(before + typed), stampVersion(loaded.stamps)], id)
  }
  // Left without typing, it takes the newer values.
  const form = await editor('rules-editor', 'RulesEditor', turnover(100, null, 1), {}, {})
  const field = focus(form.page)
  form.update(turnover(100, 1, 2))
  assert.equal(testId(form.page(), 'max-days').props.value, '')
  field.blur()
  assert.equal(testId(form.page(), 'max-days').props.value, '1')
})

test('turnover editor: a window that loses the focus keeps the field, and its values, until it returns', async () => {
  const form = await editor('rules-editor', 'RulesEditor', turnover(100, null, 1), {}, {})
  const field = focus(form.page)
  Object.assign((globalThis as any).document, { activeElement: field }) // the blur of a window leaves the element active
  field.blur()
  form.update(turnover(100, 1, 2))
  Object.assign((globalThis as any).document, { activeElement: undefined })
  assert.equal(testId(form.page(), 'max-days').props.value, '')
})

test('turnover editor: after a refused save, what is typed next does not join the values it brought', async () => {
  for (const clickedInto of [false, true]) {
    let answer = (_: object) => {}
    const form = await editor('rules-editor', 'RulesEditor', turnover(100, 30, 1), { saveRules: () => new Promise((done) => (answer = done)) }, {
      invalidate: async () => form.update(turnover(100, 3, 2)),
    })
    let keys = keyboard(form.page, 'max-days')
    const saving = form.submit() // Enter
    if (clickedInto) keys = keyboard(form.page, 'max-days') // or the admin clicks back into it while it saves
    answer({ ok: false, stale: true, error: msg('error.config.changed') })
    await saving
    keys.type('45')
    assert.equal(testId(form.page(), 'max-days').props.value, '3')
  }
})

// The focus goes from one element of the form to another.
function move(page: unknown, from: object, to: object) {
  formOf(page).onBlur?.({ target: from, relatedTarget: to, currentTarget: { contains: () => true } })
  formOf(page).onFocus?.({ target: to })
}
type Page = () => unknown
const saveButton = (page: Page) => {
  const button = { tagName: 'BUTTON', blur: () => leave(page(), button) }
  return button
}
// The three ways to the form's own Save button. Not every browser focuses a clicked button: WebKit leaves the focus on the page.
const REACH_SAVE = {
  'by Tab': (page: Page, field: object, _id: string, button: object) => move(page(), field, button),
  'by a click': (page: Page, field: object, id: string, button: object) => {
    let prevented = false
    testId(page(), id).props.onMouseDown?.({ preventDefault: () => (prevented = true), currentTarget: { focus: () => move(page(), field, button) } })
    if (!prevented) move(page(), field, button)
  },
  'by a click in WebKit': (page: Page, field: object, id: string, button: object) => {
    let prevented = false
    testId(page(), id).props.onMouseDown?.({ preventDefault: () => (prevented = true), currentTarget: { focus: () => move(page(), field, button) } })
    if (!prevented) leave(page(), field)
  },
}

test('turnover and weekly editors: saving from the Save button over waiting newer values is refused, as with Enter', async () => {
  const monday = (end: string, at: number) => ({ week: { 1: { open: true, start: '12:00', end } }, stamps: { 1: stamp(at) } })
  for (const [way, reach] of Object.entries(REACH_SAVE)) {
    for (const [file, name, save, id, button, props, newer, loaded, passing] of [
      ['rules-editor', 'RulesEditor', 'saveRules', 'rotation', 'save-rules', turnover(100, null, 1), turnover(120, null, 2), '100', '1'],
      ['schedule-editor', 'ScheduleEditor', 'saveSchedule', 'end-atencion-1', 'save-atencion', { kind: ScheduleKind.service, title: '', description: '', ...monday('20:00', 1) }, monday('23:30', 2), '20:00', '21:00'],
    ] as const) {
      const sent: any[] = []
      const form = await editor(file, name, props, { [save]: async ({ data }: any) => (sent.push(data), { ok: false, error: msg('error.config.changed') }) }, { invalidate: async () => {} })
      const field = focus(form.page)
      const type = (value: string) => testId(form.page(), id).props.onChange({ target: { value } })
      form.update(newer) // another administrator stored it; the reload lands now
      type(passing)
      type(loaded) // meant: the value as it was
      reach(form.page, field, button, saveButton(form.page))
      await form.submit()
      assert.equal(sent[0].seen, stampVersion(props.stamps), `${file} ${way}`)
    }
  }
})

test('turnover and weekly editors: after a save from the Save button they follow newer values once it does not have the focus', async () => {
  const monday = (end: string, at: number) => ({ week: { 1: { open: true, start: '12:00', end } }, stamps: { 1: stamp(at) } })
  for (const [file, name, save, id, button, props, own, others, typed, last] of [
    ['rules-editor', 'RulesEditor', 'saveRules', 'rotation', 'save-rules', turnover(100, null, 1), turnover(110, null, 2), turnover(120, null, 3), '110', '120'],
    ['schedule-editor', 'ScheduleEditor', 'saveSchedule', 'end-atencion-1', 'save-atencion', { kind: ScheduleKind.service, title: '', description: '', ...monday('20:00', 1) }, monday('21:00', 2), monday('23:00', 3), '21:00', '23:00'],
  ] as const) {
    const form = await editor(file, name, props, { [save]: async () => ({ ok: true, changes: 1 }) }, { invalidate: async () => form.update(own) })
    const field = focus(form.page)
    testId(form.page(), id).props.onChange({ target: { value: typed } })
    const clicked = saveButton(form.page)
    REACH_SAVE['by a click'](form.page, field, button, clicked)
    await form.submit()
    clicked.blur() // the button stays enabled and keeps the focus until the user leaves it
    form.update(others) // another section's save brought it in
    assert.equal(testId(form.page(), id).props.value, last, file)
  }
})

test('turnover editor: its "Guardar" keeps the focus through the save, saved or refused, and does not send twice', async () => {
  for (const answer of [{ ok: true, changes: 1 }, { ok: false, stale: true, error: msg('error.config.changed') }]) {
    let reply = () => {}
    let sent = 0
    let blurred = 0
    const form = await editor('rules-editor', 'RulesEditor', turnover(100, null, 1), { saveRules: () => (sent++, new Promise((done) => (reply = () => done(answer)))) }, {
      invalidate: async () => form.update(turnover(130, null, 2)),
    })
    testId(form.page(), 'rotation').props.onChange({ target: { value: '120' } })
    formOf(form.page()).onFocus({ target: { tagName: 'BUTTON', blur: () => blurred++ } })
    const saving = form.submit()
    const button = testId(form.page(), 'save-rules').props
    assert.equal(button.disabled, undefined) // a disabled button drops the focus
    assert.equal(button['aria-disabled'], true)
    void form.submit() // Enter again; not awaited: a second send would never be answered, and the test would hang
    assert.equal(sent, 1)
    reply()
    await saving
    assert.equal(blurred, 0, String(answer.ok))
  }
})

test('turnover editor: an Enter save keeps the focus when the stored value is the typed one written another way', async () => {
  const form = await editor('rules-editor', 'RulesEditor', turnover(100, null, 1), { saveRules: async () => ({ ok: true, changes: 1 }) }, {
    invalidate: async () => form.update(turnover(100, null, 2)),
  })
  const keys = keyboard(form.page, 'anticipation')
  keys.change('1,5') // stored as 90 minutes, shown as 1.5
  await form.submit()
  keys.type('0')
  assert.equal(testId(form.page(), 'anticipation').props.value, '1.50')
})

test('weekly schedule editor: a save leaves the focus on the field, which stays enabled', async () => {
  const form = await editor('schedule-editor', 'ScheduleEditor', { kind: ScheduleKind.service, title: '', description: '', week: {}, stamps: {} }, { saveSchedule: async () => ({ ok: true, changes: 0 }) }, { invalidate: async () => {} })
  let blurred = 0
  formOf(form.page()).onFocus?.({ target: { tagName: 'INPUT', blur: () => blurred++ } })
  await form.submit()
  assert.equal(blurred, 0)
})

test('turnover editor: moving between the fields of one form keeps holding it', async () => {
  const form = await editor('rules-editor', 'RulesEditor', turnover(100, null, 1), {}, {})
  const field = focus(form.page)
  move(form.page(), field, { tagName: 'INPUT' })
  form.update(turnover(120, null, 2))
  assert.equal(testId(form.page(), 'rotation').props.value, '100')
})

test('turnover editor: copying or selecting during a save is not an edit', async () => {
  let answer = (_: object) => {}
  const form = await editor('rules-editor', 'RulesEditor', turnover(100, null, 1), { saveRules: () => new Promise((done) => (answer = done)) }, { invalidate: async () => {} })
  const keys = keyboard(form.page, 'max-days')
  keys.type('3')
  const saving = form.submit()
  // These change nothing, so the browser fires no change. Whatever the field does listen to must let them through.
  for (const key of ['c', 'a', 'Tab', 'Shift', 'ArrowLeft', 'Enter']) testId(form.page(), 'max-days').props.onKeyDown?.({ key, ctrlKey: true, preventDefault: () => assert.fail(key) })
  testId(form.page(), 'max-days').props.onCopy?.({ preventDefault: () => assert.fail('copy') })
  testId(form.page(), 'max-days').props.onSelect?.({})
  answer({ ok: true, changes: 1 })
  await saving
  keys.type('0')
  assert.deepEqual([testId(form.page(), 'max-days').props.value, notice(form.page())], ['30', undefined])
})

test('schedule and turnover editors: after their own save, with or without changes, they still follow newer values', async () => {
  const monday = (end: string, at: number) => ({ week: { 1: { open: true, start: '12:00', end } }, stamps: { 1: stamp(at) } })
  for (const changes of [1, 0]) {
    const answer = async () => ({ ok: true, changes })
    const week = await editor('schedule-editor', 'ScheduleEditor', { kind: ScheduleKind.service, title: '', description: '', ...monday('20:00', 1) }, { saveSchedule: answer }, { invalidate: async () => {} })
    const end = () => testId(week.page(), 'end-atencion-1').props
    end().onChange({ target: { value: changes ? '21:00' : '20:00' } })
    await week.submit()
    if (changes) week.update(monday('21:00', 2)) // what was saved
    week.update(monday('23:00', 3))
    assert.equal(end().value, '23:00', `weekly schedule, ${changes} changes`)

    const rules = await editor('rules-editor', 'RulesEditor', turnover(100, null, 1), { saveRules: answer }, { invalidate: async () => {} })
    const rotation = () => testId(rules.page(), 'rotation').props
    rotation().onChange({ target: { value: changes ? '110' : '100' } })
    await rules.submit()
    if (changes) rules.update(turnover(110, null, 2))
    rules.update(turnover(120, null, 3))
    assert.equal(rotation().value, '120', `turnover, ${changes} changes`)
  }
})

test('weekly schedule editor: a correction that passes through the loaded time is saved as typed, never merged with a newer one', async () => {
  const monday = (end: string, at: number) => ({ week: { 1: { open: true, start: '12:00', end } }, stamps: { 1: stamp(at) } })
  const sent: any[] = []
  const form = await editor('schedule-editor', 'ScheduleEditor', { kind: ScheduleKind.service, title: '', description: '', ...monday('20:00', 1) }, {
    saveSchedule: async ({ data }: any) => (sent.push(data), data.seen === stampVersion({ 1: stamp(2) }) ? { ok: true, changes: 1 } : { ok: false, stale: true, error: msg('error.config.changed') }),
  }, { invalidate: async () => {} })
  const end = () => testId(form.page(), 'end-atencion-1').props
  focus(form.page)
  // A time field sends the whole time each time one of its two parts is typed.
  const typePart = (part: 0 | 1, digits: string) => end().onChange({ target: { value: end().value.split(':').with(part, digits).join(':') } })
  typePart(0, '21')
  form.update(monday('23:30', 2)) // another administrator stored it; a save in another section brought it in
  typePart(0, '20') // back through the loaded 20:00
  typePart(1, '45')
  const typed = end().value
  await form.submit()
  assert.deepEqual([typed, sent[0].form.days.find((d: any) => d.weekday === 1).end], ['20:45', '20:45'])
})

test('weekly schedule editor: a reload between focusing a time and the first key does not refill it', async () => {
  const monday = (end: string, at: number) => ({ week: { 1: { open: true, start: '12:00', end } }, stamps: { 1: stamp(at) } })
  const form = await editor('schedule-editor', 'ScheduleEditor', { kind: ScheduleKind.service, title: '', description: '', ...monday('20:00', 1) }, {}, {})
  const end = () => testId(form.page(), 'end-atencion-1').props
  focus(form.page)
  form.update(monday('20:30', 2)) // another administrator stored it; the reload lands now
  end().onChange({ target: { value: `21:${end().value.split(':')[1]}` } }) // only the hour is typed: 21:00 is meant
  assert.equal(end().value, '21:00')
  // Left without typing, it takes the newer times.
  const untouched = await editor('schedule-editor', 'ScheduleEditor', { kind: ScheduleKind.service, title: '', description: '', ...monday('20:00', 1) }, {}, {})
  const other = focus(untouched.page)
  untouched.update(monday('20:30', 2))
  assert.equal(testId(untouched.page(), 'end-atencion-1').props.value, '20:00')
  other.blur()
  assert.equal(testId(untouched.page(), 'end-atencion-1').props.value, '20:30')
})

// ---- The real router, the app's router options and the settings route's loader ----

const tick = () => new Promise((done) => setTimeout(done, 5))

// Saves in one editor while the reload is held back, then runs `during`. `release` lets the stored values arrive.
async function saveOnSlowNetwork(section: 'rules' | 'schedule') {
  const { createRouter, createRootRoute, createRoute, createMemoryHistory } = await import('@tanstack/react-router')
  let stored = { rotation: 100, end: '20:00', at: 1 }
  let hold = false
  const held: (() => void)[] = []
  const config = () => ({
    service: { 1: { open: true, start: '12:00', end: stored.end } },
    bookings: {},
    ...turnover(stored.rotation, null, stored.at).rules,
    stamps: { service: { 1: stamp(stored.at) }, bookings: {}, rules: { rotationMinutes: stamp(stored.at) } },
    timezone: 'America/Lima',
  })
  const none = async () => ({ items: [], zones: [] })
  const { Route } = await load<{ Route: any }>('src/routes/_app.settings.tsx', ['Route'], {
    createFileRoute: () => (options: object) => options,
    guard: () => undefined,
    getConfig: async () => {
      const read = config()
      if (hold) await new Promise<void>((done) => held.push(done))
      return read
    },
    getExceptions: none,
    getLimits: none,
    getZoneHours: none,
    getRotationRules: none,
  })
  const { getRouter } = await load<{ getRouter: () => any }>('src/router.tsx', ['getRouter'], { createRouter: (options: object) => options })
  const { routeTree: _tree, scrollRestoration: _scroll, ...appOptions } = getRouter()
  const { component: _component, beforeLoad: _guard, ...routeOptions } = Route
  const root = createRootRoute()
  const history = createMemoryHistory({ initialEntries: ['/settings'] })
  const router = createRouter({
    ...appOptions,
    routeTree: root.addChildren([createRoute({ ...routeOptions, getParentRoute: () => root, path: '/settings' })]),
    history,
    origin: 'http://localhost',
  })
  assert.equal(router.isServer, false)

  const data = () => (router.state.matches.at(-1) as any).loaderData.rules
  const propsOf = (c: any) =>
    section === 'rules'
      ? { rules: c, stamps: c.stamps.rules }
      : { kind: ScheduleKind.service, title: '', description: '', week: c.service, stamps: c.stamps.service }
  let form: Awaited<ReturnType<typeof editor>> | undefined
  const render = () => form?.update(propsOf(data()))
  // React renders what the router commits before the promise of the load settles.
  router.startTransition = async (commit: () => void) => (commit(), render(), true)
  history.subscribe(router.load) // as the app's Transitioner does
  await router.load()

  const save = async ({ data: sent }: any) => {
    stored = { rotation: Number(sent.form.rotationMinutes ?? stored.rotation), end: sent.form.days?.find((d: any) => d.weekday === 1)?.end ?? stored.end, at: 2 }
    hold = true
    return { ok: true, changes: 1 }
  }
  form = await editor(section === 'rules' ? 'rules-editor' : 'schedule-editor', section === 'rules' ? 'RulesEditor' : 'ScheduleEditor', propsOf(data()), { saveRules: save, saveSchedule: save }, router)
  return {
    form,
    jump: () => history.push('/settings#sec-rules'),
    release: async () => {
      hold = false
      held.splice(0).forEach((done) => done())
      for (let i = 0; i < 5; i++) await tick()
      render() // a background reload publishes without a transition
    },
  }
}

for (const [section, editorName, id, saved, later] of [
  ['rules', 'turnover', 'rotation', '121', '177'],
  ['schedule', 'weekly schedule', 'end-atencion-1', '21:00', '23:00'],
] as const) {
  test(`${editorName} editor: a jump link during the reload of a save does not unlock it early and drop what is typed`, async () => {
    for (const jump of [false, true]) {
      const { form, jump: pressLink, release } = await saveOnSlowNetwork(section)
      const value = () => testId(form.page(), id).props.value
      testId(form.page(), id).props.onChange({ target: { value: saved } })
      const saving = form.submit()
      await tick()
      if (jump) pressLink()
      for (let i = 0; i < 5; i++) await tick()
      const lockedInGap = locked(form.page(), id)
      if (!lockedInGap) testId(form.page(), id).props.onChange({ target: { value: later } })
      const inGap = value()
      await release()
      await saving
      assert.deepEqual([lockedInGap, inGap, value(), locked(form.page(), id)], [true, saved, saved, false], jump ? 'with a jump link' : 'without one')
    }
  })
}

test('weekly schedule editor: a refusal that disables the focused field does not leave the form held', async () => {
  const day = (mode: 'open' | 'closed') => (mode === 'open' ? { open: true, start: '09:00', end: '10:00' } : { open: false })
  const values = (monday: 'open' | 'closed', tuesday: 'open' | 'closed', at: number) => ({ week: { 1: day(monday), 2: day(tuesday) }, stamps: { 1: stamp(at) } })
  const form = await editor('schedule-editor', 'ScheduleEditor', { kind: ScheduleKind.service, title: '', description: '', ...values('open', 'closed', 1) }, { saveSchedule: async () => ({ ok: false, stale: true, error: msg('error.config.changed') }) }, {
    invalidate: async () => form.update(values('closed', 'closed', 2)), // someone else closed the day being edited
  })
  // The browser drops the focus of a field that turns disabled without reporting it, and blurring it then does nothing.
  formOf(form.page()).onFocus?.({ target: { tagName: 'INPUT', blur() {} } })
  testId(form.page(), 'end-atencion-1').props.onChange({ target: { value: '11:00' } })
  await form.submit()
  form.update(values('closed', 'open', 3))
  assert.equal(testId(form.page(), 'mode-atencion-2').props.value, 'open')
})
