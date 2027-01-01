import { useDesktop } from '../../../hooks/useDesktop'
import { useSpecChains } from '../../specs/hooks/useSpecChains'
import type { Chosen } from '../lib/schedule-api'
import { ScheduleDialog } from './ScheduleDialog'

/** The dialog with what is marked on the Board already chosen: a Spec of a chain brings its chain. What cannot be launched yet is not in the list, and the dialog says how many. */
export function ScheduleSelected({ specs, onClose }: { specs: number[] | null; onClose: () => void }) {
  const { activeProjectId } = useDesktop(), chains = useSpecChains(activeProjectId)
  if (!specs || !activeProjectId) return null
  const chosen = new Map<string, Chosen>()
  for (const spec of specs) {
    const chain = chains.find(({ members, state }) => state !== 'done' && members.some(({ id }) => id === spec))
    chosen.set(chain ? `c${chain.id}` : `s${spec}`, { projectId: activeProjectId, what: chain ? { chain: chain.id } : { spec } })
  }
  return <ScheduleDialog purpose={{ kind: 'new', chosen: [...chosen.values()], marked: specs.length }} onClose={onClose} />
}
