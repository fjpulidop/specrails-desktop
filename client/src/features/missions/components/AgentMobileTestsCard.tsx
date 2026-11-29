// ─── The app's own tests (OpenSpec change `add-mobile-app-tests`) ────────────
// A server-authored system row (`mobile-tests`) for a run of the app's tests (XCTest on the simulator, Gradle unit
// and instrumented, flutter test, Jest) the mission's agent or the person started. Updated in place while it runs:
// each suite with its counts and duration, and its failures (test, message, file:line) one click away.

import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronDown, ChevronRight, FlaskConical, Loader2, RotateCw } from 'lucide-react'
import { cn } from '../../../lib/utils'
import { RunStateGlyph } from '../../../components/ui/run-state/run-state-glyph'
import { RunStatePill } from '../../../components/ui/run-state/run-state-pill'
import type { RunState } from '../../../components/ui/run-state/run-state'
import { runAppTests } from '../lib/mobile-app-tests'

type SuiteStatus = 'passed' | 'failed' | 'error' | 'skipped'
export interface MobileTestsFailure { name: string; message: string; file: string | null; line: number | null; severity?: 'error' | 'warning' }
export interface MobileTestsSuite { kind: string; platform: 'ios' | 'android' | null; label: string; status: SuiteStatus; total: number; passed: number; failed: number; skipped: number; durationMs: number; detail: string | null; failures: MobileTestsFailure[]; moreFailures?: number; issues?: { errors: number; warnings: number } }
export interface MobileTestsRow {
  kind: 'mobile-tests'
  projectId: string
  conversationId: string | null
  runId: string
  state: 'running' | 'passed' | 'failed' | 'error'
  platforms: Array<'ios' | 'android'>
  /** What the run covered (a re-run repeats it). */
  scopes: Array<'unit' | 'device' | 'lint'>
  suites: MobileTestsSuite[]
  detail: string | null
}

const RUN_STATE: Record<MobileTestsRow['state'], RunState> = { running: 'working', passed: 'done', failed: 'failed', error: 'blocked' }
const SUITE_STATE: Record<SuiteStatus, RunState> = { passed: 'done', failed: 'failed', error: 'blocked', skipped: 'stopped' }
const STATES = Object.keys(RUN_STATE)

/** Parse a system row; null when it is not a test run. */
export function parseMobileTestsRow(content: string): MobileTestsRow | null {
  if (!content.startsWith('{')) return null
  let o: Record<string, unknown>
  try { o = JSON.parse(content) as Record<string, unknown> } catch { return null }
  if (!o || o.kind !== 'mobile-tests' || typeof o.projectId !== 'string' || typeof o.runId !== 'string' || !STATES.includes(o.state as string)) return null
  const suites = Array.isArray(o.suites) ? (o.suites as MobileTestsSuite[]).filter((suite) => suite && typeof suite.label === 'string') : []
  return {
    kind: 'mobile-tests', projectId: o.projectId, runId: o.runId, state: o.state as MobileTestsRow['state'],
    conversationId: typeof o.conversationId === 'string' ? o.conversationId : null,
    platforms: Array.isArray(o.platforms) ? (o.platforms as unknown[]).filter((platform): platform is 'ios' | 'android' => platform === 'ios' || platform === 'android') : [],
    scopes: Array.isArray(o.scopes) ? (o.scopes as unknown[]).filter((scope): scope is 'unit' | 'device' | 'lint' => scope === 'unit' || scope === 'device' || scope === 'lint') : [],
    suites, detail: typeof o.detail === 'string' && o.detail.trim() ? o.detail : null,
  }
}

const seconds = (ms: number) => (ms >= 60_000 ? `${Math.floor(ms / 60_000)}m ${Math.round((ms % 60_000) / 1000)}s` : `${(ms / 1000).toFixed(ms < 10_000 ? 1 : 0)}s`)

