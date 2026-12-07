import { useEffect, useMemo, useRef } from 'react'
import type { Camera, CameraStatus, Snapshot } from '../api/types'
import { WALL_SNAPSHOT_MS } from '../domain/constants'
import { laneLetter } from '../domain/rules'
import { streamUrlFor } from '../domain/video'
import { snapshotOffsetMs, wallLiveCameras } from '../domain/wall'
import { useStore, useUi } from '../store/context'
import { camerasForWall, cameraSummary } from '../store/selectors'
import { useEscapeLayer } from '../hooks/useEscapeLayer'
import { useSnapshot } from '../hooks/useSnapshot'
import { VideoSlot } from './VideoSlot'

const WALL_TABS: { id: 'all' | CameraStatus; label: string }[] = [
  { id: 'all', label: 'All' },
  { id: 'live', label: 'Live' },
  { id: 'motion', label: 'Motion' },
  { id: 'fault', label: 'Fault' },
  { id: 'offline', label: 'Offline' },
]

/**
 * v2 COMPONENTS.md#CameraTile. A tile for a camera an open lane owns jumps to
 * that lane — the wall never shows a second, competing view of a camera
 * someone is already working (deviations#13). A tile with no owning lane
 * opens v2's standalone CameraWorkspace (Part 7) instead.
 */
function CameraTile({ camera, server, live, offsetMs }: { camera: Camera; server: Snapshot; live: boolean; offsetMs: number }) {
  const store = useStore()
  const inc = server.incidents.find((i) => i.cameraId === camera.id)
  const siteName = server.sites.find((s) => s.id === camera.siteId)?.name ?? camera.siteId
  // A live tile stops refreshing its still (the video is on top); VideoSlot
  // shows the last one until the first frame.
  const still = useSnapshot(camera.snapshotUrl, live ? undefined : WALL_SNAPSHOT_MS, offsetMs)

  const open = () => {
    store.toggleWall()
    if (inc) void store.requestFocus(inc.id)
    else void store.openCameraView(camera.id)
  }

  return (
    <button className="tile" onClick={open} data-live={live || undefined}>
      {live ? (
        <VideoSlot
          cameraId={camera.id}
          tier="sub"
          streamUrl={streamUrlFor(camera, 'sub')}
          signal={camera.signal}
          snapshotUrl={camera.snapshotUrl}
        />
      ) : (
        <>
          <div className="video-slot-fallback" aria-hidden="true" />
          {still && <img className="tile-still" src={still} alt="" />}
        </>
      )}
      <span className={`tile-dot ${camera.status}`} aria-hidden="true" />
      {inc && <span className="tile-lane">Lane {laneLetter(inc)}</span>}
      <div className="tile-l">
        <span>{camera.id} · {camera.name}</span>
        <span>{siteName}</span>
      </div>
    </button>
  )
}

/**
 * v2 deviations#13: replaces the old CameraRibbon's motion-only wall-overlay.
 * Always available, including with incidents open — see `store.ts#toggleWall`
 * for why that's safe. Status tabs with counts, "Order: motion, fault,
 * offline, then live" on All (`store/selectors.ts#camerasForWall`).
 *
 * Yassine, 3 Dec: every tile shows a still refreshed every 10 s, staggered
 * across the wall; at most 8 play live (API-CONTRACT.md §7b). Tiles exist
 * only while the wall is open, so nothing is fetched while it's closed.
 */
export function CameraWall({ server }: { server: Snapshot }) {
  const store = useStore()
  const ui = useUi()
  const counts = cameraSummary(server)
  const cams = camerasForWall(server, ui.wallFilter)
  // Stills on every tile; live video only for the cameras that matter now,
  // at most WALL_LIVE_MAX (domain/wall.ts). The last set keeps equal-ranked
  // tiles live, so they don't flip between still and video.
  const wasLive = useRef<Set<string>>(new Set())
  const live = useMemo(
    () => (ui.wallOpen ? wallLiveCameras(cams, server, wasLive.current) : new Set<string>()),
    [cams, server, ui.wallOpen],
  )
  useEffect(() => {
    wasLive.current = live
  }, [live])

  useEscapeLayer(ui.wallOpen, () => store.toggleWall())

  return (
    <section className="cams-region" aria-labelledby="h-cams">
      <div className="cams-head">
        <h2 className="hd" id="h-cams">Cameras</h2>
        <button className="btn wall-toggle" onClick={() => store.toggleWall()}>
          {ui.wallOpen ? 'Collapse wall' : 'Expand wall'} <kbd>W</kbd>
        </button>
      </div>

      {ui.wallOpen && (
        <div className="wall-overlay" role="dialog" aria-label="Camera wall">
          <div className="wall-head">
            <b>Camera wall</b>
            <div className="seg" role="radiogroup" aria-label="Filter by status">
              {WALL_TABS.map((t) => (
                <button
                  key={t.id}
                  role="radio"
                  aria-checked={ui.wallFilter === t.id}
                  className="seg-opt"
                  onClick={() => store.setWallFilter(t.id)}
                >
                  {t.label} <span className="tab-n">{t.id === 'all' ? counts.total : counts[t.id]}</span>
                </button>
              ))}
            </div>
            <button className="btn" onClick={() => store.toggleWall()}>Close</button>
          </div>
          {cams.length ? (
            <div className="wall-grid">
              {cams.map((c, i) => (
                <CameraTile
                  key={c.id}
                  camera={c}
                  server={server}
                  live={live.has(c.id)}
                  offsetMs={snapshotOffsetMs(i, cams.length, WALL_SNAPSHOT_MS)}
                />
              ))}
            </div>
          ) : (
            <p className="empty">No cameras in this view.</p>
          )}
        </div>
      )}
    </section>
  )
}
