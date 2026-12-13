import { useTranslation } from 'react-i18next'
import { Loader2, RotateCcw, Sparkles } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import { renewAgentSessionWithSummary, SessionRenewError } from '../lib/agent-api'

export type RenewState = { step: 'idle' } | { step: 'confirm' } | { step: 'running' } | { step: 'error'; message: string }

/** Server refusals explained in the person's language; other errors (the provider's own) are shown as sent. */
const RENEW_ERROR_CODES = new Set(['MISSION_BUSY', 'MISSION_IN_INTENT', 'MISSION_ARCHIVED', 'NOTHING_TO_SUMMARIZE', 'RENEWAL_CANCELLED', 'SHUTTING_DOWN'])

/**
 * "Start fresh with a summary": a confirm step, then the server writes the
 * summary and the next message opens a new provider session that knows only
 * that summary. The marker card arrives in the transcript over WebSocket and the
 * main agent's memory reads unknown until the new session reports its context.
 */
export function SessionRenewAction({ conversationId, highlighted, busy, modeBlocked, state, onState: setState }: {
  conversationId: string; highlighted: boolean; busy: boolean; modeBlocked: boolean
  state: RenewState; onState: (state: RenewState) => void
}) {
  const { t } = useTranslation('agent')
  const run = async () => {
    setState({ step: 'running' })
    try {
      await renewAgentSessionWithSummary(conversationId)
      setState({ step: 'idle' })
    } catch (error) {
      const code = error instanceof SessionRenewError ? error.code : null
      const message = code && RENEW_ERROR_CODES.has(code)
        ? t(`sessionRenew.errors.${code}`)
        : error instanceof Error && error.message ? error.message : t('sessionRenew.errors.generic')
      setState({ step: 'error', message })
    }
  }
  const blocked = modeBlocked ? t('sessionRenew.blockedMode') : busy ? t('sessionRenew.blockedBusy') : null
  return (
    <div className="space-y-2 border-t border-border pt-2" data-testid="agent-session-renew">
      {state.step === 'confirm' ? (
        <div className="space-y-2" data-testid="agent-session-renew-confirm">
          <p className="text-caption text-foreground">{t('sessionRenew.confirmBody')}</p>
          <div className="flex justify-end gap-2">
            <Button type="button" size="sm" variant="ghost" onClick={() => setState({ step: 'idle' })}>{t('sessionRenew.cancel')}</Button>
            <Button type="button" size="sm" disabled={!!blocked} onClick={() => void run()} data-testid="agent-session-renew-confirm-button">{t('sessionRenew.confirm')}</Button>
          </div>
        </div>
      ) : state.step === 'running' ? (
        <p className="flex items-center gap-2 text-caption text-muted-foreground" role="status" data-testid="agent-session-renew-running">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin motion-reduce:animate-none" aria-hidden />
          {t('sessionRenew.running')}
        </p>
      ) : (
        <>
          {state.step === 'error' && (
            <p className="text-caption text-destructive" role="alert" data-testid="agent-session-renew-error">{state.message}</p>
          )}
          <Button
            type="button"
            size="sm"
            variant={highlighted ? 'default' : 'outline'}
            className="w-full gap-1.5"
            disabled={!!blocked}
            onClick={() => setState({ step: 'confirm' })}
            data-testid="agent-session-renew-button"
            data-highlighted={highlighted ? 'true' : 'false'}
          >
            {state.step === 'error' ? <RotateCcw className="h-3.5 w-3.5" aria-hidden /> : <Sparkles className="h-3.5 w-3.5" aria-hidden />}
            {state.step === 'error' ? t('sessionRenew.retry') : t('sessionRenew.action')}
          </Button>
          {blocked
            ? <p className="text-caption text-muted-foreground" data-testid="agent-session-renew-blocked">{blocked}</p>
            : <p className="text-caption text-muted-foreground">{t('sessionRenew.hint')}</p>}
        </>
      )}
    </div>
  )
}
