import { test } from 'node:test'
import assert from 'node:assert/strict'
import { all, find, load, reactFakes, text, useT, type Element } from './load-component.ts'
import { occ, table } from './booking-fixtures.ts'
import type { PlanTable } from '../src/lib/floor-plan.ts'
import { ERR_OCCUPIED } from '../src/server/walk-ins.ts'

const flush = () => new Promise((r) => setImmediate(r))
const block = { id: 1, reason: null, since: 0, endsAt: null }
const taken = { occupation: occ('walkin', 2) }
const GONE = 'That table is no longer available. Choose another one.'
const MAYBE = 'Table A now shows as occupied: the party may already be seated. Check before choosing another one.'
const FAILED = 'The operation could not be completed. Try again.'

async function mountPicker(tables: PlanTable[] = [table('A', 4), table('B', 4)]) {
  const calls: { data: { tableId: string; pax: number }; ok: (r: unknown) => void; fail: () => void }[] = []
  const state = { tables, closed: 0, reloads: 0, seated: [] as unknown[], reload: async () => {}, rerender: () => {} }
  const zones = [{ id: 1, name: 'Salón' }, { id: 2, name: 'Terraza' }]
  const opener = { focused: 0, focus: () => void opener.focused++ }
  const keys = new Set<(e: unknown) => void>()
  ;(globalThis as any).document = { activeElement: opener, addEventListener: (_: string, fn: (e: unknown) => void) => keys.add(fn), removeEventListener: (_: string, fn: (e: unknown) => void) => keys.delete(fn) }
  const react = reactFakes()
  // The first two empty refs are the dialog and its close button: stand-ins for the DOM nodes.
  const node = () => ({ focused: 0, items: [] as unknown[], focus() { this.focused++ }, querySelectorAll() { return this.items } })
  const dom = { dialog: node(), close: node(), modal: undefined as unknown }
  const refs: unknown[] = []
  const useRef = (value: unknown) => {
    const ref = react.fakes.useRef(value) as { current: unknown }
    if (value === null && !refs.includes(ref)) ref.current = [dom.dialog, dom.close][refs.push(ref) - 1]
    return ref
  }
  const { WalkInDialog } = await load('src/components/reservations/walk-in-dialog.tsx', ['WalkInDialog'], {
    ...react.fakes,
    useRef,
    useT,
    useModalFocus: (d: { current: unknown }) => void (dom.modal = d.current),
    seatWalkIn: ({ data }: { data: { tableId: string; pax: number } }) => new Promise((ok, fail) => calls.push({ data, ok, fail: () => fail(new Error('network')) })),
  })
  const view = react.mount<any>(() => {
    const [, bump] = react.fakes.useState(0) as [number, (next: (n: number) => number) => void]
    state.rerender = () => bump((n) => n + 1)
    return WalkInDialog({
      plan: { zones, tables: state.tables },
      refreshPlan: () => (state.reloads++, state.reload()),
      onSeated: (...args: unknown[]) => void state.seated.push(args),
      onClose: () => void state.closed++,
    })
  })
  const byId = (id: string) => find(view.current, (e) => e.props['data-testid'] === id)
  const button = (name: string) => find(view.current, (e) => e.type === 'button' && (e.props['aria-label'] ?? text(e)) === name)!
  const ui = {
    calls,
    state,
    view,
    opener,
    dom,
    button,
    byId,
    value: () => byId('walk-in-table')?.props.value,
    options: () => all(view.current, (e) => e.type === 'option').map((e) => e.props.value).filter(Boolean),
    pax: () => Number(text(byId('walk-in-pax'))),
    alerts: () => all(view.current, (e) => e.props.role === 'alert').map((e) => text(e)),
    choose: (id: string) => byId('walk-in-table')!.props.onChange({ target: { value: id } }),
    submit: () => find(view.current, (e) => e.type === 'form')!.props.onSubmit({ preventDefault() {} }),
    // A press wherever focus is: it reaches the document's listeners, not only the dialog's.
    escape: () => [...keys].forEach((fn) => fn({ key: 'Escape', stopPropagation() {} })),
    // What a live event or a reload of the plan does.
    plan: (id: string, change: Partial<PlanTable>) => {
      state.tables = state.tables.map((t) => (t.id === id ? { ...t, ...change } : t))
      state.rerender()
    },
  }
  return ui
}

test('walk-in picker: only free, unblocked tables that fit, by zone; the minimum and later blocks do not exclude', async () => {
  const ui = await mountPicker([
    table('free', 4),
    { ...table('occupied', 4), ...taken },
    { ...table('blocked', 4), block, blocks: [block] },
    { ...table('later', 4), blocks: [{ ...block, since: Date.now() + 3_600_000 }] },
    table('small', 1),
    { ...table('minimum', 8), minPax: 6, zoneId: 2 },
  ])
  assert.equal(ui.pax(), 2)
  assert.deepEqual(ui.options(), ['free', 'later', 'minimum'])
  const groups = all(ui.view.current, (e) => e.type === 'optgroup')
  assert.deepEqual(groups.map((g) => g.props.label), ['Salón', 'Terraza'])
  for (let i = 0; i < 6; i++) ui.button('More people').props.onClick()
  assert.equal(ui.pax(), 8)
  assert.equal(ui.button('More people').props.disabled, true, 'no table holds more')
})

