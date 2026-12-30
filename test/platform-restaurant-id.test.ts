import './api-harness.ts'
import { test } from 'node:test'
import assert from 'node:assert/strict'
import { load } from './load-component.ts'

const { getTenantDetail } = (await import('../src/server/platform-api.ts')) as any

// The page's real loader in front of the server function's real validator; only restaurant 1 exists.
const NOT_FOUND = new Error('not found')
const { Route } = await load('src/routes/_platform.platform.restaurants.$id.tsx', ['Route'], {
  createFileRoute: () => (options: unknown) => options,
  notFound: () => NOT_FOUND,
  getTenantDetail: async ({ data }: { data: unknown }) => (getTenantDetail.validate.parse(data).id === 1 ? { tenant: { id: 1 } } : null),
})
const open = (id: string) => Route.loader({ params: { id } })
const notFound = (id: string) => assert.rejects(open(id), (err) => err === NOT_FOUND, `/platform/restaurants/${id}`)

test('an unknown or malformed restaurant id in the address is not found, not a server error', async () => {
  assert.deepEqual(await open('1'), { tenant: { id: 1 } })
  for (const id of ['999', '0', '-1', 'abc', '1.5', '1e20', '99999999999999999999', 'Infinity']) await notFound(id)
})

test('another way of writing a number is not the id of a restaurant', async () => {
  for (const id of ['0x1', '1.0', '1e0', '001', ' 1']) await notFound(id)
})
