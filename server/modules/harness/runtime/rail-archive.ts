/**
 * What is over on the rails of a project: the chains and the Specs built with nobody present that were completed or
 * cancelled, the newest first. Everything else is active, and `chainViews` and `railRows` say it. Reading only: what
 * ends passes here by itself, and comes back by itself when one of its Specs is taken up again.
 */
import { archivedChain, archivedSpec, isRailOver, newestFirst, type ArchivedRail } from '../../specs/domain/rail-archive'
import { listSpecChains, listSpecRecords } from '../../specs/runtime/spec-record-store'
import { onBoard } from '../../specs/runtime/spec-records'
import type { BuildEnv } from './build-service'
import { chainRecords } from './chain-service'

export function archivedRails(env: BuildEnv): ArchivedRail[] {
  const here = onBoard(env), inChain = new Set<number>()
  const chains = listSpecChains(env.projectHome).flatMap(chain => {
    const { id, specs, cancelled } = chain, records = chainRecords(env, { id, specs: cancelled?.specs ?? specs }, here).map(({ record }) => record)
    // The Specs of a cancelled chain are on their own since: one that was built again after that is a rail of its own.
    for (const record of records) if (!cancelled || record.updatedAt <= cancelled.at) inChain.add(record.id)
    return archivedChain(chain, records) ?? []
  })
  const alone = listSpecRecords(env.projectHome).filter(record => isRailOver(record) && !inChain.has(record.id) && here(record))
  return [...chains, ...alone.map(archivedSpec)].sort(newestFirst)
}
