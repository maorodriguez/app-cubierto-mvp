import { test } from 'node:test'
import assert from 'node:assert/strict'
import { find, i18n, render, text } from './load-component.ts'

test('the shared notice keeps the look Events had, with each language\'s texts', async () => {
  for (const [locale, message, button] of [
    ['es', 'No se pudo actualizar la lista. Puede que falten los últimos cambios.', 'Reintentar'],
    ['en', 'The list could not be updated. The latest changes may be missing.', 'Try again'],
  ] as const) {
    const view: any = await render('src/components/stale-notice.tsx', 'StaleNotice', { onRetry: () => {}, 'data-testid': 'x' }, { useT: i18n(locale) })
    const press = find(view, (e) => e.type === 'button')!
    assert.deepEqual([text(find(view, (e) => e.type === 'p')), text(press), press.props.type], [message, button, 'button'])
    assert.deepEqual([view.props.role, view.props.className], ['alert', 'flex flex-wrap items-center gap-3 rounded-card bg-cancelada/10 px-4 py-3 text-sm text-cancelada'])
    assert.equal(press.props.className, 'touch-target rounded-control bg-surface px-4 font-medium text-ink')
  }
})