test('walk-in picker: no table fits, then one is released', async () => {
  const ui = await mountPicker([{ ...table('A', 4), ...taken }])
  assert.equal(text(ui.byId('walk-in-none')), 'No free tables with enough capacity for this group.')
  assert.equal(ui.byId('walk-in-table'), undefined)
  assert.equal(ui.button('Seat').props.disabled, true)
  ui.plan('A', { occupation: null })
  assert.deepEqual(ui.options(), ['A'])
  assert.equal(ui.button('Seat').props.disabled, false)
})

test('walk-in picker: a largest capacity of 1, and no tables at all', async () => {
  const one = await mountPicker([table('A', 1)])
  assert.equal(one.pax(), 1)
  assert.equal(one.button('More people').props.disabled, true)
  const none = await mountPicker([])
  assert.equal(none.pax(), 1)
  assert.equal(none.button('More people').props.disabled, true)
  assert.equal(none.button('Fewer people').props.disabled, true)
  assert.ok(none.byId('walk-in-none'))
  assert.equal(none.button('Seat').props.disabled, true)
})

test('walk-in picker: no table chosen, and a party that stops fitting the chosen one', async () => {
  const ui = await mountPicker([table('A', 2), table('B', 4)])
  await ui.submit()
  assert.equal(ui.calls.length, 0)
  assert.equal(text(ui.byId('walk-in-field-error')), 'Choose a table')
  assert.equal(ui.byId('walk-in-table')!.props['aria-invalid'], true)
  ui.choose('A')
  assert.deepEqual(ui.alerts(), [])
  ui.button('More people').props.onClick()
  assert.equal(ui.value(), '')
  assert.deepEqual(ui.alerts(), [], 'no message for the user\'s own change')
})

test('walk-in picker: while the call runs nothing changes; success seats, closes and returns focus', async () => {
  const ui = await mountPicker()
  ui.choose('A')
  const done = ui.submit()
  void ui.submit()
  assert.deepEqual(ui.calls.map((c) => c.data), [{ tableId: 'A', pax: 2 }])
  ui.escape()
  assert.equal(ui.state.closed, 0)
  for (const name of ['Seat', 'Cancel', 'Close', 'More people', 'Fewer people']) assert.equal(ui.button(name).props.disabled, true, name)
  assert.equal(ui.byId('walk-in-table')!.props.disabled, true)
  ui.plan('A', taken) // the live event of this very seating arrives before the answer
  assert.equal(ui.value(), 'A')
  assert.deepEqual(ui.alerts(), [])
  ui.calls[0].ok({ ok: true, occupation: taken.occupation })
  await done
  assert.deepEqual(ui.state.seated, [['A', taken.occupation]])
  assert.equal(ui.state.closed, 1)
  assert.deepEqual(ui.alerts(), [])
  ui.view.unmount()
  assert.equal(ui.opener.focused, 1)
})

test('walk-in picker: the chosen table is taken or blocked before seating', async () => {
  for (const change of [taken, { block }]) {
    const ui = await mountPicker()
    ui.button('More people').props.onClick()
    ui.choose('A')
    ui.plan('A', change)
    assert.equal(ui.value(), '')
    assert.deepEqual(ui.alerts(), [GONE])
    assert.equal(ui.pax(), 3)
    ui.plan('A', { occupation: null, block: null })
    assert.equal(ui.value(), '', 'a released table does not come back selected')
  }
})

test('walk-in picker: a refusal shows the server message once, and stays alone if the reload fails', async () => {
  for (const reloadFails of [false, true]) {
    const ui = await mountPicker()
    ui.state.reload = async () => {
      if (reloadFails) throw new Error('network')
    }
    ui.choose('A')
    const done = ui.submit()
    ui.calls[0].ok({ ok: false, error: ERR_OCCUPIED })
    await done
    await flush()
    assert.equal(ui.state.reloads, 1)
    assert.equal(ui.value(), 'A')
    if (!reloadFails) {
      ui.plan('A', taken)
      assert.equal(ui.value(), '')
    }
    assert.deepEqual(ui.alerts(), ['The table is already occupied'])
    assert.equal(ui.state.closed, 0)
  }
})

async function lost(reload: 'free' | 'occupied' | 'blocked' | 'fails', live?: 'before') {
  const ui = await mountPicker()
  ui.state.reload = async () => {
    if (reload === 'fails') throw new Error('network')
    if (reload === 'occupied') ui.plan('A', taken)
    if (reload === 'blocked') ui.plan('A', { block })
  }
  ui.choose('A')
  const done = ui.submit()
  if (live === 'before') ui.plan('A', taken)
  ui.calls[0].fail()
  await done
  await flush()
  assert.equal(ui.pax(), 2)
  assert.equal(ui.state.closed, 0)
  return ui
}

