import { useEffect, useMemo, useRef } from 'react'
import { useStandingsOf } from '../../hooks/useStandingsOf'
import type { SpecChain } from '../../lib/spec-record'
import { specStandingStore } from '../../lib/spec-standing-store'
import type { Off } from '../intent-card/CardGesture'
import { bareRepositories, useCannotBuild } from '../spec-panel/use-cannot-build'

/** Why nothing of a chain can be built here yet: of its Specs that have not started, read while `isWanted`. `isKnown`: all of them were. */
export function useChainCannotBuild(projectId: string, chain: SpecChain, isWanted: boolean): { off?: Off; isKnown: boolean } {
  const which = isWanted ? chain.members.filter(({ state }) => state === 'saved' || state === 'intent').map(({ id }) => id).join() : ''
  const ids = useMemo(() => which ? which.split(',').map(Number) : [], [which])
  const standings = useStandingsOf(projectId, ids)
  const read = useRef(() => Promise.resolve())
  read.current = async () => { await Promise.all(ids.map((id) => specStandingStore.refresh(projectId, id))) }
  useEffect(() => { void read.current() }, [projectId, ids])
  const off = useCannotBuild(projectId, bareRepositories(standings), () => read.current())
  return { ...(isWanted && off ? { off } : {}), isKnown: ids.length > 0 && ids.every((id) => standings.has(id)) }
}
