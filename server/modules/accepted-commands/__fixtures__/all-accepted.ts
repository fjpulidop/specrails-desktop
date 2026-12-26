/** For the tests of what runs commands: which ones may run on this computer. */
import { commandHash } from '../domain/command-hash'
import type { ProjectCommands } from '../runtime/project-commands'

type Commands = Pick<ProjectCommands, 'isAccepted' | 'accept' | 'waiting' | 'waitingChecks'>
/** All of them, when the test is not about that. */
export const allAccepted: Commands = { isAccepted: () => true, accept: () => false, waiting: () => undefined, waitingChecks: () => [] }
/** Those with these hashes, and the ones that are accepted later. */
export const onlyAccepted = (...hashes: string[]): Commands & { hashes: Set<string> } => {
  const known = new Set(hashes)
  return { ...allAccepted, hashes: known, isAccepted: command => known.has(commandHash(command)), accept: more => { for (const hash of more) known.add(hash); return false } }
}
