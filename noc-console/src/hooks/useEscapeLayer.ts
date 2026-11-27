import { useEffect, useRef } from 'react'

/**
 * One Escape for the whole app: a stack of open layers (modals, dialogs, the
 * camera wall and camera view), and Escape goes to the top one only.
 *
 * Before (Yassine's point 6): every modal added its own window keydown
 * listener, so with two open, one Escape closed both: Help over Shift
 * report, Help over Settings, the palette over anything. HistoryModal had
 * the only fix, by naming the two modals that could sit above it, which
 * doesn't scale to the next modal someone adds. This replaces all of them.
 *
 * - A layer joins the top of the stack when `active` turns true and leaves
 *   when it turns false or unmounts. Stack order is open order.
 * - `onEscape` is read through a ref: a re-render never re-registers the
 *   layer, so it never jumps to the top just because its props changed.
 * - Each layer decides what Escape means for itself (close a nested confirm
 *   or lightbox first, then the layer). The stack only decides who gets it.
 * - The listener runs in the capture phase, so a focused input inside a
 *   layer (palette search, Help search, the closeout memo) can't swallow
 *   Escape before the stack sees it.
 */
interface Layer {
  id: number
  onEscape: { current: () => void }
}

const stack: Layer[] = []
let seq = 0
let listening = false

/** Gives the top layer the Escape. Returns false when nothing is open. */
export function handleEscape(): boolean {
  const top = stack[stack.length - 1]
  if (!top) return false
  top.onEscape.current()
  return true
}

function onKeyDown(e: KeyboardEvent): void {
  if (e.key !== 'Escape' || e.defaultPrevented || e.isComposing) return
  if (handleEscape()) e.preventDefault()
}

/** Puts a layer on top of the stack; the returned function takes it off
 * (wherever it is by then). The hook below is the normal way in. */
export function openLayer(onEscape: { current: () => void }): () => void {
  const id = ++seq
  stack.push({ id, onEscape })
  if (!listening && typeof window !== 'undefined') {
    window.addEventListener('keydown', onKeyDown, true)
    listening = true
  }
  return () => {
    const i = stack.findIndex((l) => l.id === id)
    if (i !== -1) stack.splice(i, 1)
    if (!stack.length && listening) {
      window.removeEventListener('keydown', onKeyDown, true)
      listening = false
    }
  }
}

export function useEscapeLayer(active: boolean, onEscape: () => void): void {
  const ref = useRef(onEscape)
  ref.current = onEscape
  useEffect(() => (active ? openLayer(ref) : undefined), [active])
}
