import { useId, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight } from 'lucide-react'
import { cn } from '../../../../lib/utils'
import { EditableText } from './EditableText'
import type { Fresh, FreshParts } from './use-fresh-parts'
import { useOpened } from './use-go-to'

export const QUIET = 'inline-flex min-h-6 shrink-0 items-center gap-1 rounded-control px-1.5 text-left text-label text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 disabled:cursor-not-allowed disabled:opacity-50'
/** The same, for what is done to the line it is under. */
export const CHOICE = cn(QUIET, 'border border-border text-foreground')
/** The foot of a panel with what is there to press: it stays in view. A shadow of its own colour covers what passes beside and under it, where the panel has its margin. What scrolls it keeps that room free with `scroll-pb-[var(--foot,8rem)]`: `--foot` is how high it is, where whoever draws it measures it. */
export const IN_VIEW = 'sticky bottom-0 z-10 border-t border-border bg-popover pb-0.5 pt-2.5 shadow-[0_8px_0_8px_var(--color-popover)]'
/** Between the words of a line and what follows them on it. Where the line breaks it goes, so what is left starts under the words. */
export const GAP = '\u2002'

/** A part of the card under its heading. `action`: what is done to the whole of it, beside the heading. `bare`: without its heading, and with what they are writing in it as it was when that changes. */
export function Part({ title, action, children, hidden, bare = false, testId }: { title: string; action?: ReactNode; children: ReactNode; hidden?: boolean; bare?: boolean; testId?: string }) {
  const id = useId()
  return (
    <section aria-labelledby={bare ? undefined : id} hidden={hidden} data-testid={testId} className="min-w-0">
      {!bare && <div className="mb-0.5 flex min-h-6 min-w-0 flex-wrap items-center gap-x-1.5"><h3 id={id} className="text-label text-muted-foreground">{title}</h3>{action}</div>}
      {children}
    </section>
  )
}

/** One word that opens what it names. `own`: what is new inside is what something they did has left. */
export function Fold({ label, open, onToggle, controls, strong = false, fresh = null, own = false, testId }: { label: string; open: boolean; onToggle: () => void; /** The id of what it opens. */ controls: string; /** It holds something that is still theirs to look at. */ strong?: boolean; fresh?: Fresh; own?: boolean; testId?: string }) {
  return (
    <button type="button" aria-expanded={open} aria-controls={open ? controls : undefined} data-testid={testId} data-fresh={fresh ?? undefined} data-own={own || undefined} onClick={onToggle} className={cn(QUIET, '-ml-1.5 pl-0.5', (open || strong) && 'text-foreground')}>
      <ChevronRight className={cn('h-3.5 w-3.5 transition-transform motion-reduce:transition-none', open && 'rotate-90')} aria-hidden />{label}{fresh && <> <FreshMark fresh={fresh} /></>}
    </button>
  )
}

export function FreshMark({ fresh }: { fresh: Fresh }) {
  const { t } = useTranslation('specPanel')
  return fresh ? <span className="text-caption font-medium text-accent-info">{t(`card.fresh.${fresh}`)}</span> : null
}

/** One line of the card, whole, that opens to say more and to be changed. `field`: its own words can be edited once it is open. */
export function Line({ text, open, onToggle, label, note, step, fresh = null, own = false, field, children, plain = false, testId, ...data }: {
  text: string
  open: boolean
  onToggle: () => void
  /** What the line is, for whoever cannot see where it stands. */
  label: string
  /** Something to know of it without opening it. */
  note?: string
  step?: number
  fresh?: Fresh
  /** What is new in it is what something they did has left. */
  own?: boolean
  field?: string
  children?: ReactNode
  /** A list to read, more than to open: a dot instead of the arrow. */
  plain?: boolean
  testId?: string
  [data: `data-${string}`]: string | boolean | undefined
}) {
  const detail = useId()
  const opened = useOpened<HTMLLIElement>(open)
  const isField = open && field !== undefined
  return (
    <li ref={opened} data-testid={testId} data-fresh={fresh ?? undefined} data-own={own || undefined} className="min-w-0" {...data}>
      <div className="flex min-w-0 items-start">
        <button type="button" aria-expanded={open} aria-controls={open ? detail : undefined} aria-label={isField ? label : undefined} onClick={onToggle}
          className={cn('group flex min-w-0 items-start rounded-control text-left text-body text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50', isField ? 'shrink-0' : 'flex-1')}>
          <span className="grid h-[26px] w-5 shrink-0 place-items-center text-muted-foreground" aria-hidden>
            {plain && !open ? <span className="h-1 w-1 rounded-pill bg-muted-foreground" /> : <ChevronRight className={cn('h-3.5 w-3.5 transition-transform motion-reduce:transition-none', open && 'rotate-90')} />}
          </span>
          {!isField && (
            <span className="min-w-0 flex-1 break-words px-1 py-[3px]">
              {text}<StepMark step={step} />
              {(fresh || note) && <>{GAP}<span className="inline-flex flex-wrap items-baseline gap-x-2"><FreshMark fresh={fresh} />{note && <span className="text-caption text-muted-foreground">{note}</span>}</span></>}
            </span>
          )}
        </button>
        {isField && <EditableText field={field} value={text} label={label} about={text} multiline={false} className="px-1 py-0.5" />}
      </div>
      {open && <div id={detail} className="flex min-w-0 flex-col gap-1.5 pb-2 pl-6">{children}</div>}
    </li>
  )
}

/** Which step of a plan it is about, where those of all its steps are listed together. */
export function StepMark({ step }: { step: number | undefined }) {
  const { t } = useTranslation('specPanel')
  return step === undefined ? null : <>{GAP}<span className="whitespace-nowrap text-caption font-normal text-muted-foreground">{t('card.step.name', { step })}</span></>
}

/** Something said about a line, under it. */
export const Detail = ({ children, className }: { children: ReactNode; className?: string }) => <p className={cn('min-w-0 break-words text-body text-muted-foreground', className)}>{children}</p>

/** Under something of the card that is always in sight, when it is not as they last had it in front: that, and what it said. */
export function Since({ part, fresh, said }: { part: string; fresh: FreshParts; /** What it said, in the words of that part. */ said?: (before: string) => string }) {
  const { t } = useTranslation('specPanel')
  const is = fresh.of(part), before = fresh.before(part)
  return is && (
    <p tabIndex={-1} data-fresh={is} data-own={fresh.isOwn([part]) || undefined} data-part={part} className="min-w-0 break-words text-body text-muted-foreground outline-none">
      <FreshMark fresh={is} />{is === 'changed' && before && <> {said ? said(before) : t('card.before', { text: before })}</>}
    </p>
  )
}
