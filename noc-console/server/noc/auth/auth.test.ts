/**
 * Server plan, step 2: sign-in and sessions (API-CONTRACT.md §2b, §2e),
 * against a real Postgres, over real HTTP and WebSocket. The clock is the
 * test's, so nothing waits out a 15 min lock.
 */
import type { AddressInfo } from 'node:net'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import WebSocket from 'ws'
import { HttpNocClient } from '../../../src/api/http/HttpNocClient.ts'
import { buildApp } from '../app.ts'
import type { Db } from '../db/connect.ts'
import { applyConfig, type NocConfig } from '../seed.ts'
import { TEST_DATABASE_URL, testDb } from '../testDb.ts'
import { codeMatches, hashCode, newCode } from './codes.ts'
import { brevoMailer } from './mailer.ts'

const DANA = 'dana@example.com'
const SAM = 'sam@example.com'
const NOBODY = 'nobody@example.com'
const config: NocConfig = {
  operators: [
    { id: 'op-1', name: 'Dana Ruiz', email: DANA, desks: [1, 2] },
    { id: 'op-2', name: 'Sam Patel', email: SAM, desks: [3] },
  ],
  sites: [],
}

/* ---------- No database needed ---------- */

describe('codes', () => {
  it('are 6 digits, and match only their own hash', async () => {
    expect(newCode()).toMatch(/^\d{6}$/)
    const hash = await hashCode('012345')
    expect(hash).not.toContain('012345')
    expect(await codeMatches('012345', hash)).toBe(true)
    expect(await codeMatches('012346', hash)).toBe(false)
  })
})

describe('Brevo', () => {
  it('posts the code to the REST API, and a refusal is an error', async () => {
    const calls: { url: string; init: RequestInit }[] = []
    let status = 201
    const mailer = brevoMailer({
      apiKey: 'key-1',
      from: 'noc@example.com',
      fetch: async (url, init) => {
        calls.push({ url: String(url), init: init! })
        return new Response('{"message":"nope"}', { status })
      },
    })
    await mailer.sendCode({ email: DANA, name: 'Dana Ruiz' }, '123456')
    expect(calls[0]!.url).toBe('https://api.brevo.com/v3/smtp/email')
    expect(new Headers(calls[0]!.init.headers).get('api-key')).toBe('key-1')
    const sent = JSON.parse(calls[0]!.init.body as string)
    expect(sent).toMatchObject({ sender: { email: 'noc@example.com' }, to: [{ email: DANA }] })
    expect(sent.textContent).toContain('123456')
    status = 401
    await expect(mailer.sendCode({ email: DANA, name: 'Dana Ruiz' }, '123456')).rejects.toThrow(/401.*nope/)
  })
})

/* ---------- Against Postgres ---------- */

