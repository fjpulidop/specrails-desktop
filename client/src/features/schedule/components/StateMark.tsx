import { RunStatePill } from '../../../components/ui/run-state/run-state-pill'
import { cn } from '../../../lib/utils'
import type { Said } from '../lib/said'

/** The state of a row: the app's own pill, without its hairline while there is nothing to look at. */
export function StateMark({ said: { state, label, lined, icon, quiet }, className }: { said: Said; className?: string }) {
  return <RunStatePill state={state} label={label} objectIcon={icon} quiet={quiet} className={cn('max-w-full', !lined && 'border-transparent', className)} />
}
