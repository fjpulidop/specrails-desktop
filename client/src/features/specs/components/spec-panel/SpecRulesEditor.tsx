// The rules of a rail, as the person sets them for one Spec. Every Spec starts with the
// project's; any of them can be changed for it. Only the person changes them: the agent
// that builds the Spec has no way to reach this.

import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Input } from '../../../../components/ui/input'
import { Switch } from '../../../../components/ui/switch'
import { cn } from '../../../../lib/utils'
import { specApi } from '../../lib/spec-record-api'
import { SPEC_RULE_NAMES, type SpecRuleName, type SpecRules } from '../../lib/spec-record'
import { ruleLabel } from './spec-words'

const AREA = 'w-full resize-y rounded-control border border-input bg-background px-2 py-1 text-body text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50'
const lines = (text: string): string[] => [...new Set(text.split('\n').map((line) => line.trim()).filter(Boolean))]
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/** Whether what the form holds can be sent: every figure in it is one the rules take. */
export function rulesAreValid(rules: SpecRules): boolean {
  const positive = (value: number | null): boolean => value === null || (Number.isFinite(value) && value > 0)
  return positive(rules.budget.minutes) && positive(rules.budget.spendUsd)
    && (rules.noProgress === null || (Number.isInteger(rules.noProgress.warnAt) && Number.isInteger(rules.noProgress.stopAt) && rules.noProgress.warnAt >= 1 && rules.noProgress.stopAt > rules.noProgress.warnAt))
    && Number.isInteger(rules.specrailsFailure.retries) && rules.specrailsFailure.retries >= 0 && rules.specrailsFailure.retries <= 10
}

/**
 * Writes what the person changed: a rule that now says what the project says goes back to
 * the project's; any other that moved is set for this Spec.
 */
export async function applyRules(projectId: string, specId: number, before: SpecRules, after: SpecRules, project: SpecRules, changed: ReadonlySet<string>): Promise<void> {
  for (const rule of SPEC_RULE_NAMES) {
    if (same(before[rule], after[rule])) continue
    if (same(after[rule], project[rule])) { if (changed.has(rule)) await specApi.setRule(projectId, specId, rule) }
    else await specApi.setRule(projectId, specId, rule, after[rule])
  }
}

/**
 * Makes what the form holds the project's own rules, for every Spec that starts from now on.
 * This Spec then simply follows them: what had been changed only for it goes back to the project's.
 */
export async function applyRulesToProject(projectId: string, specId: number, after: SpecRules, project: SpecRules, changed: ReadonlySet<string>): Promise<void> {
  for (const rule of SPEC_RULE_NAMES) if (!same(after[rule], project[rule])) await specApi.setProjectRule(projectId, rule, after[rule])
  for (const rule of SPEC_RULE_NAMES) if (changed.has(rule)) await specApi.setRule(projectId, specId, rule)
}

function Rule({ name, hint, control, children }: { name: string; hint: string; control?: ReactNode; children?: ReactNode }) {
  return (
    <div className="py-2.5">
      <div className="flex items-start gap-3">
        <div className="min-w-0 flex-1">
          <p className="text-strong text-foreground">{name}</p>
          <p className="text-body text-muted-foreground">{hint}</p>
        </div>
        {control}
      </div>
      {children && <div className="mt-2">{children}</div>}
    </div>
  )
}

export function Limit({ label, unit, value, fallback, step, onChange, testId }: { label: string; unit: string; value: number | null; fallback: number; step: number; onChange: (value: number | null) => void; testId: string }) {
  const { t } = useTranslation('specPanel')
  // What was typed, kept while it is not yet a figure (an empty box while they retype it).
  const [text, setText] = useState(value === null ? '' : String(value))
  return (
    <div className="flex flex-wrap items-center gap-x-3 gap-y-1.5">
      <span className="w-20 shrink-0 text-body text-foreground">{label}</span>
      <span className="flex items-center gap-1.5">
        <Input type="number" inputMode="decimal" min={step} step={step} disabled={value === null} value={value === null ? '' : text} aria-label={`${label} (${unit})`} data-testid={testId}
          onChange={(event) => { setText(event.target.value); const next = Number(event.target.value); onChange(event.target.value.trim() === '' || !Number.isFinite(next) ? Number.NaN : next) }}
          className="num h-7 w-24" />
        <span className="text-body text-muted-foreground">{unit}</span>
      </span>
      <label className="ml-auto flex items-center gap-2 text-body text-muted-foreground">
        {t('rules.noLimit')}
        <Switch checked={value === null} aria-label={`${label}: ${t('rules.noLimit')}`} data-testid={`${testId}-none`}
          onCheckedChange={(none) => { if (none) onChange(null); else { setText(String(fallback)); onChange(fallback) } }} />
      </label>
    </div>
  )
}