export function AgentMobileTestsCard({ row }: { row: MobileTestsRow }) {
  const { t } = useTranslation('agent')
  const [open, setOpen] = useState<Set<number>>(() => new Set(row.suites.map((suite, index) => (suite.status === 'failed' ? index : -1)).filter((index) => index >= 0)))
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  // Tests and linters count apart: a test fails, a linter reports errors.
  const tests = row.suites.filter((suite) => !suite.issues)
  const failed = tests.reduce((sum, suite) => sum + suite.failed, 0)
  const total = tests.reduce((sum, suite) => sum + suite.total, 0)
  const lintErrors = row.suites.reduce((sum, suite) => sum + (suite.issues?.errors ?? 0), 0)
  const title = row.state === 'running' ? t('appTests.running')
    : row.state === 'passed' ? (total ? t('appTests.passed', { count: total }) : t('appTests.lintPassed'))
    : row.state === 'failed' ? (failed ? t('appTests.failed', { count: failed, total }) : t('appTests.lintFailed', { count: lintErrors }))
    : t('appTests.error')
  const rerun = async () => {
    setBusy(true); setError(null)
    const outcome = await runAppTests(row.projectId, { conversationId: row.conversationId, platforms: row.platforms, scopes: row.scopes })
    setBusy(false)
    if (!outcome.ok) setError(outcome.error || t('appTests.runFailed'))
  }

  return (
    <section data-testid="agent-mobile-tests" data-state={row.state} aria-label={t('appTests.title')} className="rounded-xl border border-border/60 bg-surface/50 px-3.5 py-3 text-xs">
      <div className="flex items-start gap-2">
        <FlaskConical aria-hidden className="mt-0.5 h-4 w-4 shrink-0 text-accent-info" />
        <div className="min-w-0 flex-1">
          <div className="flex flex-wrap items-center gap-2">
            <p className="font-medium text-foreground">{title}</p>
            <RunStatePill state={RUN_STATE[row.state]} label={t(`appTests.state.${row.state}`)} />
          </div>
          {row.detail && row.state !== 'running' && <p className="mt-1 leading-4 text-muted-foreground">{row.detail}</p>}
          {row.suites.length > 0 && (
            <ul className="mt-2 space-y-1">
              {row.suites.map((suite, index) => {
                const expandable = suite.failures.length > 0
                const expanded = open.has(index)
                return (
                  <li key={`${suite.kind}-${suite.platform ?? 'all'}`} data-testid="agent-mobile-tests-suite" data-status={suite.status}>
                    <button type="button" data-agent-interactive disabled={!expandable} aria-expanded={expandable ? expanded : undefined}
                      onClick={() => setOpen((current) => { const next = new Set(current); if (next.has(index)) next.delete(index); else next.add(index); return next })}
                      className={cn('flex w-full items-center gap-2 rounded-md px-1.5 py-1 text-left', expandable ? 'hover:bg-muted/40' : 'cursor-default')}>
                      {expandable ? (expanded ? <ChevronDown className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden /> : <ChevronRight className="h-3 w-3 shrink-0 text-muted-foreground" aria-hidden />) : <span className="w-3 shrink-0" aria-hidden />}
                      <RunStateGlyph state={SUITE_STATE[suite.status]} size="sm" />
                      <span className="min-w-0 flex-1 truncate text-foreground">{suite.label}</span>
                      <span className="shrink-0 tabular-nums text-muted-foreground">
                        {suite.status === 'skipped' ? t('appTests.noTests') : suite.status === 'error' ? t('appTests.didNotRun')
                          : suite.issues ? (suite.issues.errors || suite.issues.warnings ? '' : t('appTests.clean'))
                          : t('appTests.counts', { passed: suite.passed, total: suite.total })}
                        {suite.issues && suite.status !== 'error' ? <>
                          {suite.issues.errors > 0 && <span className="text-destructive">{t('appTests.errorsCount', { count: suite.issues.errors })}</span>}
                          {suite.issues.warnings > 0 && <span className={cn(suite.issues.errors > 0 && 'ml-1.5')}>{t('appTests.warningsCount', { count: suite.issues.warnings })}</span>}
                        </> : suite.failed > 0 && <span className="ml-1.5 text-destructive">{t('appTests.failedCount', { count: suite.failed })}</span>}
                        {suite.durationMs > 0 && <span className="ml-1.5">· {seconds(suite.durationMs)}</span>}
                      </span>
                    </button>
                    {suite.status === 'error' && suite.detail && <p className="ml-[3.25rem] mt-0.5 leading-4 text-muted-foreground">{suite.detail}</p>}
                    {expandable && expanded && (
                      <ol className="ml-[3.25rem] mt-1 space-y-1.5 border-l border-border/50 pl-2.5">
                        {suite.failures.map((failure, failureIndex) => (
                          <li key={failureIndex} data-testid="agent-mobile-tests-failure">
                            <p className="break-words font-mono text-foreground">
                              {failure.severity && <span className={cn('mr-1.5 font-sans', failure.severity === 'error' ? 'text-destructive' : 'text-muted-foreground')}>{t(`appTests.severity.${failure.severity}`)}</span>}{failure.name}
                            </p>
                            {failure.file && <p className="font-mono text-caption text-accent-info">{failure.file}{failure.line ? `:${failure.line}` : ''}</p>}
                            <p className="whitespace-pre-wrap break-words font-mono text-caption leading-4 text-muted-foreground">{failure.message.split('\n').slice(0, 4).join('\n')}</p>
                          </li>
                        ))}
                        {suite.moreFailures ? <li className="text-muted-foreground">{t('appTests.moreFailures', { count: suite.moreFailures })}</li> : null}
                      </ol>
                    )}
                  </li>
                )
              })}
            </ul>
          )}
          {error && <p role="alert" className="mt-1.5 leading-4 text-destructive">{error}</p>}
          {row.state !== 'running' && row.conversationId && (
            <div className="mt-2 flex flex-wrap items-center gap-1.5">
              <button type="button" data-agent-interactive data-testid="agent-mobile-tests-rerun" disabled={busy} onClick={() => void rerun()}
                className="inline-flex min-h-7 items-center gap-1.5 rounded-md border border-border/60 px-2.5 text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60">
                {busy ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <RotateCw className="h-3 w-3" aria-hidden />}{t('appTests.rerun')}
              </button>
            </div>
          )}
        </div>
      </div>
    </section>
  )
}
