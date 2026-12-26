// The page the agent drew to agree on how it looks. It is somebody else's page: it is shown closed in a frame that runs
// nothing and reaches nothing, never as part of the app's own document.

import { useEffect, useLayoutEffect, useReducer, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Maximize2 } from 'lucide-react'
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from '../../../../components/ui/dialog'
import { useSharedWebSocket } from '../../../../hooks/useSharedWebSocket'
import { specApi } from '../../lib/spec-record-api'
import type { SpecRecord } from '../../lib/spec-record'
import { cn } from '../../../../lib/utils'
import { FreshMark, GAP, QUIET } from './card-parts'
import type { FreshParts } from './use-fresh-parts'

function Page({ html, title, className, ...frame }: { html: string; title: string; className?: string; tabIndex?: number }) {
  return <iframe sandbox="" srcDoc={html} title={title} referrerPolicy="no-referrer" className={cn('border-0 bg-white', className)} style={{ colorScheme: 'light' }} {...frame} />
}

/** The page of a sketch: undefined until it is known, and null when it cannot be read here. It is asked for again when Specrails is back. */
function usePage(projectId: string, specId: number, hash: string): { html: string | null | undefined; again: () => void } {
  const name = `${projectId}:${specId}:${hash}`, isConnected = useSharedWebSocket().connectionStatus === 'connected'
  const [read, setRead] = useState<{ name: string; html: string | null } | null>(null)
  const [asked, again] = useReducer((times: number) => times + 1, 0)
  const html = read?.name === name ? read.html : undefined, isRead = typeof html === 'string'
  useEffect(() => {
    if (isRead) return
    let live = true
    void specApi.sketch(projectId, specId).then((page) => page.html, () => null).then((html) => { if (live) setRead({ name, html }) })
    return () => { live = false }
  }, [projectId, specId, name, isRead, isConnected, asked])
  return { html, again }
}

/** A Tab reaches the page at once. */
const BY_TAB_MS = 300
/**
 * The page in a window of its own. A press on it gives it the keyboard, and Escape would not reach the window any more: the
 * keyboard comes back, and the wheel goes on scrolling the page. With Tab it stays there: without a mouse, that is how it is scrolled.
 */
function LargePage({ html, title }: { html: string; title: string }) {
  const holder = useRef<HTMLDivElement>(null)
  useEffect(() => {
    let tabbed = 0
    const onKeyDown = (event: KeyboardEvent): void => { if (event.key === 'Tab') tabbed = Date.now() }
    const takeBack = (): void => { if (holder.current?.contains(document.activeElement)) holder.current.closest<HTMLElement>('[role="dialog"]')?.focus({ preventScroll: true }) }
    const onBlur = (): void => { if (Date.now() - tabbed > BY_TAB_MS) window.setTimeout(takeBack) }
    window.addEventListener('keydown', onKeyDown, true)
    window.addEventListener('blur', onBlur)
    return () => { window.removeEventListener('keydown', onKeyDown, true); window.removeEventListener('blur', onBlur) }
  }, [])
  return <div ref={holder} className="h-full"><Page html={html} title={title} className="block h-full w-full" /></div>
}

/** The page is drawn as wide as this, and shown on the card in whatever room there is. */
const PAGE_WIDTH = 768, SHOWN_AT = 0.75
/** How much smaller than drawn it is shown. */
function useScale(shown: { readonly current: HTMLElement | null }): number {
  const [scale, setScale] = useState(SHOWN_AT)
  useLayoutEffect(() => {
    const node = shown.current
    if (!node || typeof ResizeObserver === 'undefined') return
    const measure = (): void => { if (node.clientWidth) setScale(node.clientWidth / PAGE_WIDTH) }
    const observer = new ResizeObserver(measure)
    observer.observe(node)
    measure()
    return () => observer.disconnect()
  }, [shown])
  return scale
}
/** A page seen through a button that opens it large. What scrolls or is pressed in it is there, not here. */
function SmallPage({ html, title, glance, onOpen }: { html: string | undefined; title: string; glance: boolean; onOpen: () => void }) {
  const { t } = useTranslation('specPanel')
  const shown = useRef<HTMLButtonElement>(null), scale = useScale(shown)
  return (
    <button ref={shown} type="button" disabled={html === undefined} onClick={onOpen} aria-label={`${title}. ${t('card.sketchLarge')}`} data-testid="spec-intent-sketch-open"
      // As large as it can be read, and never so high that what is asked under it is out of sight.
      className={cn('group relative block aspect-[8/5] overflow-hidden rounded-control border border-border transition-colors enabled:hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50', glance ? 'w-48 max-w-full shrink-0' : 'w-[min(100%,36rem,64vh)]')}>
      {html !== undefined && <>
        <span aria-hidden className="pointer-events-none absolute left-0 top-0 block h-[480px] w-[768px] origin-top-left" style={{ transform: `scale(${scale})` }}><Page html={html} title={title} tabIndex={-1} className="h-full w-full" /></span>
        <span aria-hidden className="absolute bottom-1.5 right-1.5 grid h-6 w-6 place-items-center rounded-control bg-popover text-foreground shadow-1"><Maximize2 className="h-3.5 w-3.5" /></span>
      </>}
    </button>
  )
}

/** How it will look, when that is part of what they agree to: it is never folded. `glance`: one of several in a list, where they see that it is there and what it is of, and the list is still a list. */
export function CardSketch({ projectId, specId, sketch, fresh, glance = false }: { projectId: string; specId: number; sketch: NonNullable<SpecRecord['sketch']>; fresh?: FreshParts; glance?: boolean }) {
  const { t } = useTranslation('specPanel')
  const { html, again } = usePage(projectId, specId, sketch.hash)
  const [large, setLarge] = useState(false)
  const title = sketch.note || t('card.sketch'), is = fresh?.of('sketch') ?? null
  return (
    <figure className={cn('min-w-0', glance && 'flex flex-wrap items-start gap-x-3 gap-y-1')} data-testid="spec-intent-sketch" data-glance={glance || undefined} data-fresh={is ?? undefined} data-own={fresh?.isOwn(['sketch']) || undefined}>
      {html === null ? (
        <p role="status" className="flex min-w-0 flex-wrap items-baseline gap-x-2 text-body text-muted-foreground" data-testid="spec-intent-sketch-unread">
          <span className="min-w-0 break-words">{t('card.sketchUnread')}</span>
          <button type="button" onClick={again} data-testid="spec-intent-sketch-again" className={cn(QUIET, '-mx-1.5 text-foreground')}>{t('card.retry')}</button>
        </p>
      ) : <SmallPage html={html} title={title} glance={glance} onOpen={() => { fresh?.see('sketch'); setLarge(true) }} />}
      <figcaption className={cn('max-w-[75ch] break-words text-caption text-muted-foreground', glance ? 'min-w-0 flex-1 basis-40' : 'mt-1')}>{title}{is && <>{GAP}<FreshMark fresh={is} /></>}</figcaption>
      {typeof html === 'string' && (
        <Dialog open={large} onOpenChange={setLarge}>
          <DialogContent size="workspace" data-testid="spec-intent-sketch-large">
            <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
            <DialogBody className="p-0"><LargePage html={html} title={title} /></DialogBody>
          </DialogContent>
        </Dialog>
      )}
    </figure>
  )
}
