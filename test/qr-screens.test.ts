import { test, type TestContext } from 'node:test'
import assert from 'node:assert/strict'
import { all, expand, find, i18n, load, reactFakes, render, text } from './load-component.ts'
import { booking } from './booking-fixtures.ts'
import { qrMatrix } from '../src/lib/qr.ts'
import { BookingStatus } from '../src/lib/stored-values.ts'

const flush = () => new Promise((r) => setImmediate(r))
const byId = (tree: unknown, id: string) => find(tree, (e) => e.props['data-testid'] === id)
const BASE = 'https://qr-check.cubierto.zzqrcheck'
const ADDRESS = `${BASE}/r/casa/survey/tok?src=qr`

// Reads back the modules of the SVG path, so that what is drawn is compared with the code of the address.
const modulesOf = (d: string, side: number) => {
  const grid = Array.from({ length: side - 8 }, () => Array<boolean>(side - 8).fill(false))
  for (const [, x, y] of d.matchAll(/M(\d+) (\d+)h1v1h-1z/g)) grid[Number(y) - 4][Number(x) - 4] = true
  return grid
}
const surveyQr = (value: string, more = {}) => render('src/components/surveys/survey-qr.tsx', 'SurveyQr', { text: value }, { useT: i18n('es'), ...more })

test('the survey QR draws every dark module of its address inside a margin of 4, on its own light ground', async () => {
  const view = await surveyQr(ADDRESS)
  const svg = byId(view, 'survey-qr')!
  const side = qrMatrix(ADDRESS).length + 8
  assert.equal(svg.props.viewBox, `0 0 ${side} ${side}`)
  assert.match(svg.props.className, /forced-color-adjust-none/)
  assert.deepEqual([svg.props.role, svg.props['aria-label']], ['img', 'Código QR del enlace de la encuesta'])
  const [ground, dark] = [find(svg, (e) => e.type === 'rect')!, find(svg, (e) => e.type === 'path')!]
  assert.deepEqual([ground.props.width, ground.props.height, ground.props.className, dark.props.className], [side, side, 'fill-qr-light', 'fill-qr-dark'])
  assert.deepEqual(modulesOf(dark.props.d, side), qrMatrix(ADDRESS))
})

test('the longest survey address, 131 characters, is drawn whole', async () => {
  const long = `https://mesa.casa-qr.zzqrcheck/r/${'casa-'.repeat(7)}casas/survey/${'Ab3_-'.repeat(8)}xyZ?src=qr`
  assert.equal(long.length, 131)
  const svg = byId(await surveyQr(long), 'survey-qr')!
  assert.equal(svg.props.viewBox, '0 0 57 57')
  assert.deepEqual(modulesOf(find(svg, (e) => e.type === 'path')!.props.d, 57), qrMatrix(long))
})

test('a survey code that cannot be made says so instead', async () => {
  const view = await surveyQr(`${BASE}/${'a'.repeat(3000)}`)
  assert.equal(byId(view, 'survey-qr'), undefined)
  assert.equal(text(byId(view, 'survey-qr-failed')), 'No se pudo crear el código')
})

async function created(ctx: TestContext, publicAddress: object) {
  const react = reactFakes()
  const copied: string[] = []
  const before = (['document', 'window', 'navigator'] as const).map((name) => [name, Object.getOwnPropertyDescriptor(globalThis, name)] as const)
  let unmount = () => {}
  ctx.after(() => {
    unmount() // first: its cleanups still need the globals
    for (const [name, was] of before) if (was) Object.defineProperty(globalThis, name, was)
    else delete (globalThis as any)[name]
  })
  ;(globalThis as any).document = { activeElement: null, addEventListener() {}, removeEventListener() {} }
  ;(globalThis as any).window = { location: { origin: 'https://browser.zzqrcheck' } }
  Object.defineProperty(globalThis, 'navigator', { value: { clipboard: { writeText: async (s: string) => void copied.push(s) } }, configurable: true })
  const { SurveyDialog } = await load('src/components/surveys/survey-dialog.tsx', ['SurveyDialog'], {
    ...react.fakes,
    useT: i18n('es'),
    useModalFocus: () => {},
    SurveyQr: 'SurveyQr',
    getSurveyLink: async () => ({ ok: true, link: { state: 'none' }, timezone: 'America/Bogota' }),
    createSurveyLink: async () => ({ ok: true, path: '/r/casa/survey/tok', expiresAt: 0, publicAddress }),
  })
  const view = react.mount<any>(() => expand(SurveyDialog({ booking: booking({ id: 9, status: BookingStatus.finished }), onClose: () => {} })))
  unmount = view.unmount
  await flush()
  byId(view.current, 'survey-create')!.props.onClick()
  await flush()
  byId(view.current, 'survey-copy')!.props.onClick()
  await flush()
  return { view: view.current, copied }
}

