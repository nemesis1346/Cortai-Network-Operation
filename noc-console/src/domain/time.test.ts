import { describe, expect, it } from 'vitest'
import { fmtDate, fmtTime, hourOf, zoneSuffix } from './time'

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
})
