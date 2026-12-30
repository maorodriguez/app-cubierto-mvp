// Child process of test/migrate-ledger.test.ts: opens (and migrates) a database with the real migration folders.
import { loadMigrations, openDatabase } from '../../src/server/migrate.ts'

const [path, kind] = process.argv.slice(2)
const db = openDatabase(path, loadMigrations(kind as 'tenant' | 'platform'))
db.close()
