import { Kysely, PostgresDialect } from 'kysely'
import pg from 'pg'
import type { Database } from './schema.ts'

export interface Db {
  pool: pg.Pool
  db: Kysely<Database>
  close(): Promise<void>
}

/**
 * One pool for everything: Kysely for queries, the raw pool for migrations.
 * `searchPath` puts every table in one schema (tests use a throwaway one).
 */
export function connect(url: string, { searchPath }: { searchPath?: string } = {}): Db {
  const pool = new pg.Pool({
    connectionString: url,
    max: 10,
    ...(searchPath ? { options: `-c search_path=${searchPath}` } : {}),
  })
  const db = new Kysely<Database>({ dialect: new PostgresDialect({ pool }) })
  // Kysely's destroy() ends the pool it was given.
  return { pool, db, close: () => db.destroy() }
}
