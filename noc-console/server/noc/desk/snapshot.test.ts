/**
 * Server plan, step 3: GET /api/snapshot (API-CONTRACT.md §2c) against a real
 * Postgres, and the console's own store loading it over real HTTP and
 * WebSocket, including what happens when the server ends the session (§2e).
 */
import type { AddressInfo } from 'node:net'
import type { FastifyInstance } from 'fastify'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import WebSocket from 'ws'
import { HttpNocClient, type SocketLike } from '../../../src/api/http/HttpNocClient.ts'
import type { ClosedIncidentSummary, LadderState, LedgerEvent, Snapshot } from '../../../src/api/types.ts'
import { NocStore } from '../../../src/store/store.ts'
import { buildApp } from '../app.ts'
import type { Db } from '../db/connect.ts'
import { applyConfig, type NocConfig } from '../seed.ts'
import { TEST_DATABASE_URL, testDb } from '../testDb.ts'

const DANA = 'dana@example.com'
const SAM = 'sam@example.com'
const config: NocConfig = {
  operators: [
    { id: 'op-1', name: 'Dana Ruiz', email: DANA, desks: [1, 2] },
    { id: 'op-2', name: 'Sam Patel', email: SAM, desks: [2] },
  ],
  sites: [
    {
      id: 'vaughan', name: '12 Example Rd', locality: 'Vaughan', timeZone: 'America/Toronto',
      cameras: [
        { id: '07', name: 'Gate / driveway', stream: 'cam07', subStream: 'cam07_sub' },
        { id: '08', name: 'Loading bay', masked: true },
      ],
    },
    {
      id: 'hope', name: '138 Hope St N', locality: 'Port Hope',
      ladderStages: [{ index: 0, name: 'Talk-down', atSec: 0 }, { index: 3, name: 'Dispatch' }],
      cameras: [{ id: '01', name: 'Front' }],
    },
  ],
}