test('with a public address the copied link starts with it and the code adds the QR marker', async (ctx) => {
  const { view, copied } = await created(ctx, { available: true, address: BASE })
  assert.deepEqual(copied, [`${BASE}/r/casa/survey/tok`])
  assert.equal(find(view, (e) => e.type === 'SurveyQr')!.props.text, ADDRESS)
  assert.equal(byId(view, 'survey-qr-blocked'), undefined)
})

test('without one there is the note, no code, and the link of the browser still copies', async (ctx) => {
  const { view, copied } = await created(ctx, { available: false })
  assert.deepEqual(copied, ['https://browser.zzqrcheck/r/casa/survey/tok'])
  assert.equal(find(view, (e) => e.type === 'SurveyQr'), undefined)
  assert.equal(text(byId(view, 'survey-qr-blocked')), 'El código QR no está disponible hasta que la aplicación tenga una dirección pública con https.')
})

const PAGE_OFF = 'La página pública está apagada: el código no lleva a ninguna parte hasta que se encienda.'
const available = (pageOn: boolean) => ({ pageOn, available: true as const, slug: 'casa', address: `${BASE}/r/casa?src=qr` })

// The card with a canvas that records what is painted. `tokens` are what the page's styles answer; none means unreadable.
type Broken = { locale?: 'es' | 'en'; canvas?: object }
async function card(ctx: TestContext, target: object, tokens: Record<string, string> = { '--color-qr-dark': ' #000000', '--color-qr-light': ' #ffffff' }, { locale = 'es', canvas: broken = {} }: Broken = {}) {
  const painted: [string, number, number, number, number][] = []
  const canvas = {
    width: 0,
    height: 0,
    toDataURL: () => 'data:image/png;base64,AAAA',
    getContext: () => ({ fillStyle: '', fillRect(x: number, y: number, w: number, h: number) { painted.push([this.fillStyle, x, y, w, h]) } }),
    ...broken,
  }
  const g = globalThis as any
  g.document = { documentElement: {}, createElement: () => canvas }
  g.getComputedStyle = () => ({ getPropertyValue: (name: string) => tokens[name] ?? '' })
  ctx.after(() => delete g.getComputedStyle)
  const react = reactFakes()
  const { QrCard } = await load('src/components/metrics/qr-card.tsx', ['QrCard'], { ...react.fakes, useT: i18n(locale), Link: 'Link' })
  let shown = target
  const renders: unknown[] = []
  const view = react.mount<any>(() => renders[renders.push(expand(QrCard({ target: shown as never }))) - 1])
  ctx.after(() => view.unmount())
  const show = (next: object) => ((shown = next), view.rerender())
  return { get: (id: string) => byId(view.current, id), view: view.current, canvas, painted, renders, show }
}

test('available: the image is painted dark on light with its margin, at 1000 px or more, and downloads as the preview', async (ctx) => {
  const c = await card(ctx, available(true))
  const modules = qrMatrix(`${BASE}/r/casa?src=qr`)
  const scale = c.canvas.width / (modules.length + 8)
  assert.ok(c.canvas.width >= 1000 && Number.isInteger(scale) && c.canvas.height === c.canvas.width)
  assert.deepEqual(c.painted[0], ['#ffffff', 0, 0, c.canvas.width, c.canvas.width])
  const dark = modules.flatMap((row, y) => row.flatMap((on, x) => (on ? [['#000000', (x + 4) * scale, (y + 4) * scale, scale, scale]] : [])))
  assert.deepEqual(c.painted.slice(1), dark)
  const link = c.get('qr-download')!
  assert.equal(link.props.href, c.get('qr-image')!.props.src)
  const image = c.get('qr-image')!.props
  assert.equal(image.alt, 'Código QR de la página pública')
  assert.match(image.className, /forced-color-adjust-none/)
  assert.equal(link.props.download, 'qr-casa.png')
  assert.equal(link.props['aria-describedby'], undefined)
  assert.equal(text(c.get('qr-address')), `${BASE}/r/casa?src=qr`)
  assert.equal(c.get('qr-page-off') ?? c.get('qr-blocked') ?? c.get('qr-failed'), undefined)
})

