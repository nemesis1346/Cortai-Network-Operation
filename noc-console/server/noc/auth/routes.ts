/**
 * The sign-in endpoints (API-CONTRACT.md §2b), the session cookies and the
 * event socket's check on upgrade (§2e).
 */
import type { CookieSerializeOptions } from '@fastify/cookie'
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify'
import { fail, ok, sendResult } from '../reply.ts'
import type { Mailer } from './mailer.ts'
import { PENDING_TTL_MS, type AuthService, type Session } from './service.ts'
import { SESSION_ENDED, SessionSockets } from './sockets.ts'

declare module 'fastify' {
  interface FastifyRequest {
    /** Set on every route behind `requireSession`. */
    session: Session | null
  }
}

const PENDING = 'noc_pending'
const SESSION = 'noc_session'

// One word, no NUL (Postgres text can't hold it). Any email is accepted (§2b).
const EMAIL = { type: 'string', minLength: 1, maxLength: 254, pattern: '^\\s*[^\\s\\u0000]+\\s*$' }
const body = (properties: Record<string, unknown>) => ({
  body: { type: 'object', required: Object.keys(properties), properties },
})

export interface AuthRoutesOptions {
  auth: AuthService
  mailer: Mailer
  /** Off only in dev mode, where the console is served over plain http. */
  secureCookies: boolean
  now: () => Date
  /** Registers the endpoints that need a session: each request gets `req.session`. */
  signedIn?: (scope: FastifyInstance) => void
}

export function authRoutes(app: FastifyInstance, { auth, mailer, secureCookies, now, signedIn: routes }: AuthRoutesOptions): void {
  const sockets = new SessionSockets()
  const cookie: CookieSerializeOptions = { httpOnly: true, secure: secureCookies, sameSite: 'strict', path: '/api' }
  const read = (req: FastifyRequest, name: string) => req.cookies[name] || null
  const clear = (reply: FastifyReply, name: string) => reply.setCookie(name, '', { ...cookie, maxAge: 0 })

  // Emails on their way out, so a stopping server lets them finish.
  const sending = new Set<Promise<void>>()
  app.addHook('onClose', async () => {
    await Promise.all(sending)
  })

  app.post<{ Body: { email: string } }>('/api/auth/code', { schema: body({ email: EMAIL }) }, async (req, reply) => {
    const { result, deliver } = await auth.requestCode(req.body.email)
    if (deliver) {
      // Not awaited: waiting on Brevo would make operators' emails answer
      // slower than unknown ones, and so tell them apart.
      const job = mailer.sendCode(deliver, deliver.code)
        .catch((err: unknown) => req.log.error({ err }, 'sign-in code not sent'))
        .finally(() => sending.delete(job))
      sending.add(job)
    }
    return sendResult(reply, result)
  })

  app.post<{ Body: { email: string; code: string } }>(
    '/api/auth/verify',
    { schema: body({ email: EMAIL, code: { type: 'string', minLength: 1, maxLength: 32 } }) },
    async (req, reply) => {
      const { result, pendingToken } = await auth.verifyCode(req.body.email, req.body.code.trim(), read(req, SESSION), req.ip)
      if (pendingToken) reply.setCookie(PENDING, pendingToken, { ...cookie, maxAge: PENDING_TTL_MS / 1000 })
      return sendResult(reply, result)
    },
  )

  app.post<{ Body: { deskId: number } }>(
    '/api/auth/desk',
    { schema: body({ deskId: { type: 'integer', minimum: -32768, maximum: 32767 } }) },
    async (req, reply) => {
      const { result, token, replaced } = await auth.selectDesk(read(req, PENDING), req.body.deskId, read(req, SESSION), req.ip)
      if (token) {
        sockets.end(replaced)
        clear(reply, PENDING)
        // No Max-Age: it goes when the browser closes. The 24 h limit is the server's.
        reply.setCookie(SESSION, token, cookie)
      }
      return sendResult(reply, result)
    },
  )

  app.post('/api/auth/lock', async (req, reply) => sendResult(reply, await auth.lock(read(req, SESSION))))

  app.post('/api/auth/sign-out', async (req, reply) => {
    sockets.end(await auth.signOut(read(req, SESSION), read(req, PENDING)))
    clear(reply, SESSION)
    clear(reply, PENDING)
    return sendResult(reply, ok(null))
  })

  // Everything registered in here needs a session.
  app.decorateRequest('session', null)
  app.register(async (signedIn) => {
    signedIn.addHook('onRequest', async (req, reply) => {
      req.session = await auth.findSession(read(req, SESSION))
      if (!req.session) return sendResult(reply, fail('UNAUTHENTICATED', 'Sign in to continue.'))
    })

    // Step 3 sends the ServerEvents. Until then the socket opens, and closes with its session.
    signedIn.get('/api/events', { websocket: true }, async (ws, req) => {
      sockets.add(req.session!, ws, now())
      // The session may have ended between the upgrade check and add().
      if (!(await auth.findSession(read(req, SESSION)))) ws.close(SESSION_ENDED, 'Session ended')
    })

    routes?.(signedIn)
  })
}
