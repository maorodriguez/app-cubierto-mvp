import { registerHooks } from 'node:module'
import { existsSync } from 'node:fs'
import { fileURLToPath } from 'node:url'

// Lets a test import the real handlers of api.ts (with a dynamic import, after this one). Without the bundler's compiler,
// `createServerFn` drops the return value and server imports have no extension, so this stands in for both: the builder returns the
// handler itself and the session cookie comes from `globalThis.__session`.
const fake = (code: string) => ({ url: `data:text/javascript,${encodeURIComponent(code)}`, shortCircuit: true })
registerHooks({
  resolve(spec, ctx, next) {
    if (spec === '@tanstack/react-start') return fake('export const createServerFn = () => { let validate; const b = { validator: (v) => { validate = v; return b }, handler: (f) => Object.assign(f, { validate }) }; return b }')
    if (spec === '@tanstack/react-start/server') return fake('export const getCookie = () => globalThis.__session; export const getRequest = () => globalThis.__request ?? new Request("http://localhost/_serverFn/x"); export const getRequestHeader = (name) => globalThis.__headers?.[name]; export const getRequestIP = () => globalThis.__ip; export const setCookie = getRequestHeader; export const deleteCookie = (name) => void globalThis.__dropped?.push(name); export const setResponseStatus = (code) => { globalThis.__response = { ...globalThis.__response, status: code } }; export const setResponseHeader = (name, value) => { globalThis.__response = { ...globalThis.__response, [name]: value } }')
    if (spec.startsWith('.') && !/\.[a-z]+$/.test(spec) && ctx.parentURL) {
      const u = new URL(`${spec}.ts`, ctx.parentURL)
      if (existsSync(fileURLToPath(u))) return next(u.href, ctx)
    }
    return next(spec, ctx)
  },
})
