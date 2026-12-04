import { describe, expect, it } from 'vitest'
import type { Alert, Camera } from '../api/types'
import { WALL_LIVE_MAX } from './constants'
import { snapshotOffsetMs, wallLiveCameras } from './wall'

const cam = (id: string, status: Camera['status'] = 'live', url = true): Camera => ({
  id, siteId: 's1', name: id, status, ...(url ? { subStreamUrl: `sub-${id}` } : {}),
})
const alert = (cameraId: string, severity: 1 | 2 | 3, state: Alert['state'] = 'new'): Alert => ({
  id: `a-${cameraId}`, siteId: 's1', cameraId, severity, state, title: '', raisedAt: '2026-12-04T10:00:00Z',
  confidence: 0.9, insidePropertyLine: true, riskFactors: [],
})
const none = { incidents: [], alerts: [] }
const ids = (s: Set<string>) => [...s].sort()

describe('wallLiveCameras (Yassine, 3 Dec)', () => {
  it('plays only cameras with an open lane, a waiting alert or motion', () => {
    const cams = [cam('01'), cam('02', 'motion'), cam('03'), cam('04'), cam('05', 'fault')]
    const live = wallLiveCameras(cams, {
      incidents: [{ cameraId: '03', laneIndex: 0 }],
      alerts: [alert('04', 2), alert('05', 1, 'closed'), alert('01', 1, 'working')],
    })
    expect(ids(live)).toEqual(['02', '03', '04'])
  })

  it('never plays a camera with nothing to play', () => {
    const cams = [cam('01', 'offline'), cam('02', 'motion', false), cam('03', 'motion')]
    expect(ids(wallLiveCameras(cams, { incidents: [{ cameraId: '01', laneIndex: 0 }], alerts: [] }))).toEqual(['03'])
  })

  it('caps at WALL_LIVE_MAX: lanes, then alerts by priority, then motion', () => {
    expect(WALL_LIVE_MAX).toBe(8)
    const cams = Array.from({ length: 20 }, (_, i) => cam(String(i).padStart(2, '0'), 'motion'))
    const live = wallLiveCameras(cams, {
      incidents: [{ cameraId: '19', laneIndex: 1 }, { cameraId: '18', laneIndex: 0 }],
      alerts: [alert('10', 3), alert('11', 1), alert('12', 2, 'held')],
    })
    expect(live.size).toBe(8)
    // Two lanes, three alerts, then the first three motion cameras in wall order.
    expect([...live]).toEqual(['18', '19', '11', '12', '10', '00', '01', '02'])
    expect(wallLiveCameras(cams, none, new Set(), 3).size).toBe(3)
  })

  it('keeps already-live tiles of equal rank live, so the wall does not churn', () => {
    const cams = Array.from({ length: 10 }, (_, i) => cam(String(i).padStart(2, '0'), 'motion'))
    const before = wallLiveCameras(cams.slice(2), none, new Set(), 3) // 02, 03, 04
    // 00 and 01 start moving too: they come first in wall order, but don't push anyone out.
    expect(ids(wallLiveCameras(cams, none, before, 3))).toEqual(['02', '03', '04'])
  })

  it('a higher rank always takes the slot from a sticky lower one', () => {
    const cams = [cam('01', 'motion'), cam('02', 'motion'), cam('03')]
    const live = wallLiveCameras(cams, { incidents: [], alerts: [alert('03', 3)] }, new Set(['01', '02']), 2)
    expect(ids(live)).toEqual(['01', '03'])
  })
})

describe('snapshotOffsetMs', () => {
  it('spreads the tiles evenly over the period', () => {
    expect([0, 1, 2, 3].map((i) => snapshotOffsetMs(i, 4, 10_000))).toEqual([0, 2500, 5000, 7500])
    expect(snapshotOffsetMs(0, 0, 10_000)).toBe(0)
  })
})
