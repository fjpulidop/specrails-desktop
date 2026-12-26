// What the agent will do if nobody says otherwise. A line opens to say why, and to have it another way: the one it
// offers, with one press, or one the person writes.

import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { isAskedByThem, type SpecDecision, type SpecRecord } from '../../lib/spec-record'
import { fieldOf } from '../../lib/card-drafts'
import { asAgreed, goneWith, ofQuestion, standingAnswer, type AskedQuestion } from '../../lib/intent-card'
import { CHOICE, Detail, Line, Part, QUIET } from './card-parts'
import { TakenOut } from './CardCriteria'
import { Choices } from './CardQuestions'
import { EditableText } from './EditableText'
import { freshest, type FreshParts } from './use-fresh-parts'
import { useActs } from './use-intent-acts'

const OWN = 'max-w-[75ch] border-border bg-background'

function Decision({ decision, step, fresh, readOnly }: { decision: SpecDecision; step?: number; fresh: FreshParts; readOnly: boolean }) {
  const { t } = useTranslation('specPanel')
  const acts = useActs()
  const [opened, setOpened] = useState(false)
  const [writing, setWriting] = useState(false)
  const { id, turned, otherwise } = decision, theirs = isAskedByThem(decision)
  const part = `decision:${id}`, field = fieldOf.instead(id), typed = acts.drafts.fields.get(field)
  // What they have typed in it stays in sight until the decision says it.
  const open = opened || typed !== undefined
  const change = (given: { turn: true } | { back: true }): void => { fresh.see(part); setWriting(false); acts.change({ decision: id, ...given }) }
  const before = useRef(typed)
  useEffect(() => {
    if (before.current === 'writing' && typed === undefined) setWriting(false)
    before.current = typed
  }, [typed])
  return (
    <Line testId="spec-intent-decision" data-decision-id={id} data-turned={turned ? true : undefined} text={decision.text} label={decision.text} open={open} fresh={theirs ? null : fresh.of(part)} own={fresh.isOwn([part])}
      note={theirs ? t('card.asYouAsked') : undefined} step={step} onToggle={() => { fresh.see(part); setOpened(!open) }}>
      {turned && <TakenOut texts={goneWith(turned)} />}
      {turned && <Detail>{t('card.turned', { text: turned.text })}</Detail>}
      {!turned && decision.reason && <Detail><span className="text-foreground">{t('history.withFields', { what: t('card.why'), fields: '' }).trim()}</span> {decision.reason}</Detail>}
      {!readOnly && (
        <div className="flex min-w-0 flex-col items-start gap-1.5">
          {turned && <button type="button" onClick={() => change({ back: true })} data-testid="spec-intent-back" className={CHOICE}>{t('card.back')}</button>}
          {!turned && otherwise && (
            <button type="button" onClick={() => change({ turn: true })} data-testid="spec-intent-turn" className={`${CHOICE} max-w-full py-0.5`}>
              <span className="min-w-0 break-words">{t('card.instead', { text: otherwise.text })}{otherwise.careful && <span className="block text-caption text-muted-foreground">{t('card.careful', { text: otherwise.careful })}</span>}</span>
            </button>
          )}
          {writing || typed !== undefined
            ? <EditableText field={field} value="" label={t('card.insteadOf', { text: decision.text })} about={decision.text} placeholder={t('card.whatInstead')} multiline={false} autoFocus={writing} onLeave={() => setWriting(false)} className={OWN} testId="spec-intent-instead" />
            : <button type="button" onClick={() => setWriting(true)} data-testid="spec-intent-other-way" data-writes={field} className={QUIET}>{t('card.other')}</button>}
        </div>
      )}
    </Line>
  )
}

/** A question that does not wait for them, with the answer that was taken for it, if it has one. They can still say. */
function Aside({ question, position, step, fresh, readOnly }: AskedQuestion & { step?: number; fresh: FreshParts; readOnly: boolean }) {
  const { t } = useTranslation('specPanel')
  const { fields } = useActs().drafts
  const [opened, setOpened] = useState(false)
  const open = opened || fields.has(fieldOf.answer(question.question))
  const parts = ofQuestion(question.question), answer = standingAnswer(question), before = fresh.before(parts[1])?.trim()
  return (
    <Line testId="spec-intent-left" text={answer ? `${question.question} ${answer}` : question.question} label={question.question} open={open} fresh={freshest(fresh, parts)} own={fresh.isOwn(parts)} note={answer ? undefined : t('card.decidedLater')} step={step} onToggle={() => { parts.forEach(fresh.see); setOpened(!open) }}>
      {question.changes && <Detail>{question.changes}</Detail>}
      {before && <Detail>{t('card.before', { text: before })}</Detail>}
      {!readOnly && <Choices question={question} position={position} fresh={fresh} />}
    </Line>
  )
}

/** `aside`: the questions that go with them. `step`: which one of a plan it is, where the decisions of all its steps are one list. That list has a heading of its own. */
export function CardDecisions({ record, aside, fresh, step, readOnly = false, heading = true }: { record: SpecRecord; aside: readonly AskedQuestion[]; fresh: FreshParts; step?: number; readOnly?: boolean; heading?: boolean }) {
  const { t } = useTranslation('specPanel')
  const { decisions } = asAgreed(record)
  if (!decisions.length && !aside.length) return null
  return (
    <Part title={t('card.decisions')} bare={!heading} testId={heading ? 'spec-intent-decisions' : undefined}>
      <ul className="-ml-1 min-w-0">
        {decisions.map((decision) => <Decision key={decision.id} decision={decision} step={step} fresh={fresh} readOnly={readOnly} />)}
        {aside.map(({ question, position }) => <Aside key={question.question} question={question} position={position} step={step} fresh={fresh} readOnly={readOnly} />)}
      </ul>
    </Part>
  )
}
