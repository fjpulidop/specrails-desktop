// The page the agent drew to agree on how it looks. It is somebody else's page: it is shown closed in a frame that runs
// nothing and reaches nothing, never as part of the app's own document.

import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Maximize2 } from 'lucide-react'
import { Dialog, DialogBody, DialogContent, DialogHeader, DialogTitle } from '../../../../components/ui/dialog'
import { specApi } from '../../lib/spec-record-api'
import type { SpecRecord } from '../../lib/spec-record'
import { cn } from '../../../../lib/utils'
import { FreshMark, GAP } from './card-parts'
import type { FreshParts } from './use-fresh-parts'

function Page({ html, title, className, ...frame }: { html: string; title: string; className?: string; tabIndex?: number }) {
  return <iframe sandbox="" srcDoc={html} title={title} referrerPolicy="no-referrer" className={cn('border-0 bg-white', className)} style={{ colorScheme: 'light' }} {...frame} />
}

export function CardSketch({ projectId, specId, sketch, fresh }: { projectId: string; specId: number; sketch: NonNullable<SpecRecord['sketch']>; fresh?: FreshParts }) {
  const { t } = useTranslation('specPanel')
  const [html, setHtml] = useState<string | null>(null)
  const [large, setLarge] = useState(false)
  useEffect(() => {
    let live = true
    void specApi.sketch(projectId, specId).then((page) => { if (live) setHtml(page.html) }, () => { if (live) setHtml(null) })
    return () => { live = false }
  }, [projectId, specId, sketch.hash])
  if (html === null) return null
  const title = sketch.note || t('card.sketch'), is = fresh?.of('sketch') ?? null
  return (
    <figure className="min-w-0" data-testid="spec-intent-sketch" data-fresh={is ?? undefined}>
      {/* Drawn at a third of its size: what is inside is read large, not here. */}
      <button type="button" onClick={() => { fresh?.see('sketch'); setLarge(true) }} aria-label={`${title}. ${t('card.sketchLarge')}`} data-testid="spec-intent-sketch-open"
        className="group relative block h-[160px] w-[256px] max-w-full overflow-hidden rounded-control border border-border transition-colors hover:border-foreground/30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
        <span aria-hidden className="pointer-events-none absolute left-0 top-0 block h-[480px] w-[768px] origin-top-left scale-[0.3334]"><Page html={html} title={title} tabIndex={-1} className="h-full w-full" /></span>
        <span aria-hidden className="absolute bottom-1.5 right-1.5 grid h-6 w-6 place-items-center rounded-control bg-popover text-foreground shadow-1"><Maximize2 className="h-3.5 w-3.5" /></span>
      </button>
      <figcaption className="mt-1 max-w-[75ch] break-words text-caption text-muted-foreground">{title}{is && <>{GAP}<FreshMark fresh={is} /></>}</figcaption>
      <Dialog open={large} onOpenChange={setLarge}>
        <DialogContent size="workspace" data-testid="spec-intent-sketch-large">
          <DialogHeader><DialogTitle>{title}</DialogTitle></DialogHeader>
          <DialogBody className="p-0"><Page html={html} title={title} className="block h-full w-full" /></DialogBody>
        </DialogContent>
      </Dialog>
    </figure>
  )
}
