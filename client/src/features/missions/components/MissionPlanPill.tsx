// ─── Mission plan pill ─────────────────────────────────────────────────────────
// The agent's plan of work and how far it got, beside Processes and Resources in
// the composer. Source: the latest silent `mission-plan` system row (server
// mission-plan.ts), written from the agent's own todo list (Claude's task list,
// Codex's update_plan) or `specrails_mission(plan)`, plus the Specrails overlay:
// several steps may be in progress at once, a step whose helpers finished waits
// for the agent's review, a stuck delegated step is blocked, and each step shows
// its helpers as small quiet chips. Hover or focus opens the steps.

import { useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { Bot, Check, Circle, Eye, GitBranch, ListChecks, OctagonAlert } from 'lucide-react'
import { HoverPopover } from '../../../components/ui/hover-popover'
import { RunStateDot } from '../../../components/ui/run-state/run-state-dot'
import type { RunState } from '../../../components/ui/run-state/run-state'
import { cn } from '../../../lib/utils'
import { useDelegatedSteps, type DelegatedStepView } from '../lib/delegated-steps-api'

export type PlanStepStatus = 'pending' | 'in_progress' | 'review' | 'blocked' | 'completed'
export type PlanHelperState = 'running' | 'done' | 'failed' | 'blocked' | 'cancelled'
export interface PlanStepHelper { kind: 'subagent' | 'step'; id: string; label: string; state: PlanHelperState }
export interface MissionPlanStep { id: string | null; content: string; status: PlanStepStatus; helpers: PlanStepHelper[] }
export interface MissionPlanView { title: string | null; steps: MissionPlanStep[]; at: string | null }

const STATUSES: readonly PlanStepStatus[] = ['pending', 'in_progress', 'review', 'blocked', 'completed']
const HELPER_STATES: readonly PlanHelperState[] = ['running', 'done', 'failed', 'blocked', 'cancelled']

function parseHelpers(value: unknown): PlanStepHelper[] {
  if (!Array.isArray(value)) return []
  return value.flatMap((raw) => {
    const helper = raw && typeof raw === 'object' ? raw as Record<string, unknown> : null
    if (!helper || (helper.kind !== 'subagent' && helper.kind !== 'step') || typeof helper.id !== 'string' || !HELPER_STATES.includes(helper.state as PlanHelperState)) return []
    return [{ kind: helper.kind, id: helper.id, label: typeof helper.label === 'string' ? helper.label : '', state: helper.state as PlanHelperState }]
  })
}

/** The plan in a system row's content (either row format), or null when it is not one. */
export function parseMissionPlanRow(content: string): MissionPlanView | null {
  if (!content.startsWith('{') || !content.includes('"mission-plan"')) return null
  try {
    const row = JSON.parse(content) as { kind?: unknown; title?: unknown; steps?: unknown; at?: unknown }
    if (row.kind !== 'mission-plan' || !Array.isArray(row.steps)) return null
    const steps = row.steps.flatMap((raw): MissionPlanStep[] => {
      const step = raw && typeof raw === 'object' ? raw as { id?: unknown; content?: unknown; status?: unknown; helpers?: unknown } : null
      return step && typeof step.content === 'string' && step.content.trim()
        ? [{
          id: typeof step.id === 'string' ? step.id : null,
          content: step.content,
          status: STATUSES.includes(step.status as PlanStepStatus) ? step.status as PlanStepStatus : 'pending',
          helpers: parseHelpers(step.helpers),
        }]
        : []
    })
    return steps.length ? { title: typeof row.title === 'string' && row.title.trim() ? row.title : null, steps, at: typeof row.at === 'string' ? row.at : null } : null
  } catch { return null }
}

/** The mission's current plan: the latest plan row among its messages. */
export function latestPlan(messages: ReadonlyArray<{ role: string; content: string }>): MissionPlanView | null {
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]!
    if (message.role !== 'system') continue
    const plan = parseMissionPlanRow(message.content)
    if (plan) return plan
  }
  return null
}

