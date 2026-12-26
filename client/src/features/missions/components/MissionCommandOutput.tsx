import { useEffect, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { Check, Copy, Square, SquareTerminal } from 'lucide-react'
import { cn } from '../../../lib/utils'
import { useCopyFeedback } from '../hooks/useCopyFeedback'
import { useTerminals } from '../../terminals/context/TerminalsContext'
import { goesOn, openCommandRunInTerminal, stopCommandRun, useMissionCommandRun } from '../lib/mission-command-runs'

const BUTTON = 'flex h-6 w-6 items-center justify-center rounded-md text-muted-foreground hover:bg-background/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary'

/** The log of a command run from a reply: it grows up to a maximum height, then scrolls. */
export function MissionCommandOutput({ runKey, conversationId }: { runKey: string; conversationId: string }) {
  const { t } = useTranslation('agent')
  const terminals = useTerminals()
  const run = useMissionCommandRun(runKey)
  const { copied, failed, copy } = useCopyFeedback()
  const logRef = useRef<HTMLDivElement>(null)
  // Follows the output unless the person has scrolled up to read.
  const follow = useRef(true)
  useEffect(() => {
    const log = logRef.current
    if (log && follow.current) log.scrollTop = log.scrollHeight
  }, [run?.output])
  if (!run) return null
  const copyLabel = copied ? t('copied') : failed ? t('header.copyFailed') : t('runCommand.copy')
  const status = run.status === 'running' ? t('runCommand.running')
    : run.status === 'stopping' ? t('runCommand.stopping')
    : run.status === 'stopped' ? t('runCommand.stopped')
    : run.exitCode ? t('runCommand.failed', { code: run.exitCode })
    : t('runCommand.done')
  // It has been asked to end: pressing again does not ask.
  const byForce = run.status === 'stopping'
  const stopLabel = byForce ? t('runCommand.force') : t('runCommand.stop')
  return (
    <div className="mt-1 rounded-md border border-border/50 bg-surface/30" data-testid="agent-command-output" data-agent-interactive>
      {/* Same columns as the command block's Run and Copy above (right-8, right-1.5; the 1px is this box's border). */}
      <div className="flex items-center gap-0.5 py-0.5 pl-2 pr-[5px]">
        <span role="status" className="flex-1 text-xs text-muted-foreground">{status}</span>
        {goesOn(run) && run.sessionId && (
          <button type="button" className={cn(BUTTON, byForce && 'text-destructive hover:text-destructive')} aria-label={stopLabel} title={stopLabel} onClick={() => void stopCommandRun(terminals, runKey)}>
            <Square className="h-3 w-3" aria-hidden />
          </button>
        )}
        <button type="button" className={BUTTON} aria-label={t('runCommand.open')} title={t('runCommand.open')} onClick={() => void openCommandRunInTerminal(terminals, runKey, conversationId)}>
          <SquareTerminal className="h-3.5 w-3.5" aria-hidden />
        </button>
        {run.output && (
          <button type="button" className={BUTTON} aria-label={copyLabel} title={copyLabel} onClick={() => void copy(run.output)}>
            {copied ? <Check className="h-3.5 w-3.5 text-accent-success" aria-hidden /> : <Copy className={cn('h-3.5 w-3.5', failed && 'text-destructive')} aria-hidden />}
          </button>
        )}
      </div>
      {run.output && (
        <div
          ref={logRef}
          tabIndex={0}
          role="log"
          aria-label={t('runCommand.output', { command: run.command })}
          onScroll={(e) => { const el = e.currentTarget; follow.current = el.scrollHeight - el.scrollTop - el.clientHeight < 8 }}
          className="max-h-64 overflow-auto whitespace-pre-wrap break-words border-t border-border/50 px-3 py-2 font-mono text-xs text-muted-foreground"
        >{run.output}</div>
      )}
    </div>
  )
}
