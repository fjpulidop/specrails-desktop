/** How long a decoration goes on once nobody touches the window, and how long it then takes to come to rest. */
const LINGER_MS = 5_000
const SETTLE_MS = 2_000
const TOUCHES = ['pointermove', 'pointerdown', 'wheel', 'keydown', 'focus'] as const

/**
 * The frames of a decoration that moves by itself. It moves while somebody is at the window; once nobody touches it, it slows
 * down and rests as it was last drawn, and asks for nothing until somebody does: a window at rest paints nothing. None either
 * while it is hidden.
 *
 * `draw` is told how many seconds to move, and answers whether there is anything left to move. `wake` has it drawn again, at
 * least once: its size or what it shows has changed.
 */
export function decorationFrames(draw: (seconds: number, now: number) => boolean): { wake: () => void; stop: () => void } {
  let frame = 0
  let last = 0
  let touchedAt = performance.now()

  function rest() {
    cancelAnimationFrame(frame)
    frame = 0
    last = 0
  }

  function tick(now: number) {
    const pace = Math.min(1, Math.max(0, 1 - (now - touchedAt - LINGER_MS) / SETTLE_MS))
    const seconds = last === 0 ? 1 / 60 : Math.min(0.05, (now - last) / 1000)
    last = now
    if (draw(seconds * pace, now) && pace > 0) frame = requestAnimationFrame(tick)
    else rest()
  }

  function wake() {
    if (frame === 0 && !document.hidden) frame = requestAnimationFrame(tick)
  }

  function onTouch() {
    touchedAt = performance.now()
    wake()
  }

  function onVisibility() {
    if (document.hidden) rest()
    else onTouch()
  }

  for (const touch of TOUCHES) window.addEventListener(touch, onTouch, { passive: true })
  document.addEventListener('visibilitychange', onVisibility)
  wake()

  return {
    wake,
    stop() {
      rest()
      for (const touch of TOUCHES) window.removeEventListener(touch, onTouch)
      document.removeEventListener('visibilitychange', onVisibility)
    },
  }
}
