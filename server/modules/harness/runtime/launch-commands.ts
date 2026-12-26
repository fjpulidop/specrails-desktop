/**
 * What building something here would run that was written somewhere else and nobody has accepted on this computer: checks of
 * the project that wait, and proofs of its Specs. The person sees it before launching, and launching accepts what they saw.
 */
import { commandHash } from '../../accepted-commands/domain/command-hash'
import { commandLine } from '../../accepted-commands/domain/command-line'
import { variablesShown, type ChecksFrom } from '../../accepted-commands/runtime/project-commands'
import type { SpecRecord } from '../../specs/domain/spec-record'
import { loadSpec } from '../../specs/runtime/spec-records'
import { proofCommands, type BuildEnv } from './build-service'
import { chainOf, chainRecords, loadChain } from './chain-service'

export interface CommandToAccept {
  /** What the person accepts it by: another one if anything of it changes. */
  hash: string
  kind: 'verification' | 'setup' | 'proof'
  /** Of a proof. */
  spec?: number
  criterionId?: string
  repositoryId: string
  command: string
  args: string[]
  cwd?: string
  /** The names of its variables. With what it says of each (`NAME=value`) when a phone wrote it: that value came with it. */
  env?: string[]
  /** All of it as it is shown: what is written not to be seen is seen. */
  line: string
  /** Who wrote it, when it is known. */
  from?: ChecksFrom
}
type Launched = { spec: number } | { chain: string }
/** The Specs that would be built: starting the first one of a chain that was not launched starts the chain. */
function recordsOf(env: BuildEnv, item: Launched): SpecRecord[] {
  const own = 'spec' in item ? loadSpec(env, item.spec).record : undefined, chain = 'chain' in item ? loadChain(env, item.chain) : own!.state === 'saved' ? chainOf(env, item.spec) : undefined
  return chain ? chainRecords(env, chain).map(({ record }) => record) : [own!]
}
const isOver = ({ state }: SpecRecord): boolean => state === 'closed' || state === 'discarded'

export function commandsToAccept(env: BuildEnv, item: Launched): CommandToAccept[] {
  const from = env.commands.waiting()?.from
  const checks = env.commands.waitingChecks().map(({ list, hash, check }): Omit<CommandToAccept, 'line'> => ({
    hash, kind: list, repositoryId: check.repositoryId, command: check.command, args: check.args, ...(check.cwd ? { cwd: check.cwd } : {}), ...(check.env ? { env: variablesShown(check.env, from) } : {}), ...(from ? { from } : {}),
  }))
  const proofs = recordsOf(env, item).filter(record => !isOver(record)).flatMap(record => proofCommands(record).filter(command => !env.commands.isAccepted(command))
    .map(({ key, repositoryId, command, args, cwd }): Omit<CommandToAccept, 'line'> => ({ hash: commandHash({ command, args, cwd }), kind: 'proof', spec: record.id, criterionId: key, repositoryId, command, args, ...(cwd ? { cwd } : {}) })))
  return [...checks, ...proofs].map(command => ({ ...command, line: commandLine(command) }))
}
/** Accepts those of them that the person was shown. What came after that goes on waiting. True: the checks in use are others now. */
export function acceptCommands(env: BuildEnv, item: Launched, shown: readonly string[]): boolean {
  return env.commands.accept(commandsToAccept(env, item).map(command => command.hash).filter(hash => shown.includes(hash)))
}
