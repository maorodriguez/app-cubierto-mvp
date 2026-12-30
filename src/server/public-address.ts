import { isIP } from 'node:net'

// The application's public address, the only one a QR may hold (docs/surveys.md). `mailer.ts` keeps its own, laxer use of APP_URL.
// The text is judged before `URL` reads it: `URL` drops `:443`, an empty `:`, `?`, `#`, tabs and line breaks, and repairs `https:app`, `https:/app` and `\`.
const WRITTEN = /^https:\/\/[^/\\?#:@\s\p{Cc}]+\/*$/iu
const LABEL = /^[a-z0-9]([a-z0-9-]*[a-z0-9])?$/ // of the host as `URL` returns it: lower case, an accented name already as `xn--`
// Each refuses the name itself and everything under it.
const PRIVATE_ENDINGS = [
  '.localhost', '.local', '.internal', '.arpa', '.lan', '.localdomain', '.localdomain4', '.localdomain6', '.home', '.homenet', '.corp', '.intranet', '.intra', '.private', '.box',
  '.svc', '.workgroup', '.ts.net', '.localnet', '.mshome.net', '.onion', '.alt', '.test', '.example', '.invalid',
  // Public DNS that resolves to whatever address is spelled, or to this machine (looked up 2026-12-28).
  // shortcut: anyone can point their own domain at 127.0.0.1, so no list is complete; add names as they turn up.
  '.nip.io', '.sslip.io', '.local-ip.sh', '.traefik.me', '.localtest.me', '.localtest.dev', '.lvh.me', '.lacolhost.com', '.localho.st', '.localhost.direct',
  '.localhost.tv', '.local.gd', '.lcl.host', '.l0pb.me', '.local.sisteminha.com', '.ddev.site', '.lndo.site', '.loopback.world', '.local-ip.co', '.backname.io', '.ip.es.io',
]

// `https://host` without a final slash or dot, or null when APP_URL is not a public-looking https address.
export function publicBaseUrl(env: NodeJS.ProcessEnv = process.env): string | null {
  const text = env.APP_URL?.trim() ?? ''
  if (!WRITTEN.test(text)) return null
  let host: string
  try {
    host = new URL(text).hostname.replace(/\.$/, '')
  } catch {
    return null
  }
  const labels = host.split('.')
  if (labels.length < 2 || !labels.every((label) => LABEL.test(label)) || isIP(host) || PRIVATE_ENDINGS.some((end) => `.${host}`.endsWith(end))) return null
  return `https://${host}`
}

// What signed-in staff receive: never the setting's value when it is refused, nor why.
export function publicAddress(env: NodeJS.ProcessEnv = process.env): { available: false } | { available: true; address: string } {
  const address = publicBaseUrl(env)
  return address ? { available: true, address } : { available: false }
}
