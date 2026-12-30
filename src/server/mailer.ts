// Sending email without a library: a `console` driver (logs, keeps the last messages in memory; the default) and an `http`
// driver (JSON POST with a bearer token, the shape common transactional email APIs accept).
import { isProductionLike } from './env.ts'

export type Mail = { to: string; subject: string; text: string }
export type Mailer = { send(mail: Mail): Promise<void> }

export type MailConfig = {
  driver: 'console' | 'http'
  from: string
  appUrl: string // base of the links in emails, without a trailing slash
  http: { url: string; token: string } | null
  warnings: string[]
}

const DEV_APP_URL = 'http://localhost:3000'

// Reads and validates the mail variables; throws on a configuration that cannot work, warns about one that only logs.
export function mailConfig(env: NodeJS.ProcessEnv = process.env): MailConfig {
  const production = isProductionLike(env)
  const driver = (env.MAIL_DRIVER?.trim() || 'console') as string
  if (driver !== 'console' && driver !== 'http') throw new Error(`Invalid MAIL_DRIVER: "${driver}" (use console or http)`)
  const from = env.MAIL_FROM?.trim() || 'Cubierto <no-reply@localhost>'
  const appUrl = (env.APP_URL?.trim() || (production ? '' : DEV_APP_URL)).replace(/\/+$/, '')
  const warnings: string[] = []
  if (appUrl) {
    try {
      if (!/^https?:$/.test(new URL(appUrl).protocol)) throw new Error()
    } catch {
      throw new Error(`Invalid APP_URL: "${appUrl}" (use an http or https address)`)
    }
  }

  if (driver === 'http') {
    const url = env.MAIL_HTTP_URL?.trim()
    const token = env.MAIL_HTTP_TOKEN?.trim()
    const missing = [!url && 'MAIL_HTTP_URL', !token && 'MAIL_HTTP_TOKEN', !env.MAIL_FROM?.trim() && 'MAIL_FROM', !appUrl && 'APP_URL'].filter(Boolean)
    if (missing.length) throw new Error(`MAIL_DRIVER=http requires ${missing.join(', ')}`)
    try {
      new URL(url!)
    } catch {
      throw new Error(`Invalid MAIL_HTTP_URL: "${url}"`)
    }
    return { driver, from, appUrl, http: { url: url!, token: token! }, warnings }
  }
  if (production) warnings.push('MAIL_DRIVER is not configured: password recovery emails are only logged, nobody receives them')
  if (production && !appUrl) warnings.push('APP_URL is not set: the links in emails will not have an address')
  return { driver, from, appUrl, http: null, warnings }
}

const OUTBOX_MAX = 50
const outbox: Mail[] = []
// Last messages sent by the console driver (tests and the development-only inspection route).
export const recentMail = (): readonly Mail[] => outbox

export function createMailer(config: MailConfig, deps: { fetch?: typeof fetch; log?: (line: string) => void } = {}): Mailer {
  const doFetch = deps.fetch ?? fetch
  const log = deps.log ?? ((line: string) => console.log(line))
  if (config.driver === 'console')
    return {
      async send(mail) {
        outbox.push(mail)
        if (outbox.length > OUTBOX_MAX) outbox.shift()
        log(`[mail] to ${mail.to}: ${mail.subject}\n${mail.text}`)
      },
    }
  const http = config.http!
  return {
    async send(mail) {
      const res = await doFetch(http.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${http.token}` },
        body: JSON.stringify({ from: config.from, to: mail.to, subject: mail.subject, text: mail.text }),
      })
      if (!res.ok) throw new Error(`Mail provider answered ${res.status}`)
    },
  }
}

let current: { config: MailConfig; mailer: Mailer } | undefined
// The mailer of this process (built from the environment on first use).
export function defaultMailer(): { config: MailConfig; mailer: Mailer } {
  if (!current) {
    const config = mailConfig()
    current = { config, mailer: createMailer(config) }
  }
  return current
}