/** A small progress ring: the share of steps done. */
function ProgressRing({ done, total }: { done: number; total: number }) {
  const radius = 6
  const circumference = 2 * Math.PI * radius
  const share = total ? done / total : 0
  return (
    <svg viewBox="0 0 16 16" className="h-4 w-4 shrink-0 -rotate-90" aria-hidden>
      <circle cx="8" cy="8" r={radius} fill="none" strokeWidth="2" className="stroke-border" />
      <circle cx="8" cy="8" r={radius} fill="none" strokeWidth="2" strokeLinecap="round"
        strokeDasharray={circumference} strokeDashoffset={circumference * (1 - share)}
        className={cn('transition-[stroke-dashoffset] duration-500', share === 1 ? 'stroke-accent-success' : 'stroke-accent-primary')} />
    </svg>
  )
}

function StepIcon({ status }: { status: PlanStepStatus }) {
  if (status === 'completed') {
    return <span className="mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center rounded-full bg-accent-success/15 text-accent-success"><Check className="h-3 w-3" aria-hidden /></span>
  }
  if (status === 'in_progress') {
    return (
      <span className="relative mt-0.5 inline-flex h-4 w-4 shrink-0 items-center justify-center" aria-hidden>
        <span className="absolute inset-0 animate-spin rounded-full border-2 border-accent-primary/25 border-t-accent-primary motion-reduce:animate-none" />
      </span>
    )
  }
  if (status === 'review') return <Eye className="mt-0.5 h-4 w-4 shrink-0 text-accent-primary" aria-hidden />
  if (status === 'blocked') return <OctagonAlert className="mt-0.5 h-4 w-4 shrink-0 text-accent-warning" aria-hidden />
  return <Circle className="mt-0.5 h-4 w-4 shrink-0 text-muted-foreground [stroke-dasharray:3_3]" aria-hidden />
}

const SEGMENT: Record<PlanStepStatus, string> = {
  completed: 'bg-accent-primary', in_progress: 'bg-accent-primary/40', review: 'bg-accent-primary/60', blocked: 'bg-accent-warning/60', pending: 'bg-muted',
}
const STEP_TEXT: Record<PlanStepStatus, string> = {
  completed: 'text-muted-foreground line-through decoration-muted-foreground/40',
  in_progress: 'font-medium text-foreground', review: 'text-foreground', blocked: 'text-foreground', pending: 'text-muted-foreground',
}
const DELEGATED_TONE: Record<string, string> = {
  integrated: 'text-accent-success', conflicts: 'text-accent-warning', failed: 'text-destructive', budget_exhausted: 'text-accent-warning', cancelled: 'text-muted-foreground',
}
/** A helper's state in the app's status vocabulary (running is the working lamp, never a pulsing colour of its own). */
const HELPER_RUN_STATE: Record<PlanHelperState, RunState> = {
  running: 'working', done: 'done', failed: 'failed', blocked: 'blocked', cancelled: 'stopped',
}
const matchKey = (text: string) => text.replace(/\s+/g, ' ').trim().toLowerCase()
/** Sub-agent chips shown per step before "+N". */
const MAX_CHIPS = 3

/** A delegated step, quietly: who runs it (Specrails, apart) and where it is. */
function DelegatedLine({ step }: { step: DelegatedStepView }) {
  const { t } = useTranslation('agent')
  const files = step.integration?.conflicts?.length ?? step.result.diffstat?.files ?? 0
  return (
    <span className={cn('mt-0.5 flex items-center gap-1 text-xs', DELEGATED_TONE[step.state] ?? 'text-muted-foreground')} data-testid="mission-plan-delegated" data-state={step.state}>
      <GitBranch className="h-3 w-3 shrink-0" aria-hidden />
      {t('missionPlan.delegated.label')} · {t(`missionPlan.delegated.state.${step.state}`)}
      {files > 0 && (step.state === 'integrated' || step.state === 'conflicts' || step.state === 'ready') ? ` · ${t('missionPlan.delegated.files', { count: files })}` : ''}
    </span>
  )
}