describe.skipIf(!TEST_DATABASE_URL)('the snapshot on the database', () => {
  let db: Db
  let app: FastifyInstance
  let clock: number
  let mails: { email: string; code: string }[]
  const stores: NocStore[] = []

  beforeEach(async () => {
    db = await testDb()
    await applyConfig(db.db, config, 'v1')
    clock = Date.parse('2026-12-16T14:00:00Z')
    mails = []
    app = await buildApp({
      db,
      now: () => new Date(clock),
      mailer: { sendCode: async (to, code) => void mails.push({ email: to.email, code }) },
    })
    await app.listen({ host: '127.0.0.1', port: 0 })
  })
  afterEach(async () => {
    for (const s of stores.splice(0)) s.disconnect()
    await app.close()
    await db.close()
  })

  const port = () => (app.server.address() as AddressInfo).port
  const iso = (msAgo: number) => new Date(clock - msAgo).toISOString()
  const MIN = 60_000

  /** One browser: the console's own client, with a cookie jar for fetch and the socket. */
  function browser() {
    const jar = new Map<string, string>()
    const cookie = () => [...jar].map(([k, v]) => `${k}=${v}`).join('; ')
    const f: typeof fetch = async (input, init) => {
      const headers = new Headers(init?.headers)
      if (jar.size) headers.set('cookie', cookie())
      const res = await fetch(input, { ...init, headers })
      for (const c of res.headers.getSetCookie()) {
        const [k, v] = c.split(';')[0]!.split('=') as [string, string]
        if (v) jar.set(k, v)
        else jar.delete(k)
      }
      return res
    }
    const client = new HttpNocClient({
      baseUrl: `http://127.0.0.1:${port()}/api`,
      eventsUrl: `ws://127.0.0.1:${port()}/api/events`,
      fetch: f,
      createSocket: (url) => new WebSocket(url, { headers: { cookie: cookie() } }) as unknown as SocketLike,
      reconnect: { minMs: 50, maxMs: 200 },
    })
    return { jar, client, fetch: f }
  }

  async function verify(b: ReturnType<typeof browser>, email: string) {
    expect((await b.client.requestCode(email)).ok).toBe(true)
    const code = mails.filter((m) => m.email === email).at(-1)!.code
    const v = await b.client.verifyCode(email, code)
    if (!v.ok) throw new Error(v.error.message)
    return v.value.operator
  }
  async function signIn(email = DANA, desk = 1) {
    const b = browser()
    await verify(b, email)
    expect((await b.client.selectDesk(desk)).ok).toBe(true)
    return b
  }
  const snapshot = async (b: ReturnType<typeof browser>): Promise<Snapshot> => b.client.getSnapshot()

  async function until(cond: () => boolean, ms = 3000) {
    const end = Date.now() + ms
    while (!cond()) {
      if (Date.now() > end) throw new Error('timed out waiting for condition')
      await new Promise((r) => setTimeout(r, 20))
    }
  }

  /* ---------- Rows the next PRs will write; here, by hand ---------- */

  const ladder = (incidentId: string): LadderState => ({
    incidentId, status: 'running', firedStage: 0, startedAt: iso(MIN),
    stages: [{ index: 0, name: 'Talk-down', atSec: 0 }, { index: 3, name: 'Dispatch' }],
  })

  async function alert(id: string, state: 'new' | 'working' | 'held' | 'closed', raisedMsAgo: number) {
    await db.db.insertInto('alerts').values({
      id, site_id: 'vaughan', camera_id: '07', severity: 2, state, title: `Person at gate (${id})`,
      raised_at: iso(raisedMsAgo), confidence: 0.875, inside_property_line: true,
      risk_factors: JSON.stringify([{ label: 'Inside the line', weight: 'high' }]),
      subject: JSON.stringify({ colour: 'dark jacket' }), detections: null, suppressed_reason: null, track_id: null,
    }).execute()
  }

  async function incident(id: string, alertId: string, desk: number, lane: 0 | 1 | 2, extra: {
    operator?: string; openedMsAgo?: number; closedMsAgo?: number; focused?: boolean; visits?: number; notes?: number
  } = {}) {
    await db.db.insertInto('incidents').values({
      id, alert_id: alertId, site_id: 'vaughan', camera_id: '07', operator_id: extra.operator ?? 'op-1', desk,
      opened_at: iso(extra.openedMsAgo ?? 2 * MIN),
      closed_at: extra.closedMsAgo === undefined ? null : new Date(clock - extra.closedMsAgo),
      lane_index: lane, ladder: JSON.stringify(ladder(id)), operator_owned: true, attended_sec: 40,
      focused_since: extra.focused ? new Date(clock - 10_000) : null,
      unattended_since: extra.focused ? null : new Date(clock - 30_000),
      visits: extra.visits ?? 1, note_count: extra.notes ?? 0, memo: null, next_steps: ['police'],
    }).execute()
  }

  async function seal(incidentId: string, alertTitle: string, attendedSec: number, totalSec: number) {
    const summary: ClosedIncidentSummary = {
      incidentId, siteId: 'vaughan', alertTitle, severity: 2, insidePropertyLine: true,
      openedAt: iso(totalSec * 1000), closedAt: iso(0), attendedSec, totalSec,
      memo: 'Left after the announcement.', nextSteps: [], operator: { id: 'op-1', name: 'Dana Ruiz', desk: 1 },
    }
    await db.db.insertInto('records').values({
      incident_id: incidentId, summary: JSON.stringify(summary), report: JSON.stringify({}),
    }).execute()
    return summary
  }

  /* ---------- Tests ---------- */

  it('needs a session', async () => {
    const res = await fetch(`http://127.0.0.1:${port()}/api/snapshot`)
    expect(res.status).toBe(401)
    expect(await res.json()).toMatchObject({ ok: false, error: { code: 'UNAUTHENTICATED' } })
    expect(res.headers.get('cache-control')).toBe('no-store')

    // Verified, but no desk picked yet: still no snapshot.
    const b = browser()
    await verify(b, DANA)
    await expect(b.client.getSnapshot()).rejects.toMatchObject({ code: 'UNAUTHENTICATED' })
  })

  it('opens on an empty desk: the operator, the shift, and the sites and cameras of the config', async () => {
    const s = await snapshot(await signIn(DANA, 2))
    expect(s).toEqual({
      serverTime: iso(0),
      shift: {
        startedAt: iso(0),
        operator: { id: 'op-1', name: 'Dana Ruiz', desk: 2 },
        camerasEnrolled: 3,
        speakersReachable: 0,
      },
      sites: [
        {
          id: 'hope', name: '138 Hope St N', locality: 'Port Hope', cameraIds: ['01'],
          ladderStages: [{ index: 0, name: 'Talk-down', atSec: 0 }, { index: 3, name: 'Dispatch' }],
        },
        { id: 'vaughan', name: '12 Example Rd', locality: 'Vaughan', cameraIds: ['07', '08'], timeZone: 'America/Toronto' },
      ],
      cameras: [
        { id: '01', siteId: 'hope', name: 'Front', status: 'live' },
        // No video links until the server proxies video (step 5).
        { id: '07', siteId: 'vaughan', name: 'Gate / driveway', status: 'live' },
        { id: '08', siteId: 'vaughan', name: 'Loading bay', status: 'live', masked: true },
      ],
      alerts: [], incidents: [], watch: [], ledger: [], evidence: [], transcript: [],
      stats: { closedAttendedSec: 0, closedUnattendedSec: 0, visits: 0, notes: 0 },
      closedThisShift: [],
      micOwnerIncidentId: null,
      focusIncidentId: null,
      pages: [],
      speaker: { mode: 'idle', label: 'Silent' },
    } satisfies Snapshot)
  })

  it('shows camera health once there is some, and leaves out cameras the config removed', async () => {
    await db.db.insertInto('camera_health').values([
      { site_id: 'vaughan', camera_id: '07', status: 'offline', down_since: new Date(clock - 5 * MIN) },
      { site_id: 'vaughan', camera_id: '08', status: 'motion', down_since: null },
    ]).execute()
    await applyConfig(db.db, { ...config, sites: config.sites.slice(0, 1) }, 'v2')

    const s = await snapshot(await signIn())
    expect(s.sites.map((x) => x.id)).toEqual(['vaughan'])
    expect(s.cameras).toEqual([
      { id: '07', siteId: 'vaughan', name: 'Gate / driveway', status: 'offline', downSince: iso(5 * MIN) },
      { id: '08', siteId: 'vaughan', name: 'Loading bay', status: 'motion', masked: true },
    ])
    expect(s.shift.camerasEnrolled).toBe(2)
  })

  it('shares the alert queue, and gives each desk only its own lanes', async () => {
    await alert('a-new', 'new', 1 * MIN)
    await alert('a-held', 'held', 3 * MIN)
    await alert('a-mine', 'working', 4 * MIN)
    await alert('a-theirs', 'working', 5 * MIN)
    await alert('a-done', 'closed', 6 * MIN)
    await incident('i-mine', 'a-mine', 1, 1, { focused: true, visits: 2, notes: 1 })
    await incident('i-theirs', 'a-theirs', 2, 0, { operator: 'op-2' })
    const note = (id: string, incidentId: string): LedgerEvent =>
      ({ id, incidentId, at: iso(MIN), kind: 'note', text: `Note on ${incidentId}`, tPlusSec: 60 })
    await db.db.insertInto('incident_events').values([
      { incident_id: 'i-mine', stream: 'ledger', body: JSON.stringify(note('l1', 'i-mine')) },
      { incident_id: 'i-theirs', stream: 'ledger', body: JSON.stringify(note('l2', 'i-theirs')) },
      {
        incident_id: 'i-mine', stream: 'transcript',
        body: JSON.stringify({ id: 't1', at: iso(MIN), speaker: 'ai', incidentId: 'i-mine', text: 'You are on camera.' }),
      },
    ]).execute()

    const dana = await snapshot(await signIn(DANA, 1))
    const sam = await snapshot(await signIn(SAM, 2))

    // Every desk: every open alert, oldest first; the closed one is History's.
    for (const s of [dana, sam]) expect(s.alerts.map((a) => a.id)).toEqual(['a-theirs', 'a-mine', 'a-held', 'a-new'])
    expect(dana.alerts.find((a) => a.id === 'a-new')).toEqual({
      id: 'a-new', siteId: 'vaughan', cameraId: '07', severity: 2, state: 'new', title: 'Person at gate (a-new)',
      raisedAt: iso(MIN), confidence: 0.875, insidePropertyLine: true,
      riskFactors: [{ label: 'Inside the line', weight: 'high' }], subject: { colour: 'dark jacket' },
    })

    expect(dana.incidents).toEqual([{
      id: 'i-mine', alertId: 'a-mine', siteId: 'vaughan', cameraId: '07', openedAt: iso(2 * MIN), laneIndex: 1,
      ladder: ladder('i-mine'), operatorOwned: true, attendedSec: 40, focusedSince: iso(10_000), unattendedSince: null,
      escalationAcked: false, visits: 2, noteCount: 1, siren: false, strobe: false, nextSteps: ['police'],
    }])
    expect(dana.focusIncidentId).toBe('i-mine')
    expect(dana.ledger.map((e) => e.id)).toEqual(['l1'])
    expect(dana.transcript.map((e) => e.id)).toEqual(['t1'])
    expect(dana.stats).toMatchObject({ visits: 2, notes: 1 })

    expect(sam.incidents.map((i) => i.id)).toEqual(['i-theirs'])
    expect(sam.focusIncidentId).toBeNull()
    expect(sam.ledger.map((e) => e.id)).toEqual(['l2'])
    expect(sam.transcript).toEqual([])
  })

  it('counts the shift from the desk pick', async () => {
    await alert('a1', 'closed', 60 * MIN)
    await alert('a2', 'closed', 30 * MIN)
    await alert('a3', 'closed', 20 * MIN)
    // Closed before this sign-in: an earlier shift.
    await incident('i1', 'a1', 1, 0, { openedMsAgo: 60 * MIN, closedMsAgo: 50 * MIN, visits: 5, notes: 5 })
    await seal('i1', 'Earlier shift', 100, 600)

    const b = await signIn(DANA, 1)
    clock += 20 * MIN
    await incident('i2', 'a2', 1, 0, { openedMsAgo: 15 * MIN, closedMsAgo: 10 * MIN, visits: 2, notes: 1 })
    const first = await seal('i2', 'First', 120, 300)
    clock += 1 * MIN
    await incident('i3', 'a3', 1, 0, { openedMsAgo: 5 * MIN, closedMsAgo: 1 * MIN, visits: 1, notes: 2 })
    const second = await seal('i3', 'Second', 200, 180)

    const s = await snapshot(b)
    expect(s.closedThisShift).toEqual([second, first]) // newest first
    expect(s.stats).toEqual({ closedAttendedSec: 320, closedUnattendedSec: 180, visits: 3, notes: 3 })
    expect(s.shift.startedAt).toBe(iso(21 * MIN))

    // Another desk's shift is its own.
    const other = await snapshot(await signIn(DANA, 2))
    expect(other.closedThisShift).toEqual([])
  })

  it('lists desk pages not yet acknowledged', async () => {
    await db.db.insertInto('desk_pages').values([
      { desk: 3, paged_at: new Date(clock - 2 * MIN), reason: 'Lane limit reached', acknowledged_at: null },
      { desk: 2, paged_at: new Date(clock - 9 * MIN), reason: 'Old page', acknowledged_at: new Date(clock - 8 * MIN) },
    ]).execute()
    const s = await snapshot(await signIn())
    expect(s.pages).toEqual([{ desk: 3, pagedAt: iso(2 * MIN), reason: 'Lane limit reached' }])
  })

  /* ---------- The console's store, end to end ---------- */

  async function storeSignedIn() {
    const b = browser()
    const store = new NocStore(b.client, { connectAfterSignIn: true })
    stores.push(store)
    const operator = await verify(b, DANA)
    expect((await store.selectDesk(1, operator, DANA)).ok).toBe(true)
    return { b, store }
  }

  it('opens the console: the store loads the snapshot once its socket is open', async () => {
    await alert('a-new', 'new', MIN)
    const { store } = await storeSignedIn()
    const s = store.getState()
    expect(s.auth.status).toBe('active')
    expect(s.server?.shift.operator).toEqual({ id: 'op-1', name: 'Dana Ruiz', desk: 1 })
    expect(s.server?.alerts.map((a) => a.id)).toEqual(['a-new'])
    expect(s.connection.status).toBe('online')
  })

  it('goes back to sign-in, saying why, when the session ends elsewhere (socket 4401)', async () => {
    const { b, store } = await storeSignedIn()
    // Signed out from another tab of the same browser: same cookie, not through this store.
    await b.fetch(`http://127.0.0.1:${port()}/api/auth/sign-out`, { method: 'POST' })
    await until(() => store.getState().auth.status === 'signed-out')
    expect(store.getState().server).toBeNull()
    expect(store.getState().ui.signInNotice).toMatch(/session has ended/)

    // The next sign-in clears it.
    clock += 31_000 // the resend spacing (§2b)
    const operator = await verify(b, DANA)
    expect((await store.selectDesk(1, operator, DANA)).ok).toBe(true)
    expect(store.getState().ui.signInNotice).toBeNull()
    expect(store.getState().server).not.toBeNull()
  })

  it('goes back to sign-in when the session expired while the socket was down', async () => {
    const { store } = await storeSignedIn()
    // Like a laptop asleep overnight: the connection drops, and by the time
    // it comes back the 24 h are over, so the upgrade is refused with 401.
    clock += 25 * 60 * MIN
    for (const ws of app.websocketServer.clients) ws.terminate()
    await until(() => store.getState().auth.status === 'signed-out')
    expect(store.getState().server).toBeNull()
    expect(store.getState().ui.signInNotice).toMatch(/session has ended/)
  })

  it('a plain sign-out shows no notice', async () => {
    const { store } = await storeSignedIn()
    expect((await store.signOut()).ok).toBe(true)
    expect(store.getState().auth.status).toBe('signed-out')
    expect(store.getState().ui.signInNotice).toBeNull()
  })
})
