import { useEffect, useState, type RefObject } from 'react'
import type { VideoSignal } from '../api/types'
import { VIDEO_RETRY_MS } from '../domain/constants'
import { classifyPlayer, signallingFor } from '../domain/video'

const POLL_MS = 500
const FPS_WINDOW_MS = 1000
/** HTTP signalling only: most go2rtc answers come back well before this; ICE on localhost/LAN is fast. */
const ICE_GATHER_MAX_MS = 2000

/**
 * Plays a go2rtc WebRTC stream into `video` and reports its health.
 *
 * Signalling, by the URL (domain/video.ts#signallingFor, API-CONTRACT.md §7a):
 *
 * - `ws://` / `wss://`, or a path ending in `/ws` (in production
 *   `/api/video/ws?src=<stream>`, same origin): go2rtc's WebSocket, as its
 *   own video-rtc.js does. The offer goes out at once, and both sides send
 *   their ICE candidates as they find them (trickle). go2rtc answers without
 *   waiting for its own candidates, so a slow STUN lookup on the server no
 *   longer holds up the picture. The socket stays open while the stream plays.
 * - `http://` / `https://` (`…/api/webrtc?src=<stream>`): the one-shot
 *   exchange. POST the offer once ICE gathering is done (2 s at most), get
 *   the answer back. go2rtc gathers all of its own candidates, STUN
 *   included, before it answers: 5+ s when STUN doesn't reply.
 *
 * Health comes from the receiver's own stats, not from the connection
 * state: every 500 ms it reads `framesDecoded` and lets `classifyPlayer`
 * (domain/video.ts) map frames-per-second and the gap since the last frame
 * onto connecting / live / degraded / lost. 'lost' tears the connection down
 * and tries again after 3 s, through 'connecting'.
 *
 * Returns null when there's no URL: nothing to play, the caller keeps its
 * placeholder.
 */
export function useGo2rtcStream(url: string | undefined, video: RefObject<HTMLVideoElement | null>): VideoSignal | null {
  const [state, setState] = useState<VideoSignal | null>(url ? 'connecting' : null)

  useEffect(() => {
    if (!url) {
      setState(null)
      return
    }
    let disposed = false
    let pc: RTCPeerConnection | null = null
    let poll: ReturnType<typeof setInterval> | null = null
    let retry: ReturnType<typeof setTimeout> | null = null
    let ws: WebSocket | null = null

    const teardown = () => {
      if (poll) clearInterval(poll)
      poll = null
      if (ws) {
        ws.onclose = ws.onerror = ws.onmessage = null
        ws.close()
        ws = null
      }
      pc?.close()
      pc = null
      if (video.current) video.current.srcObject = null
    }

    const fail = () => {
      if (disposed) return
      teardown()
      setState('lost')
      retry = setTimeout(() => void start(), VIDEO_RETRY_MS)
    }

    const start = async () => {
      if (disposed) return
      setState('connecting')
      const startedAt = Date.now()
      let lastFrameAt: number | null = null
      let lastDecoded = 0
      const samples: { t: number; decoded: number }[] = []

      const conn = new RTCPeerConnection()
      pc = conn
      conn.addTransceiver('video', { direction: 'recvonly' })
      conn.ontrack = (e) => {
        const el = video.current
        if (!el) return
        el.srcObject = e.streams[0] ?? new MediaStream([e.track])
        void el.play().catch(() => {}) // muted + playsInline, so autoplay is allowed
      }
      conn.onconnectionstatechange = () => {
        // 'disconnected' can recover on its own; the frame watchdog decides.
        if (conn.connectionState === 'failed') fail()
      }

      poll = setInterval(async () => {
        if (pc !== conn) return
        let decoded = lastDecoded
        try {
          const stats = await conn.getStats()
          stats.forEach((r: { type?: string; kind?: string; framesDecoded?: number }) => {
            if (r.type === 'inbound-rtp' && r.kind === 'video' && typeof r.framesDecoded === 'number') decoded = r.framesDecoded
          })
        } catch {
          return
        }
        const now = Date.now()
        if (decoded > lastDecoded) {
          lastDecoded = decoded
          lastFrameAt = now
        }
        samples.push({ t: now, decoded })
        while (samples.length > 1 && now - samples[0]!.t > FPS_WINDOW_MS) samples.shift()
        const span = now - samples[0]!.t
        const fps = span >= FPS_WINDOW_MS * 0.9 ? ((decoded - samples[0]!.decoded) * 1000) / span : null
        const s = classifyPlayer({ now, startedAt, lastFrameAt, fps })
        if (s === 'lost') fail()
        else setState(s)
      }, POLL_MS)

      const sig = signallingFor(url, window.location.href)
      if (sig.kind === 'ws') {
        ws = signalOverWebSocket(conn, sig.url, () => pc === conn && fail())
        return
      }
      try {
        await conn.setLocalDescription(await conn.createOffer())
        await iceGathered(conn)
        const res = await fetch(sig.url, {
          method: 'POST',
          headers: { 'Content-Type': 'application/sdp' },
          body: conn.localDescription?.sdp ?? '',
        })
        if (!res.ok) throw new Error(`go2rtc answered ${res.status}`)
        const sdp = await res.text()
        if (pc !== conn) return // torn down while waiting
        await conn.setRemoteDescription({ type: 'answer', sdp })
      } catch {
        if (pc === conn) fail()
      }
    }

    void start()
    return () => {
      disposed = true
      if (retry) clearTimeout(retry)
      teardown()
    }
  }, [url, video])

  return state
}

