import { describe, expect, it } from 'vitest'
import { fmtDate, fmtTime, hourOf, intlForTest, zoneSuffix } from './time'

const WINTER = '2026-01-15T19:05:09Z' // Toronto is UTC−5 (EST)
const SUMMER = '2026-07-15T19:05:09Z' // Toronto is UTC−4 (EDT)
const LATE = '2026-11-30T03:30:00Z' // still 29 Nov in Toronto

describe('time display (API-CONTRACT.md §9)', () => {
  it('formats in the given zone, 24-hour', () => {
    expect(fmtTime(WINTER, 'UTC')).toBe('19:05')
    expect(fmtTime(WINTER, 'America/Toronto')).toBe('14:05')
    expect(fmtTime(WINTER, 'America/Toronto', true)).toBe('14:05:09')
    expect(fmtTime(SUMMER, 'America/Toronto')).toBe('15:05')
    expect(fmtTime('2026-01-15T05:00:00Z', 'UTC')).toBe('05:00') // never "5:00"
    expect(fmtTime('2026-01-15T00:00:00Z', 'UTC')).toBe('00:00') // never "24:00"
  })

  it('takes the date and hour from the same zone, across midnight', () => {
    expect(fmtDate(LATE, 'UTC')).toBe('2026-11-30')
    expect(fmtDate(LATE, 'America/Toronto')).toBe('2026-11-29')
    expect(hourOf(LATE, 'UTC')).toBe(3)
    expect(hourOf(LATE, 'America/Toronto')).toBe(22)
  })

  it('accepts epoch ms as well as ISO strings', () => {
    expect(fmtTime(Date.parse(WINTER), 'UTC', true)).toBe('19:05:09')
  })

  it('labels a site time only when its zone differs from the desk', () => {
    expect(zoneSuffix(WINTER, undefined, 'UTC')).toBe('') // site has no zone: shown in desk time
    expect(zoneSuffix(WINTER, 'America/Toronto', 'America/Toronto')).toBe('')
    expect(zoneSuffix(WINTER, 'America/Toronto', 'America/New_York')).toBe('') // same offset, no label
    expect(zoneSuffix(WINTER, 'America/Toronto', 'UTC')).toBe(' EST')
    expect(zoneSuffix(SUMMER, 'America/Toronto', 'UTC')).toBe(' EDT')
  })

  it('agrees with Intl to the second, across DST changes and :30/:45 zones', () => {
    const zones = [undefined, 'UTC', 'America/Toronto', 'America/St_Johns', 'Europe/London', 'Asia/Kolkata',
      'Asia/Kathmandu', 'Australia/Lord_Howe', 'Pacific/Chatham']
    const instants: number[] = []
    // Every 7 min 13 s through ±3 h around this year's DST changes in those zones...
    for (const t of ['2026-03-08T07:00:00Z', '2026-11-01T06:00:00Z', '2026-03-08T05:30:00Z', '2026-03-29T01:00:00Z',
      '2026-10-25T01:00:00Z', '2026-04-04T15:00:00Z', '2026-10-03T15:30:00Z', '2026-04-04T14:00:00Z', '2026-09-26T14:00:00Z']) {
      for (let d = -3 * 3600; d <= 3 * 3600; d += 433) instants.push(Date.parse(t) + d * 1000)
    }
    // ...and a seeded spread over the whole year.
    let x = 7
    for (let i = 0; i < 400; i++) {
      x = (x * 48271) % 2147483647
      instants.push(Date.parse('2026-01-01T00:00:00Z') + (x % (365 * 86400)) * 1000)
    }
    for (const tz of zones) {
      for (const ms of instants) {
        const want = intlForTest(ms, tz)
        expect(`${fmtDate(ms, tz)} ${fmtTime(ms, tz, true)}`, `${tz} @ ${new Date(ms).toISOString()}`).toBe(`${want.date} ${want.time}`)
      }
    }
  })
})
