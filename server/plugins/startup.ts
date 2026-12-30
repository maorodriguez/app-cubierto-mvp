import { definePlugin } from 'nitro'
import { bootPlatform } from '../../src/server/boot.ts'
import { sessionSecrets, timezone, trustProxy } from '../../src/server/env.ts'
import { platformDb } from '../../src/server/platform-db.ts'
import { mailConfig } from '../../src/server/mailer.ts'
import { installErrorLog } from '../../src/server/error-log.ts'

// Before accepting traffic: valid configuration, platform migrated, initial super-administrator,
// import of the existing database as the first restaurant, and all restaurant databases migrated.
export default definePlugin(() => {
  installErrorLog()
  sessionSecrets() // fails at startup if the configuration is invalid
  timezone()
  for (const w of mailConfig().warnings) console.warn(`[mail] ${w}`) // also fails on an invalid mail configuration
  trustProxy() // production must choose 0 or 1
  const r = bootPlatform(platformDb())
  if (r.adminCreated) console.log('[platform] initial super-admin created')
  if (r.imported) console.log(`[platform] existing database registered as restaurant "${r.imported.slug}" (${r.imported.users} users)`)
})