/** A go2rtc WebSocket message (`/api/ws`): `webrtc/offer`, `webrtc/answer`,
 * `webrtc/candidate` (value '' = no more candidates) or `error`. */
export interface Go2rtcMessage {
  type: string
  value?: string
}

/**
 * go2rtc's trickle exchange, as its video-rtc.js does it: offer as soon as
 * it's made, local candidates as they're found, remote candidates as they
 * arrive. `onFail` runs on a go2rtc error, or if the socket fails or closes
 * before the media connection is up. Once it's up, a closed socket is left
 * to the frame watchdog: if the frames stop, it reconnects.
 */
function signalOverWebSocket(pc: RTCPeerConnection, url: string, onFail: () => void): WebSocket {
  const ws = new WebSocket(url)
  const send = (m: Go2rtcMessage) => ws.readyState === WebSocket.OPEN && ws.send(JSON.stringify(m))
  const up = () => pc.connectionState === 'connected'
  pc.onicecandidate = (e) => send({ type: 'webrtc/candidate', value: e.candidate?.candidate ?? '' })
  ws.onopen = async () => {
    try {
      await pc.setLocalDescription(await pc.createOffer())
      send({ type: 'webrtc/offer', value: pc.localDescription?.sdp ?? '' })
    } catch {
      onFail()
    }
  }
  const handle = async (data: unknown) => {
    let m: Go2rtcMessage
    try {
      m = JSON.parse(String(data)) as Go2rtcMessage
    } catch {
      return
    }
    try {
      if (m.type === 'webrtc/answer') await pc.setRemoteDescription({ type: 'answer', sdp: m.value ?? '' })
      else if (m.type === 'webrtc/candidate' && m.value) await pc.addIceCandidate({ candidate: m.value, sdpMid: '0' })
      else if (m.type === 'error') onFail()
    } catch {
      // A candidate that doesn't parse is skipped; ICE uses the others.
      if (m.type === 'webrtc/answer') onFail()
    }
  }
  // One at a time, in arrival order: a candidate handled while the answer is
  // still being applied would be refused and lost.
  let chain = Promise.resolve()
  ws.onmessage = (ev) => {
    chain = chain.then(() => handle(ev.data))
  }
  ws.onerror = () => !up() && onFail()
  ws.onclose = () => !up() && onFail()
  return ws
}

function iceGathered(pc: RTCPeerConnection): Promise<void> {
  if (pc.iceGatheringState === 'complete') return Promise.resolve()
  return new Promise((resolve) => {
    const done = () => {
      pc.removeEventListener('icegatheringstatechange', check)
      clearTimeout(timer)
      resolve()
    }
    const check = () => pc.iceGatheringState === 'complete' && done()
    const timer = setTimeout(done, ICE_GATHER_MAX_MS)
    pc.addEventListener('icegatheringstatechange', check)
  })
}