/** The sub-agents working on a step: one small chip each (its label and a state dot), live first. */
function HelperChips({ helpers }: { helpers: PlanStepHelper[] }) {
  const { t } = useTranslation('agent')
  const agents = helpers.filter((helper) => helper.kind === 'subagent' && helper.state !== 'cancelled')
  if (!agents.length) return null
  const shown = agents.slice(0, MAX_CHIPS)
  return (
    <span className="mt-1 flex flex-wrap items-center gap-1" data-testid="mission-plan-helpers">
      {shown.map((helper) => (
        <span key={helper.id} data-testid="mission-plan-helper" data-state={helper.state}
          title={`${helper.label} · ${t(`missionPlan.helper.state.${helper.state}`)}`}
          className="inline-flex max-w-[11rem] items-center gap-1 rounded-full border border-border/60 px-1.5 py-px text-caption font-normal leading-4 text-muted-foreground">
          <Bot className="h-3 w-3 shrink-0" aria-hidden />
          <span className="truncate">{helper.label || t('missionPlan.helper.unnamed')}</span>
          <RunStateDot state={HELPER_RUN_STATE[helper.state]} className="shrink-0" />
          <span className="sr-only">{t(`missionPlan.helper.state.${helper.state}`)}</span>
        </span>
      ))}
      {agents.length > shown.length && <span className="text-caption font-normal text-muted-foreground">{t('missionPlan.helper.more', { count: agents.length - shown.length })}</span>}
    </span>
  )
}

