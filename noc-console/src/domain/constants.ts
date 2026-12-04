import type { LadderStageDef } from '../api/types'

export const MAX_LANES = 3
/** Audit A14 (approved): 40. The mockup used 12. */
export const MEMO_MIN_LENGTH = 40
/** Descriptors below this confidence are left out of the voice callout. */
export const SLOT_MIN_CONFIDENCE = 0.85
export const LANE_LETTERS = ['A', 'B', 'C'] as const

/**
 * Unattended-lane self-escalation (v2 STATES.md §2). A peripheral lane's card
 * meter turns amber at NOTICE, the EscalationBar appears at WARNING, and the
 * supervisor is auto-paged at ALARM.
 */
export const UNATTENDED_NOTICE_SEC = 30
export const UNATTENDED_WARNING_SEC = 45
export const UNATTENDED_ALARM_SEC = 60

/**
 * v2 STATES.md §3. Durations line up with the unattended self-escalation
 * clock on purpose (UNATTENDED_NOTICE/WARNING/ALARM_SEC above) — the ladder
 * doesn't start talking until the lane itself starts reading as unattended.
 * Dispatch has no atSec: "never automatic", confirmed by the operator only
 * (`NocClient.confirmDispatch`), available any time, not gated on Keyholder.
 */
export const LADDER_STAGES: LadderStageDef[] = [
  { index: 0, name: 'Talk-down', atSec: UNATTENDED_NOTICE_SEC },
  { index: 1, name: 'Siren', atSec: UNATTENDED_WARNING_SEC },
  { index: 2, name: 'Keyholder', atSec: UNATTENDED_ALARM_SEC },
  { index: 3, name: 'Dispatch' },
]

/**
 * Part 8 · auth (Yassine, 3 Nov): email-code sign-in, replacing the v2
 * prototype's password step. Lionston rules, verbatim.
 */
export const OTP_CODE_LENGTH = 6
export const OTP_VALID_MIN = 10
export const OTP_RESEND_SEC = 30
export const OTP_MAX_PER_EMAIL_PER_HOUR = 5
export const OTP_MAX_WRONG_ATTEMPTS = 3
export const EMAIL_LOCK_MIN = 15
export const SESSION_MAX_HOURS = 24
/** Idle lock timeout. Yassine's number (15) supersedes the v1.2 lock-screen
 * help article's 10 — that article predates the OTP rework; see DECISIONS.md. */
export const IDLE_LOCK_MIN = 15

/* ---------- Video (Yassine's point 4, go2rtc) ----------
 * Player health thresholds, API-CONTRACT.md §7 / v2 STATES.md §5. */
/** Below this many decoded frames per second, over the last second: degraded. */
export const VIDEO_DEGRADED_FPS = 3
/** A gap this long since the last decoded frame: degraded. */
export const VIDEO_DEGRADED_GAP_MS = 900
/** No frame for this long: lost, tear down and reconnect. */
export const VIDEO_LOST_MS = 5000
/** No first frame this long after connecting started: lost. */
export const VIDEO_FIRST_FRAME_TIMEOUT_MS = 10_000
/** Wait after 'lost' before the next connection attempt. */
export const VIDEO_RETRY_MS = 3000

/* ---------- Camera wall (Yassine, 3 Dec) ----------
 * No wall of live streams: every tile shows a still, and only the cameras
 * that matter right now play live (domain/wall.ts#wallLiveCameras). */
/** How often each wall tile's still is refreshed, while the wall is open and the tab visible. */
export const WALL_SNAPSHOT_MS = 10_000
/** At most this many wall tiles play live at once (sub stream). Lane videos don't count. */
export const WALL_LIVE_MAX = 8
