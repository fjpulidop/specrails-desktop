// What the agent will do if nobody says otherwise. A line opens to say why, and to have it another way: the one it
// offers, with one press, or one the person writes.

import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { definingDecisions, type SpecDecision, type SpecRecord } from '../../lib/spec-record'
import { ofQuestion, standingAnswer, type AskedQuestion } from '../../lib/intent-card'
import { CHOICE, Detail, Line, Part, QUIET } from './card-parts'
import { Choices } from './CardQuestions'
import { EditableText } from './EditableText'
import { freshest, type FreshParts } from './use-fresh-parts'
import type { IntentActs } from './use-intent-acts'

const OWN = 'max-w-[75ch] border-border bg-background'

function Decision({ decision, step, acts, fresh, readOnly }: { decision: SpecDecision; step?: number; acts: IntentActs; fresh: FreshParts; readOnly: boolean }) {
  const { t } = useTranslation('specPanel')
  const [open, setOpen] = useState(false)
  const [writing, setWriting] = useState(false)
  const { id, turned, otherwise } = decision
  const part = `decision:${id}`
  const change = (given: { turn: true } | { back: true }): void => { fresh.see(part); setWriting(false); acts.change({ decision: id, ...given }) }
  // What they wrote stays in its field until the decision says it.
  useEffect(() => setWriting(false), [turned?.at])
  return (
    <Line testId="spec-intent-decision" data-decision-id={id} data-turned={turned ? true : undefined} text={decision.text} label={decision.text} open={open} fresh={turned ? null : fresh.of(part)}
      note={turned ? t('card.asYouAsked') : undefined} step={step} onToggle={() => { fresh.see(part); setOpen(!open) }}>
      {turned ? <Detail>{t('card.turned', { text: turned.text })}</Detail> : <Detail><span className="text-foreground">{t('card.why')}:</span> {decision.reason}</Detail>}
      {!readOnly && (
        <div className="flex min-w-0 flex-col items-start gap-1.5">
          {turned && <button type="button" onClick={() => change({ back: true })} data-testid="spec-intent-back" className={CHOICE}>{t('card.back')}</button>}
          {!turned && otherwise && (
            <button type="button" onClick={() => change({ turn: true })} data-testid="spec-intent-turn" className={`${CHOICE} max-w-full py-0.5`}>
              <span className="min-w-0 break-words">{t('card.instead', { text: otherwise.text })}{otherwise.careful && <span className="block text-caption text-muted-foreground">{t('card.careful', { text: otherwise.careful })}</span>}</span>
            </button>
          )}
          {writing
            ? <EditableText value="" onCommit={(instead) => { if (instead) acts.change({ decision: id, instead }, `decision:${id}`) }} label={t('card.insteadOf', { text: decision.text })} placeholder={t('card.whatInstead')} multiline={false} autoFocus onLeave={() => setWriting(false)} className={OWN} testId="spec-intent-instead" />
            : <button type="button" onClick={() => setWriting(true)} data-testid="spec-intent-other-way" className={QUIET}>{t('card.other')}</button>}
        </div>
      )}
    </Line>
  )
}

/** A question that does not wait for them, with the answer that was taken for it, if it has one. They can still say. */
function Aside({ question, position, step, acts, fresh, readOnly }: AskedQuestion & { step?: number; acts: IntentActs; fresh: FreshParts; readOnly: boolean }) {
  const { t } = useTranslation('specPanel')
  const [open, setOpen] = useState(false)
  const parts = ofQuestion(question.question), answer = standingAnswer(question), before = fresh.before(parts[1])?.trim()
  return (
    <Line testId="spec-intent-left" text={answer ? `${question.question} ${answer}` : question.question} label={question.question} open={open} fresh={freshest(fresh, parts)} note={answer ? undefined : t('card.decidedLater')} step={step} onToggle={() => { parts.forEach(fresh.see); setOpen(!open) }}>
      {question.changes && <Detail>{question.changes}</Detail>}
      {before && <Detail>{t('card.before', { text: before })}</Detail>}
      {!readOnly && <Choices question={question} position={position} acts={acts} fresh={fresh} />}
    </Line>
  )
}

/** `aside`: the questions that go with them. `step`: which one of a plan it is, where the decisions of all its steps are one list. That list has a heading of its own. */
export function CardDecisions({ record, aside, acts, fresh, step, readOnly = false, heading = true }: { record: SpecRecord; aside: readonly AskedQuestion[]; acts: IntentActs; fresh: FreshParts; step?: number; readOnly?: boolean; heading?: boolean }) {
  const { t } = useTranslation('specPanel')
  const decisions = definingDecisions(record)
  if (!decisions.length && !aside.length) return null
  const list = (
    <ul className="-ml-1 min-w-0">
      {decisions.map((decision) => <Decision key={decision.id} decision={decision} step={step} acts={acts} fresh={fresh} readOnly={readOnly} />)}
      {aside.map(({ question, position }) => <Aside key={question.question} question={question} position={position} step={step} acts={acts} fresh={fresh} readOnly={readOnly} />)}
    </ul>
  )
  return heading ? <Part title={t('card.decisions')} testId="spec-intent-decisions">{list}</Part> : list
}