/** `projectId` / `conversationId`: the mission's delegated steps show on their plan step (absent: none read). */
export function MissionPlanPill({ messages, projectId, conversationId }: { messages: ReadonlyArray<{ role: string; content: string }>; projectId?: string | null; conversationId?: string | null }) {
  const { t } = useTranslation('agent')
  const plan = useMemo(() => latestPlan(messages), [messages])
  const delegated = useDelegatedSteps(projectId, conversationId)
  // A delegated step sits on the plan step the server linked it to, else on the step with its text.
  const byStep = useMemo(() => {
    const map = new Map<number, DelegatedStepView>()
    if (!plan) return map
    const linked = new Map<string, number>()
    plan.steps.forEach((step, index) => step.helpers.forEach((helper) => { if (helper.kind === 'step') linked.set(helper.id, index) }))
    for (const step of delegated) {
      const index = linked.get(step.id) ?? plan.steps.findIndex((item) => matchKey(item.content) === matchKey(step.step))
      if (index >= 0) map.set(index, step) // the latest attempt of a step wins
    }
    return map
  }, [delegated, plan])
  if (!plan) return null
  const placed = new Set([...byStep.values()].map((step) => step.id))
  // Delegated steps no plan step carries (the plan was rewritten since): one row per step, its latest attempt.
  const latestUnplanned = new Map<string, DelegatedStepView>()
  for (const step of delegated) if (!placed.has(step.id)) latestUnplanned.set(matchKey(step.step), step)
  const unplanned = [...latestUnplanned.values()]
  const done = plan.steps.filter((step) => step.status === 'completed').length
  const total = plan.steps.length
  const current = plan.steps.filter((step) => step.status === 'in_progress')
  const review = plan.steps.filter((step) => step.status === 'review').length
  const blocked = plan.steps.filter((step) => step.status === 'blocked').length
  return (
    <HoverPopover
      label={t('missionPlan.title')}
      description={t('missionPlan.description')}
      testId="agent-composer-plan-popover"
      width={420}
      fill
      trigger={
        <button
          type="button"
          aria-label={t('missionPlan.open', { done, total })}
          data-testid="agent-composer-plan"
          className="relative inline-flex h-8 min-w-8 shrink-0 items-center justify-center gap-1.5 rounded-md px-1.5 text-sm text-muted-foreground hover:bg-muted/40 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary"
        >
          <ProgressRing done={done} total={total} />
          <span className="hidden @min-[1120px]:inline">{t('missionPlan.button')}</span>
          <span className="text-caption font-medium tabular-nums">{done}/{total}</span>
          {blocked > 0 && <span className="h-1.5 w-1.5 rounded-full bg-accent-warning" data-testid="agent-composer-plan-blocked" aria-hidden />}
        </button>
      }
    >
      {/* Head and foot stay put; the plan and the other delegated steps each scroll in their own region, so a
          long plan never pushes the panel past the window. */}
      <div className="flex min-h-0 flex-1 flex-col gap-3" data-testid="mission-plan">
        <div className="flex shrink-0 items-center gap-2">
          <ListChecks className="h-4 w-4 shrink-0 text-accent-primary" aria-hidden />
          <p className="min-w-0 flex-1 truncate text-sm font-medium text-foreground">{plan.title ?? t('missionPlan.title')}</p>
          <span className="shrink-0 text-xs tabular-nums text-muted-foreground">{t('missionPlan.progress', { done, total })}</span>
        </div>
        <div className="flex shrink-0 gap-0.5" aria-hidden>
          {plan.steps.map((step, index) => (
            <span key={index} className={cn('h-1 flex-1 rounded-full transition-colors duration-500',
              step.status === 'completed' && done === total ? 'bg-accent-success' : SEGMENT[step.status])} />
          ))}
        </div>
        <ol className="flex min-h-[4.5rem] flex-[3_1_auto] flex-col gap-2.5 overflow-y-auto overscroll-contain pr-2 [scrollbar-gutter:stable] [scrollbar-width:thin]" data-testid="mission-plan-steps">
          {plan.steps.map((step, index) => (
            <li key={step.id ?? `${index}:${step.content}`} className="flex items-start gap-2.5 text-sm" data-status={step.status}>
              <StepIcon status={step.status} />
              <span className={cn('min-w-0 leading-5', STEP_TEXT[step.status])}>
                {step.content}
                <span className="sr-only"> · {t(`missionPlan.status.${step.status}`)}</span>
                {(step.status === 'review' || step.status === 'blocked') && (
                  <span className={cn('block text-xs font-normal', step.status === 'blocked' ? 'text-accent-warning' : 'text-muted-foreground')} data-testid="mission-plan-step-note">
                    {t(`missionPlan.stepNote.${step.status}`)}
                  </span>
                )}
                {byStep.get(index) && <DelegatedLine step={byStep.get(index)!} />}
                <HelperChips helpers={step.helpers} />
              </span>
            </li>
          ))}
        </ol>
        {unplanned.length > 0 && (
          <div className="flex min-h-[4.5rem] flex-[1_1_auto] flex-col gap-2 border-t border-border/60 pt-3" data-testid="mission-plan-delegated-other">
            <p className="flex shrink-0 items-baseline justify-between gap-2 text-xs text-muted-foreground">
              <span className="font-medium">{t('missionPlan.delegated.other')}</span>
              <span className="tabular-nums">{unplanned.length}</span>
            </p>
            <ul className="flex min-h-0 flex-1 flex-col gap-2.5 overflow-y-auto overscroll-contain pr-2 [scrollbar-gutter:stable] [scrollbar-width:thin]">
              {unplanned.map((step) => (
                <li key={step.id} className="text-sm leading-5 text-muted-foreground">
                  {/* A step an agent named with a whole sentence: two lines, the rest on hover. */}
                  <span className="line-clamp-2" title={step.step}>{step.step}</span>
                  <DelegatedLine step={step} />
                </li>
              ))}
            </ul>
          </div>
        )}
        {current.length > 0 && done < total && <p className="line-clamp-2 shrink-0 text-xs text-muted-foreground" data-testid="mission-plan-now">{t('missionPlan.now', { step: current.map((step) => step.content).join(' · ') })}</p>}
        {(review > 0 || blocked > 0) && done < total && (
          <p className="text-xs text-muted-foreground" data-testid="mission-plan-attention">
            {[review > 0 ? t('missionPlan.reviewCount', { count: review }) : null, blocked > 0 ? t('missionPlan.blockedCount', { count: blocked }) : null].filter(Boolean).join(' · ')}
          </p>
        )}
        {done === total && <p className="text-xs text-accent-success">{t('missionPlan.allDone')}</p>}
      </div>
    </HoverPopover>
  )
}
