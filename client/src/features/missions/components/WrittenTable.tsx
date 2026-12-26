import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../../lib/utils'

/**
 * A table of a text. One that is wider than the conversation moves sideways in its own frame instead of pushing the
 * thread, and then the frame takes the focus, so that the arrows move it too: Chromium gives it by itself, the Mac's web
 * view does not, and what is at the right could be reached only with a mouse.
 */
export function WrittenTable({ children }: { children?: ReactNode }) {
  const { t } = useTranslation('agent')
  const frame = useRef<HTMLDivElement>(null)
  const table = useRef<HTMLTableElement>(null)
  const [wide, setWide] = useState(false)
  useEffect(() => {
    const node = frame.current
    if (!node || !table.current || typeof ResizeObserver === 'undefined') return
    // It tells the first size as well, once there is one: opening a conversation measures nothing.
    const observer = new ResizeObserver(() => setWide(node.scrollWidth > node.clientWidth + 1))
    observer.observe(node)
    observer.observe(table.current)
    return () => observer.disconnect()
  }, [])
  return (
    <div
      ref={frame}
      className={cn('my-2 max-w-full overflow-x-auto', wide && 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary/50')}
      data-testid="agent-md-table-wrap"
      {...(wide && { tabIndex: 0, role: 'group', 'aria-label': t('conversation.wideTable') })}
    >
      <table ref={table}>{children}</table>
    </div>
  )
}
