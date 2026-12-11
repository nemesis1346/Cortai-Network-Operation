/**
 * The NOC server's HTTP app. Step 1 of the server plan: the skeleton only,
 * with the conventions of API-CONTRACT.md §2a in place (Result<T> bodies,
 * status per error code) and a health check. The endpoints of §2 move here
 * from server/stub.ts in steps 2 and 3.
 */
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify'
import { sql } from 'kysely'
import type { ErrorCode, Result } from '../../src/api/types.ts'
import type { Db } from './db/connect.ts'

/** API-CONTRACT.md §2a: HTTP status per error code. The client branches on `error.code`. */
export const STATUS: Record<Exclude<ErrorCode, 'NETWORK_ERROR'>, number> = {
  NOT_FOUND: 404,
  INVALID_STATE: 409,
  LANE_LIMIT: 409,
  MIC_BUSY: 409,
  MEMO_TOO_SHORT: 422,
  INVALID_CODE: 422,
  CODE_EXPIRED: 422,
  EMAIL_LOCKED: 423,
  RATE_LIMITED: 429,
  RESEND_TOO_SOON: 429,
  UNAUTHENTICATED: 401,
  BAD_REQUEST: 400,
}

export const fail = (code: Exclude<ErrorCode, 'NETWORK_ERROR'>, message: string): Result<never> => ({
  ok: false,
  error: { code, message },
})

export interface AppOptions {
  db: Db
  logger?: FastifyServerOptions['logger']
}

export interface Health {
  status: 'ok' | 'db-down'
  /** Last migration applied, e.g. "001_init.sql". */
  schema: string | null
  serverTime: string
}

export async function buildApp({ db, logger = false }: AppOptions): Promise<FastifyInstance> {
  const app = Fastify({
    logger,
    // Caddy in front: the client's address comes from X-Forwarded-For.
    trustProxy: true,
    // A1000 snapshots arrive as base64 JPEG in the body (step 4).
    bodyLimit: 2 * 1024 * 1024,
  })

  // For Docker's healthcheck and whoever watches the VM. Not part of the
  // console's contract, so its body isn't a Result: 200 or 503 is the answer.
  // Logged at warn only: the healthcheck calls it every 10 s.
  app.get('/api/health', { logLevel: 'warn' }, async (_req, reply): Promise<Health> => {
    const serverTime = new Date().toISOString()
    try {
      const row = await sql<{ name: string | null }>`SELECT max(name) AS name FROM schema_migrations`.execute(db.db)
      return { status: 'ok', schema: row.rows[0]?.name ?? null, serverTime }
    } catch (e) {
      app.log.error({ err: e }, 'health: database unreachable')
      reply.code(503)
      return { status: 'db-down', schema: null, serverTime }
    }
  })

  app.setNotFoundHandler((req, reply) => {
    reply.code(STATUS.NOT_FOUND).send(fail('NOT_FOUND', `No such endpoint: ${req.method} ${req.url.split('?')[0]}`))
  })

  app.setErrorHandler((err: Error & { statusCode?: number; validation?: unknown }, _req, reply) => {
    // Bad JSON, a body over the limit, a schema mismatch: the client's fault, said as §2a says it.
    if (err.validation || (err.statusCode && err.statusCode >= 400 && err.statusCode < 500)) {
      reply.code(STATUS.BAD_REQUEST).send(fail('BAD_REQUEST', err.message))
      return
    }
    app.log.error({ err }, 'unhandled error')
    reply.code(500).send({ ok: false, error: { code: 'INTERNAL', message: 'Something went wrong on the server.' } })
  })

  return app
}
