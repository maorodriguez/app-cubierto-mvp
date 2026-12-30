import { test } from 'node:test'
import assert from 'node:assert/strict'
import { all, expand, fakes, i18n, load, reactFakes, text } from './load-component.ts'

// The event form, when something in front of the server answers the save with 200.

const event = { id: 7, name: 'Cena', date: '2999-01-01', start: '19:00', end: '21:00', capacity: 40, price: null, description: null, active: true, version: 3 }
const byId = (node: unknown, id: string) => all(node, (e) => e.props['data-testid'] === id)[0]

test('a reply that is not the server answer is a failed save: the form stays with its text and says so', async (t) => {
  Object.assign(globalThis, { document: { addEventListener() {}, removeEventListener() {}, activeElement: null } })
  t.after(() => delete (globalThis as { document?: unknown }).document)
  // HTML comes through as the Response itself, which has its own `ok`; JSON as whatever it says.
  const others = [{}, { message: 'ok' }, { error: 'Bad gateway' }, { ok: 'true', event }, { ok: true }, { ok: false }, { ok: false, error: 'Service unavailable' }, null]
  for (const answer of [new Response('<html></html>'), ...others])
    for (const editing of [undefined, event]) {
      const react = reactFakes()
      const calls = { closed: 0, saved: 0, stale: 0 }
      const send = async () => answer
      const { EventForm } = await load<any>('src/components/events/event-form.tsx', ['EventForm'], { ...fakes(), ...react.fakes, useT: i18n('es'), Field: () => null, createCalendarEvent: send, updateCalendarEvent: send })
      const props = { editing, date: '2999-01-01', today: '2999-01-01', onClose: () => calls.closed++, onSend: () => {}, onSaved: () => calls.saved++, onStale: () => calls.stale++ }
      const view = react.mount<any>(() => expand(EventForm(props)))
      const named = (name: string) => all(view.current, (e) => e.props.name === name)[0].props
      for (const [name, value] of [['name', 'Cena nueva'], ['start', '19:00'], ['end', '21:00']]) named(name).onChange({ target: { value } })
      await all(view.current, (e) => e.type === 'form')[0].props.onSubmit({ preventDefault() {} })
      assert.deepEqual(calls, { closed: 0, saved: 0, stale: 0 }, JSON.stringify(answer))
      assert.equal(text(byId(view.current, 'event-form-error')), 'No se pudo completar la operación. Intenta de nuevo.')
      assert.equal(named('name').value, 'Cena nueva')
      assert.equal(byId(view.current, 'event-save')!.props.disabled, false)
      all(view.current, (e) => e.type === 'button' && text(e) === 'Cancelar')[0].props.onClick() // it may have reached the server: the screen reloads
      assert.deepEqual(calls, { closed: 1, saved: 0, stale: 1 })
    }
})
