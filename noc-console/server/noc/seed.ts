/**
 * Operators, sites, cameras and zones come from one JSON config file
 * (Yassine, 10 Dec: a config file or SQL seed, no admin screen). The server
 * loads it at every start, so editing the file and restarting is how they
 * change. What's in the file is inserted or updated. What's no longer there
 * is marked inactive, not deleted: past alerts, incidents and the audit
 * trail still point at it.
 *
 * Shape: deploy/noc.config.example.json. No secrets in the file: a site's
 * A1000 key appears only as its sha256 (`npm run server:site-key`).
 */
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import type { Kysely } from 'kysely'
import type { LadderStageDef } from '../../src/api/types.ts'
import type { Database } from './db/schema.ts'

export interface ZoneConfig {
  id: string
  name: string
  insidePropertyLine?: boolean
}

export interface CameraConfig {
  id: string
  name: string
  /** go2rtc stream names. Absent: the camera has no video. */
  stream?: string
  subStream?: string
  masked?: boolean
  zones?: ZoneConfig[]
}

export interface SiteConfig {
  id: string
  name: string
  locality: string
  timeZone?: string
  ladderStages?: LadderStageDef[]
  /** sha256 (hex) of the site's A1000 API key. Absent: the site can't send events. */
  apiKeySha256?: string
  cameras: CameraConfig[]
}

export interface OperatorConfig {
  id: string
  name: string
  email: string
  desks: number[]
}

export interface NocConfig {
  operators: OperatorConfig[]
  sites: SiteConfig[]
}

export class ConfigError extends Error {}

/* ---------- Validation: every problem at once, with where it is ---------- */

const ID = /^[A-Za-z0-9_-]{1,64}$/
const SHA256 = /^[0-9a-f]{64}$/
const EMAIL = /^[^\s@]+@[^\s@]+\.[^\s@]+$/

function isZone(tz: string): boolean {
  try {
    new Intl.DateTimeFormat('en', { timeZone: tz })
    return true
  } catch {
    return false
  }
}

export function validateConfig(raw: unknown): NocConfig {
  const errors: string[] = []
  const obj = (v: unknown): v is Record<string, unknown> => typeof v === 'object' && v !== null && !Array.isArray(v)
  const need = (cond: boolean, msg: string) => {
    if (!cond) errors.push(msg)
    return cond
  }
  const str = (o: Record<string, unknown>, k: string, at: string, re?: RegExp) =>
    need(typeof o[k] === 'string' && (o[k] as string).trim() !== '' && (!re || re.test(o[k] as string)),
      `${at}.${k}: ${re ? 'missing or not in the expected format' : 'must be a non-empty string'}`)
  const optStr = (o: Record<string, unknown>, k: string, at: string) =>
    o[k] === undefined || need(typeof o[k] === 'string', `${at}.${k}: must be a string`)
  const optBool = (o: Record<string, unknown>, k: string, at: string) =>
    o[k] === undefined || need(typeof o[k] === 'boolean', `${at}.${k}: must be true or false`)
  const unique = (ids: unknown[], at: string) => {
    const seen = new Set<unknown>()
    for (const id of ids) {
      need(!seen.has(id), `${at}: id "${String(id)}" appears twice`)
      seen.add(id)
    }
  }

  if (!obj(raw)) throw new ConfigError('Config: the file must hold one JSON object')
  if (need(Array.isArray(raw.operators), 'operators: must be a list')) {
    const ops = raw.operators as unknown[]
    ops.forEach((op, i) => {
      const at = `operators[${i}]`
      if (!need(obj(op), `${at}: must be an object`)) return
      const o = op as Record<string, unknown>
      str(o, 'id', at, ID)
      str(o, 'name', at)
      str(o, 'email', at, EMAIL)
      need(Array.isArray(o.desks) && o.desks.length > 0 &&
        o.desks.every((d) => Number.isInteger(d) && (d as number) >= 1 && (d as number) <= 4),
        `${at}.desks: a non-empty list of desk numbers 1-4`)
    })
    unique(ops.map((o) => obj(o) && o.id), 'operators')
    unique(ops.map((o) => obj(o) && typeof o.email === 'string' && o.email.toLowerCase()), 'operators (email)')
  }
  if (need(Array.isArray(raw.sites), 'sites: must be a list')) {
    const sites = raw.sites as unknown[]
    sites.forEach((s, i) => {
      const at = `sites[${i}]`
      if (!need(obj(s), `${at}: must be an object`)) return
      const site = s as Record<string, unknown>
      str(site, 'id', at, ID)
      str(site, 'name', at)
      str(site, 'locality', at)
      if (optStr(site, 'timeZone', at) && typeof site.timeZone === 'string') {
        need(isZone(site.timeZone), `${at}.timeZone: "${site.timeZone}" is not an IANA zone`)
      }
      if (site.apiKeySha256 !== undefined) str(site, 'apiKeySha256', at, SHA256)
      if (site.ladderStages !== undefined) {
        need(Array.isArray(site.ladderStages) && site.ladderStages.every((st, j) =>
          obj(st) && st.index === j && typeof st.name === 'string' &&
          (st.atSec === undefined || (typeof st.atSec === 'number' && st.atSec >= 0))),
          `${at}.ladderStages: stages with index 0,1,2,3 in order, a name, and atSec >= 0 when present`)
      }
      if (!need(Array.isArray(site.cameras), `${at}.cameras: must be a list`)) return
      const cams = site.cameras as unknown[]
      cams.forEach((c, j) => {
        const cat = `${at}.cameras[${j}]`
        if (!need(obj(c), `${cat}: must be an object`)) return
        const cam = c as Record<string, unknown>
        str(cam, 'id', cat, ID)
        str(cam, 'name', cat)
        optStr(cam, 'stream', cat)
        optStr(cam, 'subStream', cat)
        optBool(cam, 'masked', cat)
        if (cam.zones === undefined) return
        if (!need(Array.isArray(cam.zones), `${cat}.zones: must be a list`)) return
        const zones = cam.zones as unknown[]
        zones.forEach((z, k) => {
          const zat = `${cat}.zones[${k}]`
          if (!need(obj(z), `${zat}: must be an object`)) return
          str(z as Record<string, unknown>, 'id', zat, ID)
          str(z as Record<string, unknown>, 'name', zat)
          optBool(z as Record<string, unknown>, 'insidePropertyLine', zat)
        })
        unique(zones.map((z) => obj(z) && z.id), `${cat}.zones`)
      })
      unique(cams.map((c) => obj(c) && c.id), `${at}.cameras`)
    })
    unique(sites.map((s) => obj(s) && s.id), 'sites')
  }
  if (errors.length) throw new ConfigError(`Config has ${errors.length} problem(s):\n  ${errors.join('\n  ')}`)
  return raw as unknown as NocConfig
}

