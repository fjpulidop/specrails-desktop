// What only the person can decide. Every question is open, in the order the agent gave them, with its options as
// choices: the recommended one is taken if they agree without touching it.

import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Check } from 'lucide-react'
import { cn } from '../../../../lib/utils'
import { fieldOf } from '../../lib/card-drafts'
import { ofQuestion, ownAnswer, type AskedQuestion } from '../../lib/intent-card'
import { chosenOption, type SpecQuestion, type SpecRecord } from '../../lib/spec-record'
import { Detail, FreshMark, GAP, Part, StepMark } from './card-parts'
import { ComesOfIt } from './CardCriteria'
import { EditableText } from './EditableText'
import { freshest, type FreshParts } from './use-fresh-parts'
import { useActs } from './use-intent-acts'

const OPTION = 'inline-flex max-w-full min-w-0 items-start gap-1.5 rounded-control border border-border px-2 py-1 text-left text-body text-foreground transition-colors hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50 aria-pressed:border-primary/60 aria-pressed:bg-primary/10'

/** The lamp of a choice: empty, taken if nobody says otherwise, or the person's. */
function Mark({ chosen, theirs }: { chosen: boolean; theirs: boolean }) {
  return (
    <span aria-hidden className={cn('mt-[3px] grid h-3.5 w-3.5 shrink-0 place-items-center rounded-pill border', chosen ? 'border-primary' : 'border-muted-foreground', chosen && theirs && 'bg-primary text-primary-foreground')}>
      {!chosen ? null : theirs ? <Check className="h-2.5 w-2.5" strokeWidth={3} /> : <span className="h-1.5 w-1.5 rounded-pill bg-primary" />}
    </span>
  )
}

/** The person settled it. Otherwise what stands is the recommended answer, or that whoever builds it decides. */
const isTheirs = (question: SpecQuestion): boolean => question.settledBy !== 'recommended' && (question.answer !== undefined || (question.delegated === true && question.settledBy === 'person'))

/** The answers to a question: the ones it offers, one of their own, or whatever the agent decides. */
export function Choices({ question, position, fresh }: AskedQuestion & { fresh: FreshParts }) {
  const { t } = useTranslation('specPanel')
  const { change, drafts } = useActs()
  const [writing, setWriting] = useState(false)
  const theirs = isTheirs(question), chosen = chosenOption(question), options = question.options ?? [], own = ownAnswer(question)
  const field = fieldOf.answer(question.question), isTyped = drafts.fields.has(field), words = useRef<HTMLDivElement>(null)
  const answer = (given: { option: number } | { delegated: true } | { open: true }): void => {
    setWriting(false)
    ofQuestion(question.question).forEach(fresh.see)
    change({ question: position, asked: question.question, ...given })
  }
  // With nothing to choose from, the field is the question's own.
  const isOpen = isTyped || (options.length ? writing || own !== '' : !(question.delegated && theirs))
  /** With words of theirs in it, it takes them back to them: the way to take those away is to empty the field. */
  const other = (): void => {
    if (!isTyped && !own) { setWriting(!writing); return }
    const node = words.current?.querySelector('textarea')
    node?.focus()
    node?.setSelectionRange(node.value.length, node.value.length)
  }
  return (
    <>
      <div role="group" aria-label={question.question} className="flex min-w-0 flex-wrap items-start gap-1.5">
        {options.map((option, index) => (
          <button key={option.text} type="button" aria-pressed={chosen === index} data-testid="spec-intent-option" className={OPTION} onClick={() => answer(chosen === index && theirs ? { open: true } : { option: index })}>
            <Mark chosen={chosen === index} theirs={theirs} />
            <span className="min-w-0 break-words">
              {option.text}
              {option.recommended && <>{GAP}<span className="text-caption text-muted-foreground">{t('card.recommended')}</span></>}
              {option.careful && <span className="block text-caption text-muted-foreground">{t('card.careful', { text: option.careful })}</span>}
            </span>
          </button>
        ))}
        {options.length > 0 && (
          <button type="button" aria-pressed={own !== ''} aria-expanded={isOpen} data-testid="spec-intent-other" data-writes={field} className={OPTION} onClick={other}>
            <Mark chosen={own !== ''} theirs={theirs} />{t('card.other')}
          </button>
        )}
        <button type="button" aria-pressed={!!question.delegated} data-testid="spec-intent-delegate" className={OPTION} onClick={() => answer(question.delegated && theirs ? { open: true } : { delegated: true })}>
          <Mark chosen={!!question.delegated} theirs={theirs} />{t('card.youDecide')}
        </button>
      </div>
      {isOpen && (
        <div ref={words} className="min-w-0">
          <EditableText field={field} value={own} label={t('card.answerTo', { question: question.question })} about={question.question} placeholder={t('card.yourAnswer')} multiline={false} autoFocus={writing && !isTyped && own === ''} onLeave={() => setWriting(false)}
            className="max-w-[75ch] border-border bg-background" testId="spec-intent-answer" />
        </div>
      )}
    </>
  )
}

