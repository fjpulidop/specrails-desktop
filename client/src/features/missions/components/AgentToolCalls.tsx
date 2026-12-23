import { memo, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronRight, FileDiff } from 'lucide-react'
import { cn } from '../../../lib/utils'
import { useNow } from '../../../hooks/useNow'
import { RunStateGlyph } from '../../../components/ui/run-state/run-state-glyph'
import type { RunState } from '../../../components/ui/run-state/run-state'
import {
  diffLineCount,
  formatToolDuration,
  languageOf,
  shortPath,
  summarizeToolCalls,
  toolCallDurationMs,
  toolCallFileEdits,
  toolCallInputText,
  toolCallStatus,
  toolCallSummary,
  toolDisplayName,
  type ToolCallStatus,
  type ToolCallView,
  type ToolDiffLine,
  type ToolFileEdit,
} from '../lib/tool-activity'

/** Diff lines shown before "Show N more lines". */
export const DIFF_COLLAPSED_LINES = 12
/** Live rows shown before the older ones fold into "N earlier tool calls". */
const LIVE_VISIBLE_CALLS = 8

const STATUS_STATE: Record<ToolCallStatus, RunState> = { running: 'working', done: 'done', asked: 'needs-input', error: 'failed', settled: 'stopped' }
const STATUS_KEY: Record<ToolCallStatus, string> = { running: 'toolRow.status.running', done: 'toolRow.status.done', asked: 'toolRow.status.asked', error: 'toolRow.status.failed', settled: 'toolRow.status.noResult' }

const MARKER: Record<ToolDiffLine['type'], string> = { add: '+', delete: '−', context: ' ' }
const LINE_TONE: Record<ToolDiffLine['type'], string> = { add: 'bg-accent-success/10', delete: 'bg-destructive/10', context: '' }
const MARK_TONE: Record<ToolDiffLine['type'], string> = { add: 'bg-accent-success/25', delete: 'bg-destructive/25', context: '' }

function DiffText({ line }: { line: ToolDiffLine }) {
  if (!line.marks?.length) return <>{line.text || ' '}</>
  const parts: React.ReactNode[] = []
  let cursor = 0
  line.marks.forEach(([start, end], index) => {
    if (start > cursor) parts.push(line.text.slice(cursor, start))
    parts.push(<mark key={index} className={cn('rounded-sm text-inherit', MARK_TONE[line.type])}>{line.text.slice(start, end)}</mark>)
    cursor = end
  })
  if (cursor < line.text.length) parts.push(line.text.slice(cursor))
  return <>{parts}</>
}

/**
 * A file edit as a unified diff: the path, its language, +/− counts, word-level
 * marks inside rewritten lines, folded past `collapsedLines` lines.
 */
export function AgentToolDiff({ edit, collapsedLines = DIFF_COLLAPSED_LINES }: { edit: ToolFileEdit; collapsedLines?: number }) {
  const { t } = useTranslation('agent')
  const total = diffLineCount([edit])
  const [expanded, setExpanded] = useState(false)
  const folded = !expanded && total > collapsedLines
  let budget = folded ? collapsedLines : Infinity
  const language = languageOf(edit.path)
  return (
    <div className="overflow-hidden rounded-md border border-border/50 bg-background/40" data-testid="agent-tool-diff" role="group" aria-label={t('toolRow.diff.label', { path: edit.path })}>
      <div className="flex min-w-0 items-center gap-2 border-b border-border/40 px-2 py-1 text-caption text-muted-foreground">
        <FileDiff className="h-3 w-3 shrink-0" aria-hidden />
        <span className="min-w-0 truncate font-mono text-foreground" title={edit.path}>{shortPath(edit.path, 4)}</span>
        {language && <span className="shrink-0">{language}</span>}
        {edit.kind === 'write' && <span className="shrink-0">{t('toolRow.diff.newContent')}</span>}
        {edit.kind === 'delete' && <span className="shrink-0">{t('toolRow.diff.deleted')}</span>}
        <span className="ml-auto shrink-0 tabular-nums">
          <span className="text-accent-success">+{edit.added}</span>{' '}
          <span className="text-destructive">−{edit.removed}</span>
        </span>
      </div>
      <div className="overflow-x-auto font-mono text-caption leading-5">
        {edit.hunks.map((hunk, hunkIndex) => {
          if (budget <= 0) return null
          const lines = hunk.lines.slice(0, Math.max(0, budget))
          budget -= lines.length
          return (
            <div key={hunkIndex}>
              {(edit.hunks.length > 1 || hunk.header !== '@@') && <div className="bg-muted/30 px-2 text-muted-foreground" aria-hidden>{hunk.header}</div>}
              {lines.map((line, index) => (
                <div key={index} className={cn('flex min-w-max whitespace-pre pr-2', LINE_TONE[line.type])}>
                  <span aria-hidden className="w-5 shrink-0 select-none text-center text-muted-foreground">{MARKER[line.type]}</span>
                  {line.type !== 'context' && <span className="sr-only">{t(line.type === 'add' ? 'toolRow.diff.added' : 'toolRow.diff.removed')} </span>}
                  <span><DiffText line={line} /></span>
                </div>
              ))}
            </div>
          )
        })}
      </div>
      {(total > collapsedLines || edit.partial) && (
        <div className="flex items-center gap-2 border-t border-border/40 px-2 py-1 text-caption text-muted-foreground">
          {total > collapsedLines && (
            <button type="button" onClick={() => setExpanded((value) => !value)} aria-expanded={expanded} className="rounded-sm text-accent-primary hover:underline">
              {expanded ? t('toolRow.diff.showLess') : t('toolRow.diff.showMore', { count: total - collapsedLines })}
            </button>
          )}
          {edit.partial && <span>{t('toolRow.diff.partial')}</span>}
        </div>
      )}
    </div>
  )
}