test('page off: the note links to Configuración and describes the download', async (ctx) => {
  const c = await card(ctx, available(false))
  const note = c.get('qr-page-off')!
  assert.equal(text(find(note, (e) => e.type === 'p')), PAGE_OFF)
  assert.equal(find(note, (e) => e.type === 'Link')!.props.to, '/settings')
  assert.equal(text(find(note, (e) => e.type === 'Link')), 'Ir a Página pública')
  // the note stands before the code and its download
  const order = all(c.view, (e) => ['qr-page-off', 'qr-image', 'qr-download'].includes(e.props['data-testid'])).map((e) => e.props['data-testid'])
  assert.deepEqual(order, ['qr-page-off', 'qr-image', 'qr-download'])
  assert.equal(c.get('qr-download')!.props['aria-describedby'], find(note, (e) => e.type === 'p')!.props.id)
})

test('page off: the note already speaks of the code while the image is still to be drawn', async (ctx) => {
  const c = await card(ctx, available(false))
  assert.equal(byId(c.renders[0], 'qr-image'), undefined)
  assert.equal(text(find(byId(c.renders[0], 'qr-page-off')!, (e) => e.type === 'p')), PAGE_OFF)
})

test('blocked: the note and no code, address or download; with the page off both notes show', async (ctx) => {
  for (const pageOn of [true, false]) {
    const c = await card(ctx, { pageOn, available: false })
    assert.match(text(c.get('qr-blocked')), /dirección pública con https/)
    assert.equal(!!c.get('qr-page-off'), !pageOn)
    if (!pageOn) assert.equal(text(find(c.get('qr-page-off')!, (e) => e.type === 'p')), 'La página pública está apagada.')
    assert.equal(c.get('qr-image') ?? c.get('qr-download') ?? c.get('qr-address'), undefined)
    assert.deepEqual(c.painted, [])
  }
})

test('the address goes away and comes back: the old image is gone, not shown while the new one is drawn', async (ctx) => {
  const c = await card(ctx, available(true))
  c.show({ pageOn: true, available: false })
  const before = c.renders.length
  c.show({ ...available(true), address: `${BASE}/r/otra?src=qr` })
  assert.equal(byId(c.renders[before], 'qr-image') ?? byId(c.renders[before], 'qr-download'), undefined, 'old image still shown')
  assert.ok(c.get('qr-image') && c.get('qr-download'))
})

test('both notes in English, once each', async (ctx) => {
  const c = await card(ctx, { pageOn: false, available: false }, undefined, { locale: 'en' })
  assert.equal(all(c.view, (e) => ['qr-page-off', 'qr-blocked'].includes(e.props['data-testid'])).length, 2)
  assert.equal(text(c.get('qr-blocked')), 'The QR code is not available until the application has a public https address.')
  assert.equal(text(c.get('qr-page-off')), 'The public page is off.Go to Public page')
})

test('a browser that gives no drawing surface or no image: the same message and no download', async (ctx) => {
  for (const canvas of [{ getContext: () => null }, { toDataURL: () => { throw new Error('tainted') } }]) {
    const c = await card(ctx, available(true), undefined, { canvas })
    assert.equal(text(c.get('qr-failed')), 'No se pudo crear el código')
    assert.ok(c.get('qr-address'))
    assert.equal(c.get('qr-image') ?? c.get('qr-download'), undefined)
  }
})

test('a code that cannot be made: the message and the address, no download, and the page-off note still shows', async (ctx) => {
  const long = { ...available(false), address: `${BASE}/${'a'.repeat(3000)}` }
  for (const c of [await card(ctx, long), await card(ctx, available(false), {})]) {
    assert.equal(text(c.get('qr-failed')), 'No se pudo crear el código')
    assert.ok(c.get('qr-address') && c.get('qr-page-off'))
    assert.equal(text(find(c.get('qr-page-off')!, (e) => e.type === 'p')), 'La página pública está apagada.')
    assert.equal(c.get('qr-image') ?? c.get('qr-download'), undefined)
  }
})
