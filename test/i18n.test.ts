import { test } from 'node:test'
import assert from 'node:assert/strict'
import { readdirSync, readFileSync } from 'node:fs'
import { es } from '../src/i18n/es/index.ts'
import { en } from '../src/i18n/en/index.ts'

const placeholders = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort()
const files = (dir: string): string[] =>
  readdirSync(dir, { withFileTypes: true }).flatMap((e) => (e.isDirectory() ? files(`${dir}/${e.name}`) : /\.tsx?$/.test(e.name) ? [`${dir}/${e.name}`] : []))
const source = files('src').filter((f) => !f.endsWith('routeTree.gen.ts'))
const outsideCatalog = source.filter((f) => !f.startsWith('src/i18n/') && !f.endsWith('stored-values.ts'))

test('Spanish and English have exactly the same keys', () => {
  assert.deepEqual(Object.keys(en).sort(), Object.keys(es).sort())
})

test('every text exists and uses the same {parameters} in both languages', () => {
  for (const key of Object.keys(es) as (keyof typeof es)[]) {
    assert.equal(typeof es[key], 'string', `es ${key}`)
    assert.ok(en[key] !== undefined, `en ${key}`)
    assert.deepEqual(placeholders(en[key]), placeholders(es[key]), `placeholders of ${key}`)
  }
})

test('plural pairs are complete: .one and .other exist together', () => {
  for (const key of Object.keys(es)) {
    const m = key.match(/^(.*)\.(one|other)$/)
    if (!m) continue
    assert.ok(`${m[1]}.one` in es && `${m[1]}.other` in es, `plural pair of ${key}`)
    assert.ok(placeholders(es[key as keyof typeof es]).includes('count'), `${key} uses {count}`)
  }
})

test('English texts are not left as the Spanish ones, except names and symbols', () => {
  const same = (Object.keys(es) as (keyof typeof es)[]).filter((k) => es[k] === en[k] && /[a-záéíóúñ]{4,}/i.test(es[k]))
  // brand, proper nouns and words that are the same in both languages are fine; a long sentence left identical is a missing translation
  const sentences = same.filter((k) => es[k].replace(/\{\w+\}/g, '').replace(/[^\p{L}\s]/gu, ' ').trim().split(/\s+/).filter(Boolean).length >= 4)
  assert.deepEqual(sentences, [])
})

// Keys written as literals in the code must exist (a plural base counts).
test('every message key used in the code exists in the catalog', () => {
  const known = new Set<string>(Object.keys(es))
  const has = (k: string) => known.has(k) || known.has(`${k}.one`)
  const missing: string[] = []
  for (const f of source) {
    const text = readFileSync(f, 'utf8')
    for (const m of text.matchAll(/\b(?:t|tr|msg|zmsg|translate|translateMsg)\(\s*(?:locale,\s*)?'([a-z][A-Za-z0-9]*(?:\.[A-Za-z0-9]+)+)'/g)) if (!has(m[1])) missing.push(`${f}: ${m[1]}`)
  }
  assert.deepEqual(missing, [])
})

// Interface texts live in the catalog only: no accented characters or inverted marks, and no common Spanish UI words in
// string literals or JSX text, anywhere in src outside src/i18n and the stored vocabulary.
test('no hardcoded Spanish text outside the catalog', () => {
  const accents: string[] = []
  const words: string[] = []
  const UI_WORDS = /\b(Guardar|Cancelar|Eliminar|Editar|Crear|Cerrar|Buscar|Nombre|Teléfono|Correo|Contraseña|Reservas?|Mesas?|Clientes?|Personas?|Hoy|Todos|Todas|Salir|Cargando|Próxima|Sentada|Libre|Ocupada|Bloquear|Mapa|Cronología|Configuración|Métricas|Usuarios|Eventos|Encuestas|Novedades|Aceptar|Volver|Siguiente|Anterior|Borrar|Agregar|Quitar|Mostrar|Ocultar|Sí)\b/
  for (const f of outsideCatalog) {
    const text = readFileSync(f, 'utf8')
    const code = text.replace(/\/\*[\s\S]*?\*\//g, '').replace(/^\s*\/\/.*$/gm, '').replace(/\s\/\/ .*$/gm, '')
    if (/[áéíóúñÁÉÍÓÚÑ¿¡]/.test(code)) accents.push(f)
    const literals = [...code.matchAll(/'([^'\n]*)'|"([^"\n]*)"|`([^`]*)`/g)].map((m) => m[1] ?? m[2] ?? m[3] ?? '')
    const jsx = [...code.matchAll(/>([^<>{}\n]+)</g)].map((m) => m[1])
    if ([...literals, ...jsx].some((s) => UI_WORDS.test(s) && !/^[a-z0-9_./:#-]+$/.test(s))) words.push(f)
  }
  assert.deepEqual(accents, [], 'accented characters outside the catalog')
  assert.deepEqual(words, [], 'Spanish UI words outside the catalog')
})
