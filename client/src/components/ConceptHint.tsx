import { useEffect, useState, useSyncExternalStore } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowRight, SquareTerminal, X } from 'lucide-react'
import { cn } from '../lib/utils'
import { openDocs } from '../lib/docs-events'
import { helpTarget, type HelpTopicId } from '../lib/help-topics'
import { useInterfaceLevel } from '../context/InterfaceLevelContext'
import { tourRunning } from '../features/onboarding/lib/tour-model'
import type { ConceptHintId } from '../lib/interface-level'

/** Each hint's glossary entry. */
const CONCEPT_HINT_TOPICS: Record<ConceptHintId, HelpTopicId> = {
  mission: 'glossaryMission',
  spec: 'glossarySpec',
  rail: 'glossaryRail',
}

/**
 * "Coming from Claude Code or Codex?" at the first contact with a concept: one
 * line that maps it to what the person already knows, a link to the glossary
 * and a close button. Each hint shows once (the server records it as seen the
 * moment it appears), stays until closed or until its surface goes away, and
 * waits while a tour card is on screen. Renders nothing without the interface
 * provider, so other windows and tests are unchanged.
 */
export function ConceptHint({ id, className }: { id: ConceptHintId; className?: string }) {
  const { t } = useTranslation('onboarding')
  const { claimHint, fresh, state } = useInterfaceLevel()
  const touring = useSyncExternalStore(tourRunning.subscribe, tourRunning.get, tourRunning.get)
  const [shown, setShown] = useState(false)
  const [closed, setClosed] = useState(false)

  // Re-checked whenever the state changes: "Show the tips again" makes a hint pending once more.
  // Whether a tour is starting is read now, not as it was when this was drawn: both may mount in one go.
  useEffect(() => {
    if (shown || closed || touring || tourRunning.get() || !fresh) return
    if (claimHint(id)) setShown(true)
  }, [claimHint, closed, fresh, id, shown, touring, state])

  if (!shown || closed) return null
  const topic = CONCEPT_HINT_TOPICS[id]
  return (
    <aside
      aria-label={t('concepts.label')}
      data-testid={`concept-hint-${id}`}
      data-agent-interactive
      className={cn('flex items-start gap-2.5 rounded-card border border-border/60 bg-surface/50 px-3 py-2 text-xs text-muted-foreground', className)}
    >
      <SquareTerminal className="mt-0.5 size-3.5 shrink-0 text-accent-primary" aria-hidden />
      <div className="min-w-0 flex-1 space-y-0.5">
        <p className="font-medium text-foreground">{t('concepts.from')}</p>
        <p>{t(`concepts.hint.${id}`)}</p>
        <button
          type="button"
          onClick={(event) => { event.stopPropagation(); openDocs(helpTarget(topic)) }}
          onMouseDown={(event) => event.stopPropagation()}
          className="inline-flex items-center gap-1 rounded-control text-foreground underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
          data-testid={`concept-hint-${id}-glossary`}
        >
          {t('concepts.glossary')}
          <ArrowRight className="size-3" aria-hidden />
        </button>
      </div>
      <button
        type="button"
        onClick={(event) => { event.stopPropagation(); setClosed(true) }}
        onMouseDown={(event) => event.stopPropagation()}
        aria-label={t('concepts.dismiss')}
        title={t('concepts.dismiss')}
        className="-mr-1 -mt-0.5 inline-grid size-6 shrink-0 place-items-center rounded-control transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        data-testid={`concept-hint-${id}-dismiss`}
      >
        <X className="size-3.5" aria-hidden />
      </button>
    </aside>
  )
}
