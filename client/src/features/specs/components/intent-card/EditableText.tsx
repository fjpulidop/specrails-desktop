import { useEffect, useLayoutEffect, useRef, type RefObject } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../../../lib/utils'
import { cardDrafts, isAdded } from '../../lib/card-drafts'
import { useActs, useDraft, type IntentActs } from './use-intent-acts'

const FIELD = 'block w-full resize-none rounded-control border border-transparent bg-transparent px-2 py-1 text-body text-foreground placeholder:text-muted-foreground transition-colors hover:border-border focus-visible:border-input focus-visible:bg-background focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 read-only:hover:border-transparent'
const NOTE = 'px-1 text-body text-muted-foreground'

/** As high as what it says. */
function useItsHeight(ref: RefObject<HTMLTextAreaElement | null>, text: string): void {
  const fit = (node: HTMLTextAreaElement): void => {
    node.style.height = 'auto'
    node.style.height = `${node.scrollHeight + node.offsetHeight - node.clientHeight}px`
  }
  useLayoutEffect(() => { if (ref.current) fit(ref.current) }, [ref, text])
  // Measured while hidden or collapsed (a plan strip opening, a narrow pane) the height stays a sliver
  // and the text looks empty: measure again whenever the field's width changes.
  useEffect(() => {
    const node = ref.current
    if (!node || typeof ResizeObserver === 'undefined') return
    let width = node.clientWidth
    const observer = new ResizeObserver(() => { if (node.clientWidth !== width) { width = node.clientWidth; fit(node) } })
    observer.observe(node)
    return () => observer.disconnect()
  }, [ref])
}

/** What they were typing in a field that goes away is said: when what it was about has gone too, the card keeps it. */
function useNeverLost(field: string, acts: IntentActs, typedHere: RefObject<boolean>): void {
  const { projectId, specId } = acts, latest = useRef(acts)
  latest.current = acts
  useEffect(() => {
    const end = cardDrafts.show(projectId, specId, field)
    const said = (): void => { const state = cardDrafts.read(projectId, specId, field)?.state; if (state === 'typing' || state === 'said') latest.current.say(field, 'now') }
    return () => {
      end()
      // Another card has the same one. Or it has only changed its place, and it is there in a moment.
      if (cardDrafts.isShown(projectId, specId, field)) { if (typedHere.current) said() }
      else queueMicrotask(() => { if (!cardDrafts.isShown(projectId, specId, field)) said() })
    }
  }, [projectId, specId, field, typedHere])
}

/**
 * Text the person edits in place: it is said when they leave the field, with ⌘↵, or with Enter when it is one sentence, and
 * it follows the Spec while they have not typed in it. What they type stays in it until it is part of the Spec.
 */
export function EditableText({ field, value, label, about = label, placeholder, multiline = true, autoFocus, onLeave, className, testId }: {
  /** What it is of the Intent (`card-drafts`). */
  field: string
  value: string
  label: string
  /** What it is about, for when that is gone and their words are not. */
  about?: string
  placeholder?: string
  /** False: it is one sentence, and Enter says it. */
  multiline?: boolean
  autoFocus?: boolean
  /** One that they opened to write in it: they are done with it. */
  onLeave?: () => void
  /** The look of the field. The room it takes in a row is of whoever puts it there. */
  className?: string
  testId?: string
}) {
  const { t } = useTranslation('specPanel')
  const acts = useActs(), draft = useDraft(acts.projectId, acts.specId, field), text = draft?.text ?? value
  const ref = useRef<HTMLTextAreaElement>(null), typedHere = useRef(false)
  useItsHeight(ref, text)
  useNeverLost(field, acts, typedHere)
  useEffect(() => {
    if (!autoFocus) return
    ref.current?.focus()
    ref.current?.setSelectionRange(text.length, text.length)
  }, []) // eslint-disable-line react-hooks/exhaustive-deps -- once, when it appears
  const isPending = draft !== undefined && draft.state !== 'writing', now = value.trim()
  return (
    <div className="w-full min-w-0" data-field={field} data-draft={draft?.state}>
      <textarea
        ref={ref}
        rows={1}
        value={text}
        aria-label={label}
        placeholder={placeholder}
        data-testid={testId}
        data-typing={draft?.state === 'typing' || undefined}
        // Written, it is another one of the Intent, with its own field: what they typed here meanwhile would be of neither.
        readOnly={draft?.state === 'writing' && isAdded(field)}
        onChange={(event) => { typedHere.current = true; acts.type(field, multiline ? event.target.value : event.target.value.replace(/\n/g, ' '), { was: value, about }) }}
        onBlur={(event) => {
          // The window was left, and not the field: it is there when they come back.
          if (document.activeElement === event.currentTarget) { acts.say(field, 'away'); return }
          typedHere.current = false
          acts.say(field)
          onLeave?.()
        }}
        onKeyDown={(event) => {
          // While a word is being composed, Enter chooses it and Escape takes it back.
          if (event.nativeEvent.isComposing || event.keyCode === 229) return
          if (event.key === 'Enter' && (!multiline || event.metaKey || event.ctrlKey)) { event.preventDefault(); acts.say(field, 'now') }
          // It leaves what they typed, and nothing else. In one with nothing typed, it is for whatever holds the card.
          if (event.key === 'Escape' && (isPending || onLeave)) { event.stopPropagation(); acts.forget(field); onLeave?.() }
        }}
        className={cn(FIELD, className)}
      />
      {draft?.state === 'failed' && (
        <p role="status" className={cn(NOTE, 'flex flex-wrap items-baseline gap-x-2')} data-testid="spec-intent-not-saved">
          <span className="text-destructive">{t('card.notSaved')}</span>
          <button type="button" onClick={() => acts.say(field, 'now')} data-testid="spec-intent-save-again" className="rounded-control text-foreground underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">{t('card.retry')}</button>
        </p>
      )}
      {draft && now && now !== draft.was.trim() && now !== draft.text.trim() && <p role="status" className={cn(NOTE, 'break-words')} data-testid="spec-intent-says-now">{t('card.saysNow', { text: now })}</p>}
    </div>
  )
}
