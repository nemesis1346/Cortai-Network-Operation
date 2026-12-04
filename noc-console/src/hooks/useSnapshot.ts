import { useCallback, useEffect, useSyncExternalStore } from 'react'

/**
 * Camera stills (`Camera.snapshotUrl`, go2rtc's `/api/frame.jpeg`), shared
 * by every component that shows one: each URL is fetched once per refresh,
 * whoever asks, and the latest picture stays here for the next one to show
 * at once (a wall tile turning live, a lane opening on that camera).
 *
 * A still is published only once it's fully loaded and decoded, so the old
 * picture stays up until the new one is ready, and a failed fetch keeps it.
 */
const latest = new Map<string, { src: string; at: number }>()
const listeners = new Map<string, Set<() => void>>()
const inflight = new Set<string>()

/** go2rtc decodes a keyframe per still; a wall opening with 40 tiles shouldn't ask for 40 at once. */
const MAX_PARALLEL = 4
const queue: (() => Promise<void>)[] = []
let running = 0

function pump() {
  while (running < MAX_PARALLEL && queue.length) {
    running++
    void queue.shift()!().finally(() => {
      running--
      pump()
    })
  }
}

async function fetchStill(url: string) {
  try {
    const res = await fetch(url, { cache: 'no-store' })
    if (!res.ok) return
    const src = URL.createObjectURL(await res.blob())
    const img = new Image()
    img.src = src
    try {
      await img.decode()
    } catch {
      URL.revokeObjectURL(src) // not an image: keep the last good one
      return
    }
    const old = latest.get(url)
    latest.set(url, { src, at: Date.now() })
    listeners.get(url)?.forEach((f) => f())
    // Let React swap the <img> to the new picture before the old one goes.
    if (old) setTimeout(() => URL.revokeObjectURL(old.src), 1000)
  } catch {
    // Network error: keep the last picture, the next refresh tries again.
  } finally {
    inflight.delete(url)
  }
}

/** Fetches `url` now unless a fetch for it is already queued or running. */
export function loadSnapshot(url: string) {
  if (inflight.has(url)) return
  inflight.add(url)
  queue.push(() => fetchStill(url))
  pump()
}

/** The latest still for `url` and when it arrived, if there is one. */
export function snapshotFor(url: string | undefined) {
  return url ? latest.get(url) : undefined
}

const visible = () => typeof document === 'undefined' || document.visibilityState === 'visible'

/**
 * The latest still of `url`, as an object URL for an <img>.
 *
 * While `refreshMs` is set, keeps it fresh: at once if it's missing or older
 * than `refreshMs`, then every `refreshMs` starting `offsetMs` in (so tiles
 * can spread their requests). Only while the tab is visible; coming back to
 * the tab refreshes a stale one at once. With `refreshMs` unset it fetches
 * one only if there's none yet, as a poster until a video's first frame.
 */
export function useSnapshot(url: string | undefined, refreshMs?: number, offsetMs = 0): string | undefined {
  const subscribe = useCallback(
    (cb: () => void) => {
      if (!url) return () => {}
      let set = listeners.get(url)
      if (!set) listeners.set(url, (set = new Set()))
      set.add(cb)
      return () => {
        set.delete(cb)
        if (!set.size) listeners.delete(url)
      }
    },
    [url],
  )
  const src = useSyncExternalStore(subscribe, () => snapshotFor(url)?.src)

  useEffect(() => {
    if (!url) return
    if (!refreshMs) {
      if (!latest.has(url) && visible()) loadSnapshot(url)
      return
    }
    const olderThan = (ms: number) => {
      const s = latest.get(url)
      if (visible() && (!s || Date.now() - s.at >= ms)) loadSnapshot(url)
    }
    const ifStale = () => olderThan(refreshMs)
    // The scheduled tick lands a little less than a period after the last
    // still arrived (it took time to fetch), so it only skips a still that
    // is clearly fresh: one just loaded on mount, or by another component.
    const tick = () => olderThan(refreshMs / 2)
    ifStale()
    let every: ReturnType<typeof setInterval> | undefined
    const first = setTimeout(() => {
      tick()
      every = setInterval(tick, refreshMs)
    }, offsetMs)
    document.addEventListener('visibilitychange', ifStale)
    return () => {
      clearTimeout(first)
      clearInterval(every)
      document.removeEventListener('visibilitychange', ifStale)
    }
  }, [url, refreshMs, offsetMs])

  return src
}
