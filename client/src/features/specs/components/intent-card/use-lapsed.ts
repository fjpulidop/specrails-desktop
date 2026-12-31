import { useMemo } from 'react'
import type { Agreement, ChangedMeanwhile } from '../../lib/agreement-store'
import { lapsedAsStopped, lapsedOn } from '../../lib/lapsed-yes'
import type { KeptYes, LapsedYes } from '../../lib/spec-record'

interface Lapsed {
  /** The yes that waited in Specrails and did not go ahead, while they have pressed nothing else here. */
  lapsed: LapsedYes | null
  /** What stopped their last yes, wherever they gave it, when the card has it to show. */
  stopped: ChangedMeanwhile | { state: 'marks'; at: number } | null
}
export function useLapsed(agreement: Agreement | null, standing: { kept?: KeptYes | null; lapsed?: LapsedYes | null }): Lapsed {
  const lapsed = lapsedOn(agreement, standing), { why, at } = lapsed ?? {}
  const told = useMemo(() => why && at ? lapsedAsStopped(why, at) : null, [why, at])
  return { lapsed, stopped: agreement?.state === 'changed' || agreement?.state === 'marks' ? agreement : told }
}
