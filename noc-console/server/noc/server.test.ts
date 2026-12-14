/**
 * Server plan, step 1: migrations, the append-only tables, the config
 * loader and the app skeleton. Database tests need NOC_TEST_DATABASE_URL
 * (testDb.ts); the rest run anywhere.
 */
import { afterEach, describe, expect, it } from 'vitest'
import { buildApp } from './app.ts'
import { connect, type Db } from './db/connect.ts'
import { migrate } from './db/migrate.ts'
import type { RetentionSetting } from './db/schema.ts'
import { EnvError, readEnv } from './env.ts'
import { ConfigError, applyConfig, readConfig, validateConfig, type NocConfig } from './seed.ts'
import { TEST_DATABASE_URL, testDb } from './testDb.ts'

const HASH = 'a'.repeat(64)

const config = (): NocConfig => ({
  operators: [
    { id: 'op-1', name: 'Dana Ruiz', email: 'Dana@Example.com', desks: [1, 2] },
    { id: 'op-2', name: 'Sam Patel', email: 'sam@example.com', desks: [3] },
  ],
  sites: [
    {
      id: 'vaughan',
      name: '100 Example Rd',
      locality: 'Vaughan',
      timeZone: 'America/Toronto',
      apiKeySha256: HASH,
      cameras: [
        { id: '07', name: 'Gate / driveway', stream: 'cam07', subStream: 'cam07_sub',
          zones: [{ id: 'Z4', name: 'Gate', insidePropertyLine: true }, { id: 'Z5', name: 'Sidewalk' }] },
        { id: '08', name: 'Yard', stream: 'cam08' },
      ],
    },
  ],
})

/* ---------- No database needed ---------- */

describe('config validation', () => {
  it('accepts the example shape', () => {
    expect(() => validateConfig(config())).not.toThrow()
  })

  it('lists every problem, with where it is', () => {
    const bad = config() as unknown as { operators: Record<string, unknown>[]; sites: Record<string, unknown>[] }
    bad.operators[1]!.email = 'not-an-email'
    bad.operators[1]!.desks = [5]
    bad.sites[0]!.timeZone = 'Mars/Olympus'
    bad.sites[0]!.apiKeySha256 = 'the-key-itself'
    ;(bad.sites[0]!.cameras as Record<string, unknown>[]).push({ id: '07', name: 'Again' })
    let err: unknown
    try {
      validateConfig(bad)
    } catch (e) {
      err = e
    }
    expect(err).toBeInstanceOf(ConfigError)
    const msg = (err as Error).message
    expect(msg).toContain('5 problem(s)')
    expect(msg).toContain('operators[1].email')
    expect(msg).toContain('operators[1].desks')
    expect(msg).toContain('sites[0].timeZone: "Mars/Olympus"')
    expect(msg).toContain('sites[0].apiKeySha256')
    expect(msg).toContain('sites[0].cameras: id "07" appears twice')
  })

  it('refuses two operators with the same email in different case', () => {
    const c = config()
    c.operators[1]!.email = 'DANA@example.com'
    expect(() => validateConfig(c)).toThrow(/email.*appears twice/)
  })
})

describe('environment', () => {
  it('names every missing variable at once', () => {
    expect(() => readEnv({ NOC_MODE: 'dev' })).toThrow(new EnvError('Missing environment variable(s): DATABASE_URL, NOC_CONFIG'))
  })

  it('defaults to production mode on port 8080', () => {
    const env = readEnv({ DATABASE_URL: 'postgres://x', NOC_CONFIG: '/c.json', BREVO_API_KEY: 'k', NOC_MAIL_FROM: 'noc@example.com' })
    expect(env).toMatchObject({ mode: 'production', port: 8080, go2rtcUrl: null, brevo: { apiKey: 'k', from: 'noc@example.com' } })
  })

  it('needs Brevo in production, and not in dev', () => {
    const base = { DATABASE_URL: 'postgres://x', NOC_CONFIG: '/c.json' }
    expect(() => readEnv(base)).toThrow(/BREVO_API_KEY, NOC_MAIL_FROM.*NOC_MODE=dev/)
    expect(readEnv({ ...base, NOC_MODE: 'dev' }).brevo).toBeNull()
  })

  it('refuses an unknown mode', () => {
    expect(() => readEnv({ DATABASE_URL: 'postgres://x', NOC_CONFIG: '/c.json', NOC_MODE: 'debug' })).toThrow(/NOC_MODE/)
  })
})

describe('app without a database', () => {
  it('health says db-down with 503, and unknown endpoints answer as §2a says', async () => {
    // Port 1 on localhost: nothing listens, the connection is refused at once.
    const db = connect('postgres://noc:noc@127.0.0.1:1/noc')
    const app = await buildApp({ db, mailer: null })
    try {
      const health = await app.inject({ method: 'GET', url: '/api/health' })
      expect(health.statusCode).toBe(503)
      expect(health.json()).toMatchObject({ status: 'db-down' })

      const missing = await app.inject({ method: 'GET', url: '/api/nope?x=1' })
      expect(missing.statusCode).toBe(404)
      expect(missing.json()).toEqual({ ok: false, error: { code: 'NOT_FOUND', message: 'No such endpoint: GET /api/nope' } })
    } finally {
      await app.close()
      await db.close()
    }
  })
})