function Question({ question, position, record, step, fresh, first, readOnly }: AskedQuestion & { record?: SpecRecord; step?: number; fresh: FreshParts; /** Nothing goes on until this one is answered. */ first: boolean; readOnly: boolean }) {
  const { t } = useTranslation('specPanel')
  const parts = ofQuestion(question.question), [, answer] = parts, is = freshest(fresh, parts)
  /** The answer that stood, when another one stands now. */
  const before = fresh.of(answer) ? fresh.before(answer)?.trim() : ''
  return (
    <li data-testid="spec-intent-question" data-position={position} data-settled={isTheirs(question)} data-fresh={is ?? undefined} data-own={fresh.isOwn(parts) || undefined} className="min-w-0">
      <p className="break-words text-strong text-foreground">
        {question.question}<StepMark step={step} />
        {is && <>{GAP}<FreshMark fresh={is} /></>}
        {first && <>{GAP}<span className="inline-block text-caption font-medium text-accent-primary">{t('card.answerFirst')}</span></>}
      </p>
      {question.changes && <p className="mt-0.5 max-w-[75ch] break-words text-body text-muted-foreground">{question.changes}</p>}
      {before && <Detail>{t('card.before', { text: before })}</Detail>}
      {readOnly
        ? <p className="mt-0.5 break-words text-body text-foreground">{question.answer ?? (question.delegated ? t('card.youDecide') : (question.options ?? []).map((option) => option.text).join(' · '))}</p>
        : <div className="mt-1.5 flex min-w-0 flex-col gap-1.5"><Choices question={question} position={position} fresh={fresh} /></div>}
      {record && <div className="mt-1 empty:hidden"><ComesOfIt question={question} record={record} fresh={fresh} readOnly={readOnly} /></div>}
    </li>
  )
}

/** `record`: the Intent, where what each answer makes of it is shown under it. `step`: which one of a plan it is, where the questions of all its steps are one list. That list has a heading of its own. */
export function CardQuestions({ questions, record, fresh, first, step, readOnly = false, heading = true }: { questions: readonly AskedQuestion[]; record?: SpecRecord; fresh: FreshParts; /** The one everything waits for, by its position. */ first: number | null; step?: number; readOnly?: boolean; heading?: boolean }) {
  const { t } = useTranslation('specPanel')
  if (!questions.length) return null
  return (
    <Part title={t('card.questions')} bare={!heading}>
      <ul className="flex min-w-0 flex-col gap-3.5" data-testid="spec-intent-questions">{questions.map(({ question, position }) => <Question key={question.question} question={question} position={position} record={record} step={step} fresh={fresh} first={first === position} readOnly={readOnly} />)}</ul>
    </Part>
  )
}