/** The first non-empty line of a result, cut for one row. */
function firstOutputLine(output: string | undefined): string {
  if (!output) return ''
  const line = output.split('\n').find((entry) => entry.trim()) ?? ''
  const clean = line.trim()
  return clean.length > 160 ? `${clean.slice(0, 159)}…` : clean
}

function RowDuration({ call, live }: { call: ToolCallView; live: boolean }) {
  const ticking = live && call.output === undefined
  const now = useNow(1000, ticking)
  const ms = toolCallDurationMs(call, ticking ? now : Date.now(), live)
  if (ms === null) return null
  return <span className="ml-auto shrink-0 pl-2 text-caption tabular-nums text-muted-foreground">{formatToolDuration(ms)}</span>
}

/**
 * One tool call: status, name, short arguments and duration on one line. The
 * line toggles the whole input and output; a file edit shows its diff inline.
 */
export const AgentToolCallRow = memo(function AgentToolCallRow({ call, live }: { call: ToolCallView; live: boolean }) {
  const { t } = useTranslation('agent')
  const [open, setOpen] = useState(false)
  const status = toolCallStatus(call, live)
  const { name, mcp } = toolDisplayName(call.tool)
  const summary = useMemo(() => toolCallSummary(call), [call])
  const edits = useMemo(() => toolCallFileEdits(call), [call])
  const outputLine = useMemo(() => firstOutputLine(call.output), [call.output])
  const statusLabel = t(STATUS_KEY[status])
  return (
    <div className="min-w-0" data-testid="agent-tool-row" data-tool-status={status}>
      <button
        type="button"
        onClick={() => setOpen((value) => !value)}
        aria-expanded={open}
        className="group flex w-full min-w-0 items-center gap-2 rounded-md px-1.5 py-0.5 text-left hover:bg-muted/30"
      >
        <RunStateGlyph state={STATUS_STATE[status]} size="xs" label={statusLabel} />
        <span className={cn('shrink-0 font-mono text-label', status === 'error' ? 'text-destructive' : 'text-foreground')}>{name}</span>
        {mcp && <span data-chip="" className="shrink-0 rounded-sm border border-border/60 px-1 text-caption text-muted-foreground">{t('toolRow.mcp')}</span>}
        {summary && <span className="min-w-0 truncate font-mono text-caption text-muted-foreground" title={summary}>{summary}</span>}
        <RowDuration call={call} live={live} />
        <ChevronRight className={cn('h-3 w-3 shrink-0 text-muted-foreground transition-transform motion-reduce:transition-none', open && 'rotate-90')} aria-hidden />
      </button>
      {edits.length > 0 && (
        <div className="mt-1 space-y-1 pl-6">
          {edits.map((edit, index) => <AgentToolDiff key={`${edit.path}:${index}`} edit={edit} />)}
        </div>
      )}
      {/* The result's first line under the call, as a terminal prints it (the whole output opens with the row). */}
      {!open && edits.length === 0 && outputLine && (
        <div className={cn('flex min-w-0 gap-1.5 pl-6 font-mono text-caption', status === 'error' ? 'text-destructive' : 'text-muted-foreground')}>
          <span aria-hidden className="shrink-0 select-none">⎿</span>
          <span className="min-w-0 truncate">{outputLine}</span>
        </div>
      )}
      {open && <ToolCallDetail call={call} status={status} />}
    </div>
  )
})

