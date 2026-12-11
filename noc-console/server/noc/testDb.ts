/**
 * Tests against a real Postgres: set NOC_TEST_DATABASE_URL (CI does; locally,
 * deploy/README.md has a one-line `docker run`). Without it, the database
 * tests are skipped, not failed, so `npm test` still works with no Postgres.
 *
 * Each call gets its own throwaway schema, migrated fresh, and drops it on
 * close: tests can run in parallel against one database.
 */
import { randomBytes } from 'node:crypto'
import pg from 'pg'
import { connect, type Db } from './db/connect.ts'
import { migrate } from './db/migrate.ts'

export const TEST_DATABASE_URL = process.env.NOC_TEST_DATABASE_URL?.trim() || null

export async function testDb({ migrated = true } = {}): Promise<Db & { schema: string }> {
  if (!TEST_DATABASE_URL) throw new Error('NOC_TEST_DATABASE_URL is not set')
  const schema = `t_${randomBytes(6).toString('hex')}`
  const admin = new pg.Client({ connectionString: TEST_DATABASE_URL })
  await admin.connect()
  await admin.query(`CREATE SCHEMA ${schema}`)
  await admin.end()

  const db = connect(TEST_DATABASE_URL, { searchPath: schema })
  if (migrated) await migrate(db.pool)
  return {
    ...db,
    schema,
    close: async () => {
      await db.close()
      const a = new pg.Client({ connectionString: TEST_DATABASE_URL })
      await a.connect()
      await a.query(`DROP SCHEMA ${schema} CASCADE`)
      await a.end()
    },
  }
}
