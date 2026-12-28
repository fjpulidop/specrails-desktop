/**
 * A delivery whose branch reached its remote and whose pull request was not opened: its command line tool is
 * missing or signed out, or GitHub refused. The work is safe and nothing can be merged, so why is kept beside
 * the Spec (it is of this computer, and is not part of the record), and the person has it opened again: only
 * that step, with nothing built, verified or reviewed again.
 *
 * The Specs of a chain share one pull request. One that was delivered before it could be opened takes the
 * address of the one a later Spec of its chain opened from the same branch, which carries its work too.
 */
import fs from 'fs'
import path from 'path'
import { chainOfSpec } from '../../specs/domain/spec-chain'
import { SPECRAILS } from '../../specs/domain/spec-history'
import { pullRequestOpened, type SpecRecord } from '../../specs/domain/spec-record'
import { listSpecChains, listSpecRecords, specRecordDir } from '../../specs/runtime/spec-record-store'
import { buildsHere, changeSpec, type SpecChange } from '../../specs/runtime/spec-records'
import type { NotOpenedWhy } from '../../delivery/runtime/pr-publisher'
import type { BuildEnv } from './build-service'

export interface PublishedPart { repositoryId: string; branch: string }
export interface NotOpened { why: NotOpenedWhy; detail?: string }
export type UnopenedPart = PublishedPart & Partial<NotOpened>

const FILE = 'not-opened.json'
const nameOf = ({ repositoryId, branch }: PublishedPart): string => `${repositoryId}:${branch}`
const isSame = (one: PublishedPart, other: PublishedPart): boolean => one.repositoryId === other.repositoryId && one.branch === other.branch

function readReasons(env: Pick<BuildEnv, 'projectHome'>, id: number): Record<string, NotOpened> {
  try { return JSON.parse(fs.readFileSync(path.join(specRecordDir(env.projectHome, id), FILE), 'utf8')) as Record<string, NotOpened> } catch { return {} }
}
/** Why the pull request of this part could not be opened, for whoever looks at the Spec. */
export function keepNotOpened(env: Pick<BuildEnv, 'projectHome'>, id: number, part: PublishedPart, reason: NotOpened): void {
  try { fs.writeFileSync(path.join(specRecordDir(env.projectHome, id), FILE), JSON.stringify({ ...readReasons(env, id), [nameOf(part)]: reason }), { mode: 0o600 }) } catch { /* it is still shown as not opened, without the reason */ }
}

const missing = ({ delivery }: Pick<SpecRecord, 'delivery'>): PublishedPart[] => (delivery?.pullRequests ?? []).filter(({ prUrl, local }) => !prUrl && !local).map(({ repositoryId, branch }) => ({ repositoryId, branch }))

/** The pull request that a Spec of its chain, delivered after it, opened from the same branch. */
function sharedUrl(env: Pick<BuildEnv, 'projectHome'>, record: SpecRecord, part: PublishedPart): string | undefined {
  const chain = chainOfSpec(listSpecChains(env.projectHome), record.id), at = record.delivery?.deliveredAt ?? ''
  if (!chain) return undefined
  return listSpecRecords(env.projectHome)
    .filter(other => other.id !== record.id && chain.specs.includes(other.id) && (other.state === 'delivered' || other.state === 'closed') && (other.delivery?.deliveredAt ?? '') >= at)
    .flatMap(other => other.delivery?.pullRequests ?? []).find(item => !!item.prUrl && isSame(item, part))?.prUrl
}

/** What of a delivery is on its remote with no pull request, and why when it is known. */
export function unopenedParts(env: Pick<BuildEnv, 'projectHome'>, record: SpecRecord): UnopenedPart[] {
  const parts = missing(record).filter(part => !sharedUrl(env, record, part))
  if (!parts.length) return []
  const reasons = readReasons(env, record.id)
  return parts.map(part => ({ ...part, ...reasons[nameOf(part)] }))
}
/** The pull requests opened by others that carry the work of this one. */
export const sharedPullRequests = (env: Pick<BuildEnv, 'projectHome'>, record: SpecRecord): string[] => missing(record).flatMap(part => sharedUrl(env, record, part) ?? [])

/** Writes the address of a pull request in each of these Specs that was waiting for it. */
export function noteOpened(env: BuildEnv, ids: readonly number[], part: PublishedPart, prUrl: string): SpecChange[] {
  return ids.map(id => changeSpec(SPECRAILS, env, id, (record, at) => pullRequestOpened(record, { ...part, prUrl }, at)))
}
/** Every delivered Spec of this computer whose work is in the pull request of its chain says so. */
export function shareOpened(env: BuildEnv): SpecChange[] {
  return listSpecRecords(env.projectHome).filter(record => record.state === 'delivered' && buildsHere(env, { spec: record.id }))
    .flatMap(record => missing(record).flatMap(part => { const url = sharedUrl(env, record, part); return url ? noteOpened(env, [record.id], part, url) : [] }))
}