describe.skipIf(!TEST_DATABASE_URL)('sign-in on the database', () => {
  let db: Db
  let app: FastifyInstance
  let clock: number
  let mails: { email: string; code: string }[]
  const sockets: WebSocket[] = []

  const start = async () => {
    const a = await buildApp({
      db,
      now: () => new Date(clock),
      mailer: { sendCode: async (to, code) => void mails.push({ email: to.email, code }) },
    })
    await a.listen({ host: '127.0.0.1', port: 0 })
    return a
  }
  const port = () => (app.server.address() as AddressInfo).port
  const pass = (sec: number) => (clock += sec * 1000)
  const lastCode = (email = DANA) => mails.filter((m) => m.email === email).at(-1)!.code
  const wrong = (email = DANA) => (lastCode(email) === '111111' ? '222222' : '111111')

  beforeEach(async () => {
    db = await testDb()
    await applyConfig(db.db, config, 'v1')
    clock = Date.now()
    mails = []
    app = await start()
  })
  afterEach(async () => {
    for (const ws of sockets.splice(0)) ws.terminate()
    await app.close()
    await db.close()
  })

  /** One browser: the console's own client, with a cookie jar. */
  function browser() {
    const jar = new Map<string, string>()
    const setCookies: string[] = []
    const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ')
    const f: typeof fetch = async (input, init) => {
      const headers = new Headers(init?.headers)
      if (jar.size) headers.set('cookie', cookie())
      const res = await fetch(input, { ...init, headers })
      for (const c of res.headers.getSetCookie()) {
        setCookies.push(c)
        const [k, v] = c.split(';')[0]!.split('=') as [string, string]
        if (v) jar.set(k, v)
        else jar.delete(k)
      }
      return res
    }
    const base = `http://127.0.0.1:${port()}/api`
    return {
      jar, setCookies, fetch: f, base,
      client: new HttpNocClient({ baseUrl: base, eventsUrl: 'ws://unused', fetch: f }),
      /** Resolves to 'open', or the HTTP status that refused the upgrade. */
      socket: async () => {
        const ws = new WebSocket(`ws://127.0.0.1:${port()}/api/events`, { headers: { cookie: cookie() } })
        sockets.push(ws)
        const closed = new Promise<number>((resolve) => ws.on('close', resolve))
        const opened = await new Promise<'open' | number>((resolve) => {
          ws.on('open', () => resolve('open'))
          ws.on('unexpected-response', (_req, res) => resolve(res.statusCode!))
          ws.on('error', () => {})
        })
        return { opened, closed }
      },
    }
  }
  async function signIn(b: ReturnType<typeof browser>, email = DANA, desk = 1) {
    expect(await b.client.requestCode(email)).toEqual({ ok: true, value: { resendAfterSec: 30 } })
    expect(await b.client.verifyCode(email, lastCode(email))).toMatchObject({ ok: true })
    expect(await b.client.selectDesk(desk)).toEqual({ ok: true, value: null })
  }
  const audit = async () =>
    (await db.db.selectFrom('audit_log').select(['action', 'actor_id', 'desk']).where('action', 'like', 'auth.%')
      .orderBy('id').execute()).map((r) => `${r.action} ${r.actor_id} ${r.desk}`)

  it('signs in, locks, unlocks and signs out, with every step in the audit trail', async () => {
    const b = browser()
    await b.client.requestCode(' Dana@Example.com ')
    expect(await b.client.verifyCode('DANA@example.com', lastCode())).toEqual({
      ok: true, value: { operator: { id: 'op-1', name: 'Dana Ruiz', desks: [1, 2] } },
    })
    expect([...b.jar.keys()]).toEqual(['noc_pending'])
    expect((await b.socket()).opened).toBe(401) // verified, but not on a desk yet

    expect(await b.client.selectDesk(3)).toMatchObject({ error: { code: 'NOT_FOUND' } })
    expect(await b.client.selectDesk(2)).toEqual({ ok: true, value: null })
    expect([...b.jar.keys()]).toEqual(['noc_session'])
    for (const c of b.setCookies) {
      for (const attr of ['HttpOnly', 'Secure', 'SameSite=Strict', 'Path=/api']) expect(c).toContain(attr)
    }

    expect(await b.client.lock()).toEqual({ ok: true, value: null })
    pass(31)
    const before = b.jar.get('noc_session')
    await b.client.requestCode(DANA)
    expect(await b.client.verifyCode(DANA, lastCode())).toMatchObject({ ok: true })
    expect([...b.jar]).toEqual([['noc_session', before]]) // same session, no desk re-pick

    expect(await b.client.signOut()).toEqual({ ok: true, value: null })
    expect(b.jar.size).toBe(0)
    expect(await b.client.signOut()).toEqual({ ok: true, value: null }) // always succeeds
    expect(await b.client.lock()).toMatchObject({ error: { code: 'INVALID_STATE' } })
    expect(await audit()).toEqual([
      'auth.sign_in op-1 2', 'auth.lock op-1 2', 'auth.unlock op-1 2', 'auth.sign_out op-1 2',
    ])
  })

  it('keeps neither the code nor the cookie in the database', async () => {
    const b = browser()
    await signIn(b)
    const { rows } = await db.pool.query(
      'SELECT (SELECT json_agg(c)::text FROM auth_codes c) || (SELECT json_agg(s)::text FROM sessions s) AS dump')
    expect(rows[0].dump).not.toContain(b.jar.get('noc_session'))
    const { code_hash } = await db.db.selectFrom('auth_codes').select('code_hash').executeTakeFirstOrThrow()
    expect(code_hash).not.toBe(lastCode())
  })

  it('a code works once, for 10 minutes, and only the newest one', async () => {
    const b = browser()
    await signIn(b)
    const used = lastCode()
    const other = browser()
    expect(await other.client.verifyCode(DANA, used)).toMatchObject({ error: { code: 'INVALID_CODE', attemptsLeft: 2 } })

    pass(31)
    await other.client.requestCode(DANA)
    const older = lastCode()
    pass(31)
    await other.client.requestCode(DANA)
    if (older !== lastCode()) {
      expect(await other.client.verifyCode(DANA, older)).toMatchObject({ error: { code: 'CODE_EXPIRED' } })
    }
    pass(10 * 60)
    expect(await other.client.verifyCode(DANA, lastCode())).toMatchObject({ error: { code: 'CODE_EXPIRED' } })
    // Neither counted as a wrong attempt.
    expect(await other.client.verifyCode(DANA, wrong())).toMatchObject({ error: { code: 'INVALID_CODE', attemptsLeft: 1 } })
  })

  it('spaces codes 30 s apart, and allows 5 in any rolling hour', async () => {
    const { client, fetch: f, base } = browser()
    const post = () => f(`${base}/auth/code`, {
      method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ email: DANA }),
    })
    await client.requestCode(DANA)
    pass(10)
    const soon = await post()
    expect([soon.status, soon.headers.get('Retry-After')]).toEqual([429, '20'])
    expect(await soon.json()).toMatchObject({ error: { code: 'RESEND_TOO_SOON', retryAfterSec: 20 } })

    pass(40 * 60 - 10) // 1 code at 0:00, 4 from 0:40
    for (let i = 0; i < 4; i++) {
      expect(await client.requestCode(DANA)).toMatchObject({ ok: true })
      pass(60)
    }
    expect(await client.requestCode(DANA)).toMatchObject({ error: { code: 'RATE_LIMITED', retryAfterSec: 16 * 60 } })
    pass(16 * 60) // the first ages out: room for one, where a fixed window would allow 5
    expect(await client.requestCode(DANA)).toMatchObject({ ok: true })
    pass(31)
    expect(await client.requestCode(DANA)).toMatchObject({ error: { code: 'RATE_LIMITED' } })
  })

  it('3 wrong codes burn the code and lock the email for 15 minutes', async () => {
    const { client } = browser()
    await client.requestCode(DANA)
    expect(await client.verifyCode(DANA, wrong())).toMatchObject({ error: { code: 'INVALID_CODE', attemptsLeft: 2 } })
    expect(await client.verifyCode(DANA, wrong())).toMatchObject({ error: { code: 'INVALID_CODE', attemptsLeft: 1 } })
    expect(await client.verifyCode(DANA, wrong())).toMatchObject({ error: { code: 'EMAIL_LOCKED', retryAfterSec: 900 } })
    expect(await client.verifyCode(DANA, lastCode())).toMatchObject({ error: { code: 'EMAIL_LOCKED' } })
    expect(await client.requestCode(DANA)).toMatchObject({ error: { code: 'EMAIL_LOCKED' } })
    expect(await client.requestCode(SAM)).toMatchObject({ ok: true }) // per email
    expect(await audit()).toEqual(['auth.email_locked op-1 null'])
    pass(15 * 60)
    await signIn(browser())
  })

  it('parallel guesses cannot get past the 3-attempt limit', async () => {
    const { client } = browser()
    await client.requestCode(DANA)
    const guesses = await Promise.all(Array.from({ length: 8 }, () => client.verifyCode(DANA, wrong())))
    const codes = guesses.map((g) => (g.ok ? 'ok' : g.error.code)).sort()
    expect(codes).toEqual([...Array(6).fill('EMAIL_LOCKED'), 'INVALID_CODE', 'INVALID_CODE'])
  })

  it('answers an unknown email exactly like an operator, but sends nothing', async () => {
    const run = async (email: string) => {
      const { client } = browser()
      return [
        await client.requestCode(email), await client.requestCode(email),
        await client.verifyCode(email, 'abc'), await client.verifyCode(email, 'abc'), await client.verifyCode(email, 'abc'),
        await client.requestCode(email),
      ]
    }
    expect(await run(NOBODY)).toEqual(await run(DANA))
    expect(mails.map((m) => m.email)).toEqual([DANA])
  })

  it('refuses a malformed body with 400', async () => {
    const { fetch: f, base } = browser()
    const bodies: [string, string][] = [
      ['code', '{}'], ['code', '{"email":" "}'], ['code', '{"email":"a\\u0000@b.c"}'], ['code', '{"email":'],
      ['verify', '{"email":"a@b.c"}'], ['verify', '{"email":"a@b.c","code":123456}'], ['desk', '{"deskId":"1"}'],
    ]
    for (const [path, body] of bodies) {
      const res = await f(`${base}/auth/${path}`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body })
      expect([path, body, res.status]).toEqual([path, body, 400])
      expect(await res.json()).toMatchObject({ ok: false, error: { code: 'BAD_REQUEST' } })
    }
  })

  it('a desk needs a verified code, used within 10 minutes', async () => {
    const b = browser()
    expect(await b.client.selectDesk(1)).toMatchObject({ error: { code: 'INVALID_STATE' } })
    await b.client.requestCode(DANA)
    await b.client.verifyCode(DANA, lastCode())
    const pending = b.jar.get('noc_pending')!
    pass(10 * 60)
    expect(await b.client.selectDesk(1)).toMatchObject({ error: { code: 'INVALID_STATE' } })
    // And the pending cookie is no session, whatever name it's sent under.
    b.jar.set('noc_session', pending)
    expect((await b.socket()).opened).toBe(401)
  })

  it('opens the socket with a session only, and closes it with 4401 on sign-out', async () => {
    expect((await browser().socket()).opened).toBe(401)
    const b = browser()
    await signIn(b)
    const copied = b.jar.get('noc_session')!
    const s = await b.socket()
    expect(s.opened).toBe('open')
    await b.client.signOut()
    expect(await s.closed).toBe(4401)
    b.jar.set('noc_session', copied) // a copied cookie doesn't outlive the sign-out
    expect((await b.socket()).opened).toBe(401)
  })

  it('ends a session after 24 hours, closing its socket', async () => {
    const b = browser()
    await signIn(b)
    pass(24 * 3600 - 1)
    const s = await b.socket()
    expect(s.opened).toBe('open')
    expect(await s.closed).toBe(4401) // 1 s of real time later
    pass(1)
    expect((await b.socket()).opened).toBe(401)
  })

  it('another operator signing in on the same browser ends the first session', async () => {
    const b = browser()
    await signIn(b)
    const s = await b.socket()
    await signIn(b, SAM, 3)
    expect(await s.closed).toBe(4401)
    expect(await audit()).toEqual(['auth.sign_in op-1 1', 'auth.sign_out op-1 1', 'auth.sign_in op-2 3'])
  })

  it('sessions survive a server restart, unless the config no longer allows them', async () => {
    const dana = browser()
    const sam = browser()
    await signIn(dana, DANA, 2)
    await signIn(sam, SAM, 3)
    await app.close()
    await applyConfig(db.db, { operators: [{ ...config.operators[0]!, desks: [2] }], sites: [] }, 'v2')
    app = await start()
    expect((await dana.socket()).opened).toBe('open')
    expect((await sam.socket()).opened).toBe(401)
  })
})