test('walk-in picker, no answer: what it says depends on what is known about the table', async () => {
  for (const [reload, message, value] of [['free', FAILED, 'A'], ['occupied', MAYBE, ''], ['blocked', GONE, ''], ['fails', FAILED, 'A']] as const) {
    const ui = await lost(reload)
    assert.deepEqual(ui.alerts(), [message], reload)
    assert.equal(ui.value(), value, reload)
  }
  const before = await lost('free', 'before')
  assert.deepEqual(before.alerts(), [MAYBE])
  assert.equal(before.value(), '')
  const after = await lost('fails')
  after.plan('A', taken)
  assert.deepEqual(after.alerts(), [MAYBE])
  assert.equal(after.value(), '')
  after.choose('B')
  assert.deepEqual(after.alerts(), [])
})

test('walk-in picker, no answer and no reload: a retry refused as occupied says the party may be seated', async () => {
  const ui = await lost('fails')
  const done = ui.submit()
  ui.calls[1].ok({ ok: false, error: ERR_OCCUPIED })
  await done
  await flush()
  assert.deepEqual(ui.alerts(), [MAYBE])
  assert.equal(ui.value(), '')
})

test('walk-in picker: a named modal dialog that takes focus on its first control and keeps it inside', async () => {
  const ui = await mountPicker()
  const form = find(ui.view.current, (e) => e.type === 'form')!
  assert.deepEqual([form.props.role, form.props['aria-modal'], form.props['aria-label']], ['dialog', 'true', 'Seat walk-in'])
  assert.equal(ui.dom.close.focused, 1)
  assert.equal(ui.dom.modal, ui.dom.dialog, 'focus is pulled back when the focused control leaves')

  const focused: string[] = []
  const [first, middle, last] = ['first', 'middle', 'last'].map((name) => ({ focus: () => void focused.push(name) }))
  ui.dom.dialog.items = [first, middle, last]
  const tab = (from: unknown, shiftKey = false) => {
    ;(globalThis as any).document = { activeElement: from }
    let prevented = false
    find(ui.view.current, (e) => 'onKeyDown' in e.props)!.props.onKeyDown({ key: 'Tab', shiftKey, preventDefault: () => (prevented = true) })
    return prevented
  }
  assert.equal(tab(last), true)
  assert.equal(tab(first, true), true)
  assert.equal(tab(ui.dom.dialog, true), true)
  assert.equal(tab(middle), false)
  assert.deepEqual(focused, ['first', 'last', 'last'])
})

test('walk-in picker: Escape, the backdrop, the close button and "Cancel" close it, except while seating', async () => {
  const ui = await mountPicker()
  const self = {}
  let prevented = 0
  const press = (target: unknown) => find(ui.view.current, (e) => 'onMouseDown' in e.props)!.props.onMouseDown({ target, currentTarget: self, preventDefault: () => prevented++ })
  press({})
  assert.equal(ui.state.closed, 0, 'a press inside the dialog')
  ui.escape()
  press(self)
  ui.button('Close').props.onClick()
  ui.button('Cancel').props.onClick()
  assert.equal(ui.state.closed, 4)
  assert.equal(prevented, 1, 'the backdrop press must not take focus from the opener')
  ui.choose('A')
  void ui.submit()
  ui.escape()
  press(self)
  ui.button('Close').props.onClick()
  ui.button('Cancel').props.onClick()
  assert.equal(ui.state.closed, 4)
})

test('walk-in picker: the largest party comes from every table, and changing the people clears a message', async () => {
  const busy = await mountPicker([{ ...table('big', 6), ...taken }, table('A', 2)])
  assert.equal(busy.button('Fewer people').props.disabled, false)
  for (let i = 0; i < 4; i++) busy.button('More people').props.onClick()
  assert.equal(busy.pax(), 6, 'the occupied table still sets the maximum')
  assert.ok(busy.byId('walk-in-none'))

  const ui = await mountPicker()
  ui.choose('A')
  const done = ui.submit()
  ui.calls[0].ok({ ok: false, error: ERR_OCCUPIED })
  await done
  assert.equal(ui.alerts().length, 1)
  ui.button('Fewer people').props.onClick()
  assert.deepEqual(ui.alerts(), [])
  assert.equal(ui.button('Fewer people').props.disabled, true, 'one person is the minimum')
  assert.equal(text(find(ui.view.current, (e) => e.type === 'option' && e.props.value === 'B')), 'B (up to 4)')
})

test('walk-in picker: Escape still closes it when a stepper button disabled itself and focus fell outside', async () => {
  const ui = await mountPicker()
  ui.button('Fewer people').props.onClick()
  assert.equal(ui.button('Fewer people').props.disabled, true)
  ;(globalThis as any).document.activeElement = null // <body>: the dialog's own handler never sees the key
  ui.escape()
  assert.equal(ui.state.closed, 1)
})

test('walk-in picker: "Choose a table" goes away while no table is offered', async () => {
  const ui = await mountPicker([table('A', 4)])
  await ui.submit()
  assert.deepEqual(ui.alerts(), ['Choose a table'])
  ui.plan('A', taken)
  assert.ok(ui.byId('walk-in-none'))
  assert.deepEqual(ui.alerts(), [])
})
