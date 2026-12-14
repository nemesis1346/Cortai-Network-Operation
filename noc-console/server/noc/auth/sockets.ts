/**
 * The open event sockets, by session, so that ending a session closes its
 * sockets (API-CONTRACT.md §2e). In memory: there is one server process.
 */
import type { WebSocket } from '@fastify/websocket'
import type { Session } from './service.ts'

/** §2e: closed because the session ended. The client doesn't reconnect on it. */
export const SESSION_ENDED = 4401

export class SessionSockets {
  private readonly bySession = new Map<string, Set<WebSocket>>()

  add(session: Session, ws: WebSocket, now: Date): void {
    const set = this.bySession.get(session.tokenHash) ?? new Set()
    this.bySession.set(session.tokenHash, set.add(ws))
    const expiry = setTimeout(
      () => ws.close(SESSION_ENDED, 'Session expired'),
      Math.max(0, session.expiresAt.getTime() - now.getTime()),
    )
    ws.on('close', () => {
      clearTimeout(expiry)
      set.delete(ws)
      if (set.size === 0) this.bySession.delete(session.tokenHash)
    })
  }

  end(tokenHash: string | null): void {
    if (!tokenHash) return
    for (const ws of this.bySession.get(tokenHash) ?? []) ws.close(SESSION_ENDED, 'Session ended')
  }
}
