import { useEffect, useRef, useState } from 'react'
import { useDesktop } from '../hooks/useDesktop'
import { announcer } from '../lib/announce'

/**
 * The one polite `aria-live` region of the app. It speaks what `announce()` is
 * given. Visually hidden.
 */
export function LiveAnnouncer() {
  const { activeProjectId } = useDesktop()
  const [text, setText] = useState('')
  // Toggled so an identical sentence is re-announced after a gap.
  const flip = useRef(false)

  useEffect(() => announcer.subscribe((next) => {
    flip.current = !flip.current
    setText(flip.current ? next : `${next} `)
  }), [])

  // A project switch forgets what was queued for the previous one.
  useEffect(() => { announcer.reset(); setText('') }, [activeProjectId])

  return (
    <div role="status" aria-live="polite" aria-atomic="true" className="sr-only" data-testid="live-announcer">
      {text}
    </div>
  )
}