function ToolCallDetail({ call, status }: { call: ToolCallView; status: ToolCallStatus }) {
  const { t } = useTranslation('agent')
  const input = toolCallInputText(call)
  return (
    <div className="mt-1 space-y-1.5 pl-6 text-caption" data-testid="agent-tool-row-detail">
      <div>
        <div className="text-muted-foreground">{t('toolRow.input')}</div>
        <pre className="max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md bg-background/40 px-2 py-1 font-mono text-foreground">{input || '∅'}</pre>
        {call.detailTruncated && <p className="text-muted-foreground">{t('toolRow.inputClipped')}</p>}
      </div>
      <div>
        <div className={status === 'error' ? 'text-destructive' : 'text-muted-foreground'}>{t(status === 'error' ? 'toolRow.error' : 'toolRow.output')}</div>
        {call.output !== undefined
          ? <pre className={cn('max-h-64 overflow-auto whitespace-pre-wrap break-words rounded-md bg-background/40 px-2 py-1 font-mono', status === 'error' ? 'text-destructive' : 'text-foreground')}>{call.output || t('toolRow.noOutput')}</pre>
          : <p className="text-muted-foreground">{t(status === 'running' ? 'toolRow.waitingOutput' : 'toolRow.noOutputReported')}</p>}
      </div>
    </div>
  )
}

/**
 * The calls of the turn in flight, oldest first. Past `visible` calls the older
 * ones fold into one "N earlier tool calls" toggle, so a long turn stays compact.
 */
export const AgentToolCallList = memo(function AgentToolCallList({ calls, live, visible = LIVE_VISIBLE_CALLS, testId = 'agent-tool-calls' }: { calls: readonly ToolCallView[]; live: boolean; visible?: number; testId?: string }) {
  const { t } = useTranslation('agent')
  const [showAll, setShowAll] = useState(false)
  if (calls.length === 0) return null
  const hidden = showAll ? 0 : Math.max(0, calls.length - visible)
  return (
    <div className="space-y-0.5" data-testid={testId}>
      {hidden > 0 && (
        <button type="button" onClick={() => setShowAll(true)} className="px-1.5 text-caption text-muted-foreground hover:text-foreground hover:underline">
          {t('toolRow.earlier', { count: hidden })}
        </button>
      )}
      {calls.slice(hidden).map((call) => <AgentToolCallRow key={call.id} call={call} live={live} />)}
    </div>
  )
})

/**
 * A settled turn's tool calls above its reply: one quiet line ("Used 7 tools ·
 * edited 2 files +12 −3 · 34s") that opens the rows.
 */
export const AgentTurnToolsSummary = memo(function AgentTurnToolsSummary({ calls }: { calls: readonly ToolCallView[] }) {
  const { t } = useTranslation('agent')
  const [open, setOpen] = useState(false)
  const totals = useMemo(() => summarizeToolCalls(calls), [calls])
  if (calls.length === 0) return null
  const parts = [t('toolRow.summary.tools', { count: totals.tools })]
  if (totals.files > 0) parts.push(t('toolRow.summary.files', { count: totals.files }))
  return (
    <div className="min-w-0" data-testid="agent-turn-tools">
      <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open}
        className="inline-flex max-w-full items-center gap-1.5 rounded-md px-1.5 py-0.5 text-caption text-muted-foreground hover:bg-muted/30 hover:text-foreground">
        <ChevronRight className={cn('h-3 w-3 shrink-0 transition-transform motion-reduce:transition-none', open && 'rotate-90')} aria-hidden />
        <span className="truncate">{parts.join(' · ')}</span>
        {totals.files > 0 && (
          <span className="shrink-0 tabular-nums"><span className="text-accent-success">+{totals.added}</span> <span className="text-destructive">−{totals.removed}</span></span>
        )}
        {totals.asked > 0 && <span className="shrink-0">· {t('toolRow.summary.asked', { count: totals.asked })}</span>}
        {totals.errors > 0 && <span className="shrink-0 text-destructive">· {t('toolRow.summary.failed', { count: totals.errors })}</span>}
        {totals.durationMs !== null && totals.durationMs > 0 && <span className="shrink-0 tabular-nums">· {formatToolDuration(totals.durationMs)}</span>}
      </button>
      {open && <div className="mt-0.5"><AgentToolCallList calls={calls} live={false} visible={Infinity} testId="agent-turn-tool-calls" /></div>}
    </div>
  )
})