export function SpecRulesEditor({ rules, onChange, show = SPEC_RULE_NAMES, scope = 'spec', className }: {
  rules: SpecRules
  onChange: (rules: SpecRules) => void
  /** `project`: the rules every Spec of the project starts with, so the words speak of all of them. */
  scope?: 'spec' | 'project'
  /** Which rules to show, in order. The limit comes first: it is the one a launch most often changes. */
  show?: readonly SpecRuleName[]
  className?: string
}) {
  const { t } = useTranslation('specPanel')
  const set = <K extends SpecRuleName>(rule: K, value: SpecRules[K]): void => onChange({ ...rules, [rule]: value })
  const forProject = scope === 'project'
  const blocks: Record<SpecRuleName, ReactNode> = {
    budget: (
      <Rule name={ruleLabel(t, 'budget')} hint={t(forProject ? 'rules.hint.budgetProject' : 'rules.hint.budget')}>
        <div className="flex flex-col gap-2">
          <Limit label={t('rules.usage.time')} unit={t('rules.unit.minutes')} value={rules.budget.minutes} fallback={240} step={1} onChange={(minutes) => set('budget', { ...rules.budget, minutes })} testId="spec-rule-minutes" />
          <Limit label={t('rules.usage.spend')} unit="USD" value={rules.budget.spendUsd} fallback={10} step={0.5} onChange={(spendUsd) => set('budget', { ...rules.budget, spendUsd })} testId="spec-rule-spend" />
        </div>
      </Rule>
    ),
    machine: (
      <Rule name={ruleLabel(t, 'machine')} hint={t('rules.hint.machine')} control={<Switch checked={rules.machine.strict} aria-label={ruleLabel(t, 'machine')} data-testid="spec-rule-machine" onCheckedChange={(strict) => set('machine', { ...rules.machine, strict })} />}>
        <textarea rows={2} value={rules.machine.allow.join('\n')} aria-label={t(forProject ? 'rules.field.allowProject' : 'rules.field.allow')} placeholder={t(forProject ? 'rules.field.allowPlaceholderProject' : 'rules.field.allowPlaceholder')} data-testid="spec-rule-machine-allow"
          onChange={(event) => set('machine', { ...rules.machine, allow: event.target.value.split('\n') })} onBlur={(event) => set('machine', { ...rules.machine, allow: lines(event.target.value) })} className={AREA} />
      </Rule>
    ),
    keepTheBar: <Rule name={ruleLabel(t, 'keepTheBar')} hint={t('rules.hint.keepTheBar')} control={<Switch checked={rules.keepTheBar} aria-label={ruleLabel(t, 'keepTheBar')} data-testid="spec-rule-keep-the-bar" onCheckedChange={(on) => set('keepTheBar', on)} />} />,
    personOnly: (
      <Rule name={ruleLabel(t, 'personOnly')} hint={t('rules.hint.personOnly')}>
        <textarea rows={2} value={rules.personOnly.provided.join('\n')} aria-label={t('rules.field.provided')} placeholder={t('rules.field.providedPlaceholder')} data-testid="spec-rule-provided"
          onChange={(event) => set('personOnly', { provided: event.target.value.split('\n') })} onBlur={(event) => set('personOnly', { provided: lines(event.target.value) })} className={AREA} />
      </Rule>
    ),
    noProgress: (
      <Rule name={ruleLabel(t, 'noProgress')} hint={t('rules.hint.noProgress')} control={<Switch checked={rules.noProgress !== null} aria-label={ruleLabel(t, 'noProgress')} data-testid="spec-rule-no-progress" onCheckedChange={(on) => set('noProgress', on ? { warnAt: 3, stopAt: 6 } : null)} />}>
        {rules.noProgress && (
          <div className="flex flex-wrap items-center gap-x-4 gap-y-1.5 text-body text-foreground">
            <label className="flex items-center gap-1.5">{t('rules.field.warnAt')}<Input type="number" min={1} step={1} value={Number.isFinite(rules.noProgress.warnAt) ? rules.noProgress.warnAt : ''} onChange={(event) => set('noProgress', { ...rules.noProgress!, warnAt: event.target.value === '' ? Number.NaN : Number(event.target.value) })} className="num h-7 w-16" /></label>
            <label className="flex items-center gap-1.5">{t('rules.field.stopAt')}<Input type="number" min={2} step={1} value={Number.isFinite(rules.noProgress.stopAt) ? rules.noProgress.stopAt : ''} onChange={(event) => set('noProgress', { ...rules.noProgress!, stopAt: event.target.value === '' ? Number.NaN : Number(event.target.value) })} className="num h-7 w-16" /></label>
          </div>
        )}
      </Rule>
    ),
    specrailsFailure: (
      <Rule name={ruleLabel(t, 'specrailsFailure')} hint={t('rules.hint.specrailsFailure')}
        control={<label className="flex items-center gap-1.5 text-body text-muted-foreground">{t('rules.field.retries')}<Input type="number" min={0} max={10} step={1} value={Number.isFinite(rules.specrailsFailure.retries) ? rules.specrailsFailure.retries : ''} data-testid="spec-rule-retries" onChange={(event) => set('specrailsFailure', { retries: event.target.value === '' ? Number.NaN : Number(event.target.value) })} className="num h-7 w-16" /></label>} />
    ),
  }
  return <div className={cn('divide-y divide-border/50', className)} data-testid="spec-rules-editor">{show.map((rule) => <div key={rule}>{blocks[rule]}</div>)}</div>
}
