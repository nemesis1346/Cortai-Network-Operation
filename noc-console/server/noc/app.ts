/**
 * The NOC server's HTTP app: the conventions of API-CONTRACT.md §2a (Result<T>
 * bodies, status per error code), a health check, sign-in (step 2 of the
 * server plan, auth/) and the desk (step 3, desk/). The rest of §2 moves here
 * from server/stub.ts during step 3.
 */
import cookie from '@fastify/cookie'
import websocket from '@fastify/websocket'
import Fastify, { type FastifyInstance, type FastifyServerOptions } from 'fastify'
import { sql } from 'kysely'
import { logMailer, type Mailer } from './auth/mailer.ts'
import { authRoutes } from './auth/routes.ts'
import { authService } from './auth/service.ts'
import type { Db } from './db/connect.ts'
import { buildSnapshot } from './desk/snapshot.ts'
import { fail, ok, sendResult } from './reply.ts'

export interface AppOptions {
  db: Db
  logger?: FastifyServerOptions['logger']
  /** Sends the sign-in codes. Null: they go to the server log (dev mode). */
  mailer: Mailer | null
  /** §2e: always on, except in dev mode over plain http. */
  secureCookies?: boolean
  /** Tests move the clock. */
  now?: () => Date
}

export interface Health {
  status: 'ok' | 'db-down'
  /** Last migration applied, e.g. "001_init.sql". */
  schema: string | null
  serverTime: string
}

export async function buildApp(
  { db, logger = false, mailer, secureCookies = true, now = () => new Date() }: AppOptions,
): Promise<FastifyInstance> {
  const app = Fastify({
    logger,
    // Caddy in front: the client's address comes from X-Forwarded-For.
    trustProxy: true,
    // A1000 snapshots arrive as base64 JPEG in the body (step 4).
    bodyLimit: 2 * 1024 * 1024,
    // "2" is not 2: a wrong type is BAD_REQUEST, as in the stub.
    ajv: { customOptions: { coerceTypes: false } },
  })
  await app.register(cookie)
  await app.register(websocket, { options: { maxPayload: 64 * 1024 } })

  app.addHook('onSend', async (_req, reply) => {
    reply.header('Cache-Control', 'no-store')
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
    sendResult(reply, fail('NOT_FOUND', `No such endpoint: ${req.method} ${req.url.split('?')[0]}`))
  })

  app.setErrorHandler((err: Error & { statusCode?: number; validation?: unknown }, _req, reply) => {
    // Bad JSON, a body over the limit, a schema mismatch: the client's fault, said as §2a says it.
    if (err.validation || (err.statusCode && err.statusCode >= 400 && err.statusCode < 500)) {
      sendResult(reply, fail('BAD_REQUEST', err.message))
      return
    }
    app.log.error({ err }, 'unhandled error')
    reply.code(500).send({ ok: false, error: { code: 'INTERNAL', message: 'Something went wrong on the server.' } })
  })

  authRoutes(app, {
    auth: authService(db.db, now),
    mailer: mailer ?? logMailer(app.log),
    secureCookies,
    now,
    signedIn: (desk) => {
      // §2c. Step 3 adds the commands (§2d) and the events next to it.
      desk.get('/api/snapshot', async (req, reply) => sendResult(reply, ok(await buildSnapshot(db.db, req.session!, now()))))
    },
  })

  return app
}
