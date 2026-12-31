// The two lines of a turn beside what the agent says: what a group of its calls
// did, which opens them, and how a turn that did not end by itself ended.
import { memo, useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight } from 'lucide-react'
import { RunStateGlyph } from '../../../components/ui/run-state/run-state-glyph'
import { TechnicalDetail } from '../../../components/ui/technical-detail'
import { formatElapsed } from '../../../lib/format-duration'
import { cn } from '../../../lib/utils'
import { usePieceCalls } from '../hooks/useAgentLive'
import { useSecondsSince } from '../hooks/useSecondsSince'
import { getWorkCalls } from '../lib/agent-api'
import { toolCallTarget, type ToolCallView } from '../lib/tool-activity'
import { toolLabel } from '../lib/tool-label'
import { elapsedWords, endWords, withoutAgents, workWords, type TurnEnd, type TurnWork } from '../lib/turn-work'
import { AgentToolCallList } from './AgentToolCalls'

/** The call that runs: what it is, on what, and for how long from its second second on. `more`: others that run beside it. */
function RunningCall({ call, more, isFirst }: { call: ToolCallView; more: number; isFirst: boolean }) {
  const { t } = useTranslation('agent')
  const seconds = useSecondsSince(call.at)
  const target = toolCallTarget(call)
  return (
    <>
      <span className="shrink-0">{!isFirst && ' · '}{toolLabel(call, t)}</span>
      {target && <span className="min-w-0 truncate font-mono text-caption" title={target}>{target}</span>}
      {seconds > 1 && <span className="shrink-0 tabular-nums">{formatElapsed(seconds * 1_000)}</span>}
      {more > 0 && <span className="shrink-0 tabular-nums">+{more}</span>}
    </>
  )
}

const beside = (hasAgentsCard: boolean, calls: readonly ToolCallView[]): readonly ToolCallView[] => hasAgentsCard ? calls.filter((call) => call.do !== 'agent') : calls

/** The calls of a group: the ones that this window has seen, and from the journal of its session the ones that it has not. */
function WorkCalls({ id, conversationId, total, seen, hasAgentsCard, isLive }: { id: string; conversationId: string; total: number; seen: readonly ToolCallView[]; hasAgentsCard: boolean; isLive: boolean }) {
  const { t } = useTranslation('agent')
  const [read, setRead] = useState<readonly ToolCallView[] | null>(null)
  const [hasFailed, setHasFailed] = useState(false)
  const isMissing = seen.length < total && read === null
  useEffect(() => {
    if (!isMissing) return
    let isGone = false
    getWorkCalls(conversationId, id).then((calls) => { if (!isGone) setRead(calls) }, () => { if (!isGone) setHasFailed(true) })
    return () => { isGone = true }
  }, [conversationId, id, isMissing])
  if (isMissing) {
    return hasFailed
      ? <p role="alert" className="flex min-h-6 items-center text-caption text-destructive">{t('subagents.activityFailed')}</p>
      : <p className="flex min-h-6 items-center text-caption text-muted-foreground">{t('subagents.loadingActivity')}</p>
  }
  const heard = new Map(seen.map((call) => [call.id, call]))
  const calls = read ? [...beside(hasAgentsCard, read).map((call) => heard.get(call.id) ?? call), ...seen.filter((call) => !read.some(({ id: known }) => known === call.id))] : seen
  return <AgentToolCallList calls={calls} live={isLive} visible={isLive ? undefined : Infinity} testId="agent-turn-tool-calls" />
}

/** Whether the person last left open, or closed, a line that was running: the next ones begin as they left it. */
let beginsShown = false

/**
 * What a group of calls did: `Read 4 files · ran 3 commands · 1 failed · 34s`, and while one runs, what it is. It is the
 * same line from its first call on, always as tall, and opens the calls.
 */
