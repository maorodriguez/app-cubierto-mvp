import { test } from 'node:test'
import assert from 'node:assert/strict'
import { es } from '../src/i18n/es/index.ts'
import { en } from '../src/i18n/en/index.ts'

// The module holds the restaurant's customers. "Usuario"/"user" is for the accounts that sign in.
test('the customers module says "Clientes" / "Customers" in every text of its own', () => {
  const expected = {
    'nav.customers': ['Clientes', 'Customers'],
    'customers.tabs.label': ['Clientes', 'Customers'],
    'customers.create': ['Crear cliente +', 'Create customer +'],
    'customers.createPlain': ['Crear cliente', 'Create customer'],
    'customers.edit': ['Editar cliente', 'Edit customer'],
    'customers.form.create': ['Crear cliente', 'Create customer'],
  } as const
  for (const [key, [spanish, english]] of Object.entries(expected)) assert.deepEqual([es[key as keyof typeof es], en[key as keyof typeof es]], [spanish, english], key)
})

test('no text of the customers module calls them users; staff and platform accounts still are', () => {
  for (const texts of [es, en]) {
    const wrong = Object.entries(texts).filter(([key, value]) => /^(nav|customers|records|export)\./.test(key) && /usuario|\busers?\b/i.test(value))
    assert.deepEqual(wrong, [])
  }
  assert.equal(es['platform.tenants.users'], 'Usuarios')
  assert.equal(es['settings.tracking.col.user'], 'Usuario')
})
