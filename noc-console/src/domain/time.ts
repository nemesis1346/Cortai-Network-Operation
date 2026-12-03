/**
 * Wall-clock display of server timestamps (API-CONTRACT.md §9).
 *
 * The wire stays ISO-8601 UTC. Until now the app showed those strings' own
 * digits (`iso.slice(11, 19)`), i.e. UTC, next to a top-bar clock in the
 * desk's local time, so an incident closed at 14:05 on the clock showed as
 * 19:05 in History. Every timestamp now goes through here:
 *
 * - Times that belong to a site (its incidents, evidence, transcript,
 *   History and Record rows) show in the site's zone when the site has one
 *   (`Site.timeZone`, §9: "site-local, not desk-local"), else in the desk's.
 * - Times that belong to the operator's shift (the top-bar clock, the
 *   incidents-by-hour chart, "Desk 3 paged at") show in the desk's zone.
 * - `zoneSuffix` labels a site time only when its zone differs from the
 *   desk's at that instant, so a desk in the same zone as its sites sees
 *   no labels at all.
 *
 * Formatters are cached: the lane log formats a timestamp per row and
 * building an Intl.DateTimeFormat is far more expensive than using one.
 */

/** `undefined` = the desk's own zone. */
export type Zone = string | undefined

const formatters = new Map<string, Intl.DateTimeFormat>()

function formatter(tz: Zone, opts: Intl.DateTimeFormatOptions): Intl.DateTimeFormat {
  const key = `${tz ?? ''}|${JSON.stringify(opts)}`
  let f = formatters.get(key)
  if (!f) {
    f = new Intl.DateTimeFormat('en-US', { ...opts, timeZone: tz })
    formatters.set(key, f)
  }
  return f
}

type Parts = Record<'year' | 'month' | 'day' | 'hour' | 'minute' | 'second', string>

const PART_OPTS: Intl.DateTimeFormatOptions = {
  year: 'numeric', month: '2-digit', day: '2-digit',
  hour: '2-digit', minute: '2-digit', second: '2-digit', hourCycle: 'h23',
}

/** The slow, authoritative path: Intl's own reading of an instant in a zone. */
function intlParts(ms: number, tz: Zone): Parts {
  const out = {} as Parts
  for (const p of formatter(tz, PART_OPTS).formatToParts(new Date(ms))) {
    if (p.type in PART_OPTS) out[p.type as keyof Parts] = p.value
  }
  return out
}

/*
 * Fast path. formatToParts costs microseconds a call, and the lane log
 * formats one time per row: switching lanes re-renders the whole log, so at
 * 200 events/s and 4× CPU it added ~25% render time (PERFORMANCE.md, 3 Dec).
 * Instead, ask Intl for the zone's UTC offset once per 15-minute block and
 * do the rest with Date's UTC getters. Exact, because offsets only ever
 * change on a quarter hour (DST, and the :30 / :45 zones).
 */
const QUARTER_MS = 15 * 60_000
const offsets = new Map<string, number>()

/** Minutes east of UTC for `tz` at that instant (DST-aware). */
function offsetMin(ms: number, tz: Zone): number {
  const block = Math.floor(ms / QUARTER_MS)
  const key = `${tz ?? ''}|${block}`
  let off = offsets.get(key)
  if (off === undefined) {
    const at = block * QUARTER_MS
    const p = intlParts(at, tz)
    off = Math.round((Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second) - at) / 60_000)
    if (offsets.size > 5000) offsets.clear() // a few zones × a shift's worth of blocks; never near this
    offsets.set(key, off)
  }
  return off
}

/** The wall clock in `tz`, as a Date whose UTC fields read as that wall clock. */
function wall(at: string | number, tz: Zone): Date {
  const ms = typeof at === 'number' ? at : Date.parse(at)
  return new Date(ms + offsetMin(ms, tz) * 60_000)
}

const two = (n: number) => (n < 10 ? `0${n}` : String(n))

/** "14:05" or, with seconds, "14:05:09". 24-hour. */
export function fmtTime(at: string | number, tz?: Zone, seconds = false): string {
  const d = wall(at, tz)
  const hm = `${two(d.getUTCHours())}:${two(d.getUTCMinutes())}`
  return seconds ? `${hm}:${two(d.getUTCSeconds())}` : hm
}

/** "2026-11-30", the calendar date in that zone (matches `<input type="date">`). */
export function fmtDate(at: string | number, tz?: Zone): string {
  const d = wall(at, tz)
  return `${d.getUTCFullYear()}-${two(d.getUTCMonth() + 1)}-${two(d.getUTCDate())}`
}

/** Hour of day, 0–23, in that zone. */
export function hourOf(at: string | number, tz?: Zone): number {
  return wall(at, tz).getUTCHours()
}

/**
 * " EST" when `tz` is set and differs from the desk's zone at that instant;
 * "" otherwise. Append it to a site time wherever the reader could mistake
 * it for desk time.
 */
export function zoneSuffix(at: string | number, tz?: Zone, desk?: Zone): string {
  if (!tz) return ''
  const ms = typeof at === 'number' ? at : Date.parse(at)
  if (offsetMin(ms, tz) === offsetMin(ms, desk)) return ''
  const name = formatter(tz, { timeZoneName: 'short' }).formatToParts(new Date(ms))
    .find((p) => p.type === 'timeZoneName')?.value
  return name ? ` ${name}` : ''
}

/** Intl's own answer, for tests to check the fast path against. */
export const intlForTest = (ms: number, tz: Zone) => {
  const p = intlParts(ms, tz)
  return { time: `${p.hour}:${p.minute}:${p.second}`, date: `${p.year}-${p.month}-${p.day}` }
}