export async function readConfig(path: string): Promise<{ config: NocConfig; sha256: string }> {
  let text: string
  try {
    text = await readFile(path, 'utf8')
  } catch (e) {
    throw new ConfigError(`Config: can't read ${path}: ${(e as Error).message}`)
  }
  let raw: unknown
  try {
    raw = JSON.parse(text)
  } catch (e) {
    throw new ConfigError(`Config: ${path} is not valid JSON: ${(e as Error).message}`)
  }
  return { config: validateConfig(raw), sha256: createHash('sha256').update(text).digest('hex') }
}

/* ---------- Loading ---------- */

export interface SeedCounts {
  operators: number
  sites: number
  cameras: number
  zones: number
}

/** One transaction: the database never holds half a config. */
export async function applyConfig(db: Kysely<Database>, config: NocConfig, sha256: string): Promise<SeedCounts> {
  return db.transaction().execute(async (tx) => {
    const now = new Date()
    const opIds = config.operators.map((o) => o.id)
    for (const op of config.operators) {
      const row = { id: op.id, name: op.name.trim(), email: op.email.trim().toLowerCase() }
      await tx.insertInto('operators').values(row)
        .onConflict((oc) => oc.column('id').doUpdateSet({ ...row, active: true, updated_at: now }))
        .execute()
      await tx.deleteFrom('operator_desks').where('operator_id', '=', op.id).execute()
      await tx.insertInto('operator_desks')
        .values([...new Set(op.desks)].map((desk) => ({ operator_id: op.id, desk })))
        .execute()
    }
    let q = tx.updateTable('operators').set({ active: false, updated_at: now }).where('active', '=', true)
    if (opIds.length) q = q.where('id', 'not in', opIds)
    await q.execute()

    let cameras = 0
    let zones = 0
    for (const s of config.sites) {
      const site = {
        id: s.id,
        name: s.name,
        locality: s.locality,
        time_zone: s.timeZone ?? null,
        ladder_stages: s.ladderStages ? JSON.stringify(s.ladderStages) : null,
        api_key_hash: s.apiKeySha256 ?? null,
      }
      await tx.insertInto('sites').values(site)
        .onConflict((oc) => oc.column('id').doUpdateSet({ ...site, active: true, updated_at: now }))
        .execute()
      for (const c of s.cameras) {
        const cam = {
          site_id: s.id,
          id: c.id,
          name: c.name,
          stream: c.stream ?? null,
          sub_stream: c.subStream ?? null,
          masked: c.masked ?? false,
        }
        await tx.insertInto('cameras').values(cam)
          .onConflict((oc) => oc.columns(['site_id', 'id']).doUpdateSet({ ...cam, active: true, updated_at: now }))
          .execute()
        cameras++
        const zoneIds = (c.zones ?? []).map((z) => z.id)
        for (const z of c.zones ?? []) {
          const zone = {
            site_id: s.id,
            camera_id: c.id,
            id: z.id,
            name: z.name,
            inside_property_line: z.insidePropertyLine ?? false,
          }
          await tx.insertInto('zones').values(zone)
            .onConflict((oc) => oc.columns(['site_id', 'camera_id', 'id']).doUpdateSet({ ...zone, active: true }))
            .execute()
          zones++
        }
        let zq = tx.updateTable('zones').set({ active: false })
          .where('site_id', '=', s.id).where('camera_id', '=', c.id).where('active', '=', true)
        if (zoneIds.length) zq = zq.where('id', 'not in', zoneIds)
        await zq.execute()
      }
      const camIds = s.cameras.map((c) => c.id)
      let cq = tx.updateTable('cameras').set({ active: false, updated_at: now })
        .where('site_id', '=', s.id).where('active', '=', true)
      if (camIds.length) cq = cq.where('id', 'not in', camIds)
      await cq.execute()
    }
    const siteIds = config.sites.map((s) => s.id)
    let sq = tx.updateTable('sites').set({ active: false, updated_at: now }).where('active', '=', true)
    if (siteIds.length) sq = sq.where('id', 'not in', siteIds)
    await sq.execute()
    // A site gone from the file takes its cameras with it.
    let gone = tx.updateTable('cameras').set({ active: false, updated_at: now }).where('active', '=', true)
    if (siteIds.length) gone = gone.where('site_id', 'not in', siteIds)
    await gone.execute()

    const counts = { operators: config.operators.length, sites: config.sites.length, cameras, zones }
    await tx.insertInto('audit_log').values({
      actor_kind: 'system',
      actor_id: 'config',
      desk: null,
      action: 'config.load',
      target: null,
      detail: JSON.stringify({ ...counts, sha256 }),
    }).execute()
    return counts
  })
}
