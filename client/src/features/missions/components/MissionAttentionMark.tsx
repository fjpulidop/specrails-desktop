import { useTranslation } from 'react-i18next'
import { RunStateDot } from '../../../components/ui/run-state/run-state-dot'
import { RunStateGlyph } from '../../../components/ui/run-state/run-state-glyph'

/** A mission list row's attention mark with its words: a waiting decision
 *  (the review dot: "Waiting for your decision") or a failure (the failed
 *  glyph), told apart by shape, never by color alone. */
export function MissionAttentionMark({ kind = 'decision' }: { kind?: 'decision' | 'failed' }) {
  const { t } = useTranslation('agent')
  const words = kind === 'failed' ? t('runStrip.attention.failed') : t('runStrip.decision.generic')
  return (
    <span className="inline-flex shrink-0 items-center leading-none" title={words} data-testid="mission-attention-mark" data-kind={kind}>
      {kind === 'failed'
        ? <RunStateGlyph state="failed" size="xs" />
        : <RunStateDot state="review" size="xs" />}
      <span className="sr-only">{words}</span>
    </span>
  )
}
