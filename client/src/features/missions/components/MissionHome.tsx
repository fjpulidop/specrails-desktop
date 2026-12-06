import { Compass } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { composerDrafts, composerReferenceDrafts, writeComposerDraft } from '../lib/agent-composer-drafts'
import { AgentComposer } from './AgentComposer'
import { MissionHomeHeader } from './MissionHomeHeader'

/**
 * A mission that has not started, wherever it shows (the new-mission screen, or
 * a mission created empty, e.g. opened beside another): the mark and greeting
 * for its project, the composer with its project selector, and the three
 * starters. One piece, so both read the same.
 */
export function MissionHome({ draftKey, projectId }: {
  /** The composer draft the starters write into (the new mission's, or the mission's own). */
  draftKey: string
  /** The project the greeting names; omitted for the new-mission screen (the active project). */
  projectId?: string | null
}) {
  return <>
    <MissionHomeHeader projectId={projectId} />
    <AgentComposer autoFocus />
    <MissionStarters draftKey={draftKey} />
  </>
}

/**
 * The empty state teaches the composer's three moves (reference, act, plan)
 * and its two shortcuts, in one quiet row under the card. A starter appends
 * its trigger to the new-mission draft and returns focus to the editor, so
 * `@` and `/` open their palette exactly as if typed.
 */
function MissionStarters({ draftKey }: { draftKey: string }) {
  const { t } = useTranslation('agent')
  const insert = (text: string, event: React.MouseEvent<HTMLButtonElement>): void => {
    const draft = composerDrafts.get(draftKey) ?? ''
    const next = `${draft}${draft && !/\s$/.test(draft) ? ' ' : ''}${text}`
    writeComposerDraft(draftKey, next, composerReferenceDrafts.get(draftKey) ?? [])
    const scope = event.currentTarget.closest('[data-agent-empty-composer]')
    requestAnimationFrame(() => {
      const editor = scope?.querySelector<HTMLElement>('[data-mission-composer] [role="textbox"]')
      if (!editor) return
      editor.focus()
      const selection = editor.ownerDocument.getSelection()
      if (!selection) return
      const range = editor.ownerDocument.createRange()
      range.selectNodeContents(editor)
      range.collapse(false)
      selection.removeAllRanges()
      selection.addRange(range)
    })
  }
  const chip = 'u-enter inline-flex h-8 items-center gap-1.5 rounded-control border border-border/60 px-3 text-label text-foreground transition-colors duration-150 hover:bg-accent hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary'
  return (
    <div className="mt-3 flex flex-col items-center gap-2" data-testid="agent-empty-starters">
      <div className="flex flex-wrap items-center justify-center gap-2">
        <button type="button" className={chip} style={{ animationDelay: '0ms' }} onClick={(e) => insert('@', e)}>
          <span aria-hidden className="font-mono text-accent-primary">@</span>{t('starter.reference')}
        </button>
        <button type="button" className={chip} style={{ animationDelay: '24ms' }} onClick={(e) => insert('/', e)}>
          <span aria-hidden className="font-mono text-accent-highlight">/</span>{t('starter.action')}
        </button>
        <button type="button" className={chip} style={{ animationDelay: '48ms' }} onClick={(e) => insert(t('starter.planSpec'), e)}>
          <Compass className="h-3 w-3 text-accent-intent" aria-hidden />{t('starter.plan')}
        </button>
      </div>
      <p className="text-center text-xs text-muted-foreground">{t('emptyLegend')}</p>
    </div>
  )
}