/* ---------- Against Postgres ---------- */

describe.skipIf(!TEST_DATABASE_URL)('database', () => {
  let db: (Db & { schema: string }) | null = null
  afterEach(async () => {
    await db?.close()
    db = null
  })

  it('applies each migration once', async () => {
    db = await testDb({ migrated: false })
    expect(await migrate(db.pool)).toEqual(['001_init.sql'])
    expect(await migrate(db.pool)).toEqual([])
  })

  it('starts with retention purge off (Yassine, 10 Dec)', async () => {
    db = await testDb()
    const row = await db.db.selectFrom('settings').select('value').where('key', '=', 'retention').executeTakeFirstOrThrow()
    expect(row.value as RetentionSetting).toEqual({ purge: false, recordsDays: null, auditDays: null, deviceEventsDays: null })
  })

  it('refuses UPDATE, DELETE and TRUNCATE on the audit trail and on records', async () => {
    db = await testDb()
    await db.pool.query(`INSERT INTO audit_log (actor_kind, action) VALUES ('system', 'test')`)
    for (const statement of ['UPDATE audit_log SET action = $$x$$', 'DELETE FROM audit_log', 'TRUNCATE audit_log', 'TRUNCATE records']) {
      await expect(db.pool.query(statement)).rejects.toThrow(/append-only/)
    }
    const { rows } = await db.pool.query('SELECT action FROM audit_log')
    expect(rows).toEqual([{ action: 'test' }])
  })

  it('health reports the schema', async () => {
    db = await testDb()
    const app = await buildApp({ db, mailer: null })
    const res = await app.inject({ method: 'GET', url: '/api/health' })
    await app.close()
    expect(res.statusCode).toBe(200)
    expect(res.json()).toMatchObject({ status: 'ok', schema: '001_init.sql' })
  })

  it('loads the config, and a second load updates and deactivates instead of deleting', async () => {
    db = await testDb()
    expect(await applyConfig(db.db, config(), 'v1')).toEqual({ operators: 2, sites: 1, cameras: 2, zones: 2 })

    const ops = await db.db.selectFrom('operators').select(['id', 'email', 'active']).orderBy('id').execute()
    expect(ops).toEqual([
      { id: 'op-1', email: 'dana@example.com', active: true },
      { id: 'op-2', email: 'sam@example.com', active: true },
    ])
    const z4 = await db.db.selectFrom('zones').selectAll().where('id', '=', 'Z4').executeTakeFirstOrThrow()
    expect(z4).toMatchObject({ camera_id: '07', inside_property_line: true, active: true })

    // v2: op-2 leaves, op-1 moves to desk 4, camera 08 is removed, Z5 too.
    const next = config()
    next.operators = [{ ...next.operators[0]!, desks: [4] }]
    next.sites[0]!.cameras = [{ ...next.sites[0]!.cameras[0]!, zones: [{ id: 'Z4', name: 'Gate' }] }]
    expect(await applyConfig(db.db, next, 'v2')).toEqual({ operators: 1, sites: 1, cameras: 1, zones: 1 })

    const active = async (table: 'operators' | 'cameras' | 'zones') =>
      (await db!.db.selectFrom(table).select(['id', 'active']).orderBy('id').execute()).map((r) => `${r.id}:${r.active}`)
    expect(await active('operators')).toEqual(['op-1:true', 'op-2:false'])
    expect(await active('cameras')).toEqual(['07:true', '08:false'])
    expect(await active('zones')).toEqual(['Z4:true', 'Z5:false'])
    const desks = await db.db.selectFrom('operator_desks').select('desk').where('operator_id', '=', 'op-1').execute()
    expect(desks).toEqual([{ desk: 4 }])

    const loads = await db.db.selectFrom('audit_log').select(['action', 'detail']).orderBy('id').execute()
    expect(loads.map((l) => [l.action, (l.detail as unknown as { sha256: string }).sha256])).toEqual([
      ['config.load', 'v1'],
      ['config.load', 'v2'],
    ])
  })

  it('a failing load leaves the database as it was', async () => {
    db = await testDb()
    await applyConfig(db.db, config(), 'v1')
    const broken = config()
    // Skips validation on purpose: the database's own CHECK refuses desk 9
    // after op-1 has already been updated in the same transaction.
    broken.operators[0]!.name = 'Changed'
    broken.operators[1]!.desks = [9]
    await expect(applyConfig(db.db, broken, 'v2')).rejects.toThrow()
    const op = await db.db.selectFrom('operators').select('name').where('id', '=', 'op-1').executeTakeFirstOrThrow()
    expect(op.name).toBe('Dana Ruiz')
  })
})

describe('deploy/noc.config.example.json', () => {
  it('is a valid config', async () => {
    const path = new URL('../../deploy/noc.config.example.json', import.meta.url).pathname
    await expect(readConfig(path)).resolves.toMatchObject({ config: { sites: [{ id: 'vaughan' }] } })
  })
})
