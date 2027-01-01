import { RailTrack } from '../../../components/brand/RailTrack'
import { stepWords } from '../../specs/components/spec-panel/spec-words'
import type { Words } from '../lib/said'
import type { SpecView } from '../lib/view'

/** The step its agent is on, as stations of a rail: one every 27 px, twelve at most, and its name. */
export function StepTrack({ step, words: { p } }: { step: NonNullable<SpecView['step']>; words: Words }) {
  const { number, of } = step, shown = Math.min(of, 12), current = Math.ceil((number / of) * shown)
  return (
    <div className="flex min-w-0 items-center gap-x-4 pl-[3px] text-label font-normal text-muted-foreground">
      {shown > 1 && <span aria-hidden className="shrink-0" style={{ width: (shown - 1) * 27 }}>
        <RailTrack className="h-4 min-w-0" stations={Array.from({ length: shown }, (_, index) => ({ id: String(index), label: '', state: index + 1 < current ? 'done' : index + 1 === current ? 'active' : 'pending' }))} />
      </span>}
      <span className="min-w-0 @3xl/schedule:truncate" title={step.text}>{stepWords(p, step)}</span>
    </div>
  )
}
