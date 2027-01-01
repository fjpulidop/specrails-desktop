// Who builds them and what each one may take at most: a sentence, and its controls at a press. They go for all of the chosen ones.

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SegmentedControl } from '../../../components/ui/segmented-control'
import { AgentRuntimeSelector } from '../../missions/components/AgentRuntimeSelector'
import type { useEngineChoice } from '../../missions/components/useEngineChoice'
import { Limit } from '../../specs/components/spec-panel/SpecRulesEditor'
import { useFocusOnOpen } from '../hooks/useFocusOnOpen'
import type { Build } from '../lib/schedule-api'
import type { Words } from '../lib/said'
import { lasted } from '../lib/when'
import { Field } from './WhenFields'

/** `minutes`: what each of the chosen ones may work now. They are said once when they are all the same. `isThere`: on another computer, whose agents nobody here knows: each one is built by its own. */
export function Builders({ minutes, build, choice, onChange, words, isThere = false }: { isThere?: boolean; minutes: Array<number | null>; build: Build; choice: ReturnType<typeof useEngineChoice>; onChange: (build: Build) => void; words: Words }) {
  const { s, clock } = words, { t: p } = useTranslation('specPanel'), [isOpen, setOpen] = useState(false)
  const most = build.budget?.minutes ?? minutes[0] ?? null, isSame = build.budget !== null || minutes.every((one) => one === minutes[0]), budget = build.budget ?? { minutes: most, spendUsd: null }
  const box = useFocusOnOpen<HTMLDivElement>(isOpen), said = !isSame ? s('dialog.whoOwnLimits') : most === null ? s('dialog.whoNoTime') : s('dialog.who', { time: lasted(clock, most * 60_000) })
  return <div ref={box} className="space-y-3">{isOpen ? <>
    {!isThere && <Field label={s('dialog.agent')}>
      <SegmentedControl label={s('dialog.agent')} value={build.engine ? 'one' : 'mission'} onChange={(value) => onChange({ ...build, engine: value === 'one' ? choice.value : null })} options={[{ value: 'mission', label: s('dialog.agentOfMission') }, { value: 'one', label: s('dialog.agentOne') }]} />
      {build.engine && <AgentRuntimeSelector {...choice.selector} />}
    </Field>}
    <Field label={s('dialog.each')}>
      <div className="w-full space-y-2">
        <Limit label={p('rules.usage.time')} unit={p('rules.unit.minutes')} value={budget.minutes} fallback={240} step={1} onChange={(value) => onChange({ ...build, budget: { ...budget, minutes: value } })} testId="schedule-each-minutes" />
        <Limit label={p('rules.usage.spend')} unit="USD" value={budget.spendUsd} fallback={10} step={0.5} onChange={(value) => onChange({ ...build, budget: { ...budget, spendUsd: value } })} testId="schedule-each-spend" />
      </div>
    </Field>
  </> : <p className="text-caption text-muted-foreground">{said} <button type="button" onClick={() => setOpen(true)} className="rounded-[4px] font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">{s('where.change')}</button></p>}</div>
}
