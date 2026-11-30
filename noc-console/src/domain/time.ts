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

function parts(at: string | number, tz: Zone): Parts {
  const out = {} as Parts
  for (const p of formatter(tz, PART_OPTS).formatToParts(new Date(at))) {
    if (p.type in PART_OPTS) out[p.type as keyof Parts] = p.value
  }
  return out
}

/** "14:05" or, with seconds, "14:05:09". 24-hour. */
export function fmtTime(at: string | number, tz?: Zone, seconds = false): string {
  const p = parts(at, tz)
  return seconds ? `${p.hour}:${p.minute}:${p.second}` : `${p.hour}:${p.minute}`
}

/** "2026-11-30", the calendar date in that zone (matches `<input type="date">`). */
export function fmtDate(at: string | number, tz?: Zone): string {
  const p = parts(at, tz)
  return `${p.year}-${p.month}-${p.day}`
}

/** Hour of day, 0–23, in that zone. */
export function hourOf(at: string | number, tz?: Zone): number {
  return Number(parts(at, tz).hour)
}

/** Minutes east of UTC for `tz` at that instant (DST-aware). */
function offsetMin(ms: number, tz: Zone): number {
  const p = parts(ms, tz)
  const asUtc = Date.UTC(+p.year, +p.month - 1, +p.day, +p.hour, +p.minute, +p.second)
  return Math.round((asUtc - Math.floor(ms / 1000) * 1000) / 60_000)
}

/**
 * " EST" when `tz` is set and differs from the desk's zone at that instant;
 * "" otherwise. Append it to a site time wherever the reader could mistake
 * it for desk time.
 */
export function zoneSuffix(at: string | number, tz?: Zone, desk?: Zone): string {
  if (!tz) return ''
  const ms = new Date(at).getTime()
  if (offsetMin(ms, tz) === offsetMin(ms, desk)) return ''
  const name = formatter(tz, { timeZoneName: 'short' }).formatToParts(new Date(ms))
    .find((p) => p.type === 'timeZoneName')?.value
  return name ? ` ${name}` : ''
}
