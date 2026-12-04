import type { Alert, Camera, Incident } from '../api/types'
import { WALL_LIVE_MAX } from './constants'
import { derivePriority } from './rules'
import { streamUrlFor } from './video'

/**
 * Which wall tiles play live (Yassine, 3 Dec). Everything else shows its
 * still. In order, up to `max`:
 *
 *   1. cameras an open lane is working, lane A first;
 *   2. cameras with an alert waiting in the queue (new or held), P1 first;
 *   3. cameras with motion.
 *
 * Within the same rank, a tile that is already live stays live (`wasLive`),
 * so a new camera of equal weight doesn't make tiles flip between still and
 * video. A higher rank always wins the slot. Then wall order.
 *
 * Only cameras with something to play count: a sub (or main) stream URL and
 * not offline. Lane videos are separate and never count towards `max`.
 */
export function wallLiveCameras(
  cameras: readonly Camera[],
  server: { incidents: readonly Pick<Incident, 'cameraId' | 'laneIndex'>[]; alerts: readonly Alert[] },
  wasLive: ReadonlySet<string> = new Set(),
  max = WALL_LIVE_MAX,
): Set<string> {
  const lane = new Map<string, number>()
  for (const i of server.incidents) lane.set(i.cameraId, Math.min(lane.get(i.cameraId) ?? 3, i.laneIndex))
  const alert = new Map<string, number>()
  for (const a of server.alerts) {
    if (a.state !== 'new' && a.state !== 'held') continue
    const p = Number(derivePriority(a).slice(1))
    alert.set(a.cameraId, Math.min(alert.get(a.cameraId) ?? 9, p))
  }

  const ranked: { id: string; rank: number; key: number; sticky: number; pos: number }[] = []
  cameras.forEach((c, pos) => {
    if (c.status === 'offline' || !streamUrlFor(c, 'sub')) return
    const sticky = wasLive.has(c.id) ? 0 : 1
    if (lane.has(c.id)) ranked.push({ id: c.id, rank: 0, key: lane.get(c.id)!, sticky, pos })
    else if (alert.has(c.id)) ranked.push({ id: c.id, rank: 1, key: alert.get(c.id)!, sticky, pos })
    else if (c.status === 'motion') ranked.push({ id: c.id, rank: 2, key: 0, sticky, pos })
  })
  ranked.sort((a, b) => a.rank - b.rank || a.key - b.key || a.sticky - b.sticky || a.pos - b.pos)
  return new Set(ranked.slice(0, Math.max(0, max)).map((r) => r.id))
}

/** When tile `index` of `count` refreshes its still within each period, so
 * the wall's requests are spread evenly instead of arriving all at once. */
export function snapshotOffsetMs(index: number, count: number, periodMs: number): number {
  return count > 0 ? Math.floor((index * periodMs) / count) : 0
}