export const TurnWorkLine = memo(function TurnWorkLine({ id, conversationId, work: whole, isLive, hasAgentsCard = false }: {
  id: string
  conversationId: string
  work: TurnWork
  /** Its turn runs: a call without a result is one that has not ended. */
  isLive: boolean
  /** The sub-agents that it launched have a card, which tells them and their time: the line tells what was done beside them. */
  hasAgentsCard?: boolean
}) {
  const { t } = useTranslation('agent')
  const work = hasAgentsCard ? withoutAgents(whole) : whole
  const seen = beside(hasAgentsCard, usePieceCalls(id))
  const mayGrow = isLive && work.endedAt === null
  const [isShown, setIsShown] = useState(() => mayGrow && beginsShown)
  const isRunning = isLive && work.running > 0
  const { did, asked, failed, erred, time } = workWords(work, t, isRunning)
  const running = isRunning ? seen.filter(({ output }) => output === undefined) : []
  const newest = running[running.length - 1]
  const canShow = work.canOpen === true || seen.length > 0
  const line = (
    <>
      {did.length > 0 && (
        <span className="min-w-0 truncate">
          {did.map(({ text, added, removed }, index) => (
            <span key={index}>
              {index > 0 && ' · '}{text}
              {added && <span className="tabular-nums"> +{added}</span>}
              {removed && <span className="tabular-nums"> −{removed}</span>}
            </span>
          ))}
        </span>
      )}
      {erred && <span className="shrink-0">{did.length > 0 && ' · '}{erred}</span>}
      {asked && <span className="shrink-0">{(did.length > 0 || erred) && ' · '}{asked}</span>}
      {failed && <span className="shrink-0 text-destructive">{(did.length > 0 || erred || asked) && ' · '}{failed}</span>}
      {newest && <RunningCall key={newest.id} call={newest} more={work.running - 1} isFirst={did.length === 0} />}
      {isRunning && !newest && did.length === 0 && <span>{t('activity.tool.working')}</span>}
      {time && work === whole && <span className="shrink-0 tabular-nums"> · {time}</span>}
    </>
  )
  const testId = isRunning ? 'agent-tool-row' : 'agent-turn-tools'
  const lineClass = 'flex h-6 max-w-full min-w-0 items-center gap-1 text-label text-muted-foreground'
  if (!canShow) return <p data-testid={testId} className={lineClass}>{line}</p>
  return (
    <div className="min-w-0">
      <button
        type="button"
        data-testid={testId}
        aria-expanded={isShown}
        onClick={() => {
          setIsShown(!isShown)
          if (mayGrow) beginsShown = !isShown
        }}
        className={cn(lineClass, 'rounded-control text-left transition-colors hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary')}
      >
        {line}
        <ChevronRight className={cn('h-3 w-3 shrink-0 transition-transform motion-reduce:transition-none', isShown && 'rotate-90')} aria-hidden />
      </button>
      {isShown && <WorkCalls id={id} conversationId={conversationId} total={work.calls} seen={seen} hasAgentsCard={hasAgentsCard} isLive={isLive} />}
    </div>
  )
})

export function TurnEndLine({ end }: { end: TurnEnd }) {
  const { t } = useTranslation('agent')
  const isFailure = end.status === 'failed'
  const words = endWords(end, t)
  const time = elapsedWords(end.startedAt, end.endedAt)
  return (
    <div data-testid="agent-turn-end" data-status={end.status} className="grid grid-cols-[auto_1fr] gap-x-1.5 text-label text-muted-foreground">
      <span className="flex h-6 items-center"><RunStateGlyph state={isFailure ? 'failed' : 'stopped'} size="xs" /></span>
      <p className="py-1">
        <span className={cn(isFailure && 'text-destructive')}>{words}</span>
        {time && <span className="tabular-nums">{/[.。]$/.test(words) ? ' ' : ' · '}{time}</span>}
      </p>
      {end.detail && <TechnicalDetail summary={t('common:errors.technicalDetails')} className="col-start-2 pb-1 text-caption">{end.detail}</TechnicalDetail>}
    </div>
  )
}
