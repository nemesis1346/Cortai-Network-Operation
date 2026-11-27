import { describe, expect, it } from 'vitest'
import { handleEscape, openLayer } from './useEscapeLayer'

const layer = (log: string[], name: string) => openLayer({ current: () => log.push(name) })

describe('Escape layers (point 6)', () => {
  it('goes to the most recently opened layer only', () => {
    const log: string[] = []
    const closeReport = layer(log, 'shift report')
    const closeHelp = layer(log, 'help')
    handleEscape()
    expect(log).toEqual(['help']) // not both: the old bug
    closeHelp()
    handleEscape()
    expect(log).toEqual(['help', 'shift report'])
    closeReport()
  })

  it('does nothing with no layer open', () => {
    expect(handleEscape()).toBe(false)
  })

  it('closing a layer under the top leaves the top in charge', () => {
    const log: string[] = []
    const a = layer(log, 'history')
    const b = layer(log, 'record')
    a() // history closed by other means while the record stays up
    handleEscape()
    expect(log).toEqual(['record'])
    b()
    expect(handleEscape()).toBe(false)
  })

  it('reads the latest handler, so a layer can change what Escape means without moving', () => {
    const log: string[] = []
    const ref = { current: () => log.push('close modal') }
    const off = openLayer(ref)
    const top = layer(log, 'palette')
    ref.current = () => log.push('close lightbox first')
    top()
    handleEscape()
    expect(log).toEqual(['close lightbox first'])
    off()
  })
})
