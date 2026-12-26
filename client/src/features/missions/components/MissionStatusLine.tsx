import { motion } from 'motion/react'
import { useTranslation } from 'react-i18next'
import { RunStateDot } from '../../../components/ui/run-state/run-state-dot'
import { useReducedMotion } from '../../../hooks/useReducedMotion'
import { formatElapsed } from '../../../lib/format-duration'
import { useSecondsSince } from '../hooks/useSecondsSince'
import type { MissionStatus } from '../lib/mission-status'

export const STATUS_WORDS: Record<MissionStatus, string> = {
  sending: 'turnStatus.sending',
  thinking: 'thinking',
  writing: 'turnStatus.writing',
  working: 'turnStatus.working',
  stillThinking: 'turnStatus.stillThinking',
  stillWorking: 'turnStatus.stillWorking',
  retrying: 'turnStatus.retrying',
  stopping: 'turnStatus.stopping',
}

/** What the agent is doing now and for how long its turn has been going: the last line of the conversation while it runs. */
export function MissionStatusLine({ status, since }: { status: MissionStatus; since: string | null }) {
  const { t } = useTranslation('agent')
  const isReduced = useReducedMotion()
  const seconds = useSecondsSince(since)
  return (
    <div data-testid="agent-activity-chip" data-status={status} className="flex h-6 items-center gap-2 text-label text-muted-foreground">
      <RunStateDot state={status === 'retrying' ? 'blocked' : 'working'} />
      <motion.span key={status} initial={isReduced ? false : { opacity: 0 }} animate={{ opacity: 1 }} transition={{ duration: 0.12, ease: 'easeOut' }}>
        {t(STATUS_WORDS[status])}
      </motion.span>
      {seconds > 0 && <span className="tabular-nums">{formatElapsed(seconds * 1_000)}</span>}
    </div>
  )
}
