/**
 * Who may work on a Spec when a project is shared by several computers of the person. In a
 * project that is only on this computer everything is allowed (`LOCAL_OWNERSHIP`). In a shared
 * one, a Spec is built by one computer at a time: the one that holds its turn. A chain has its own, of who moves it.
 *
 * The port is of whoever builds; `server/modules/cloud-profiles` answers it.
 */
import type { SpecProgress, TotalProgress } from './spec-progress'
import { SpecRecordError } from './spec-record'

/** What has a turn. Launching a chain takes its own and the one of every Spec it still has to build; asking about a Spec or about a chain is only about itself. */
export type Buildable = { spec: number } | { chain: string }
export const isSameItem = (a: Buildable, b: Buildable): boolean => 'spec' in a ? 'spec' in b && a.spec === b.spec : 'chain' in b && a.chain === b.chain

/** What the other computers say of a Spec. */
export interface ToldOfSpec {
  /** Another computer has it: how it goes there. Null: it says nothing of it. Absent: nobody else has it. */
  there?: SpecProgress | null
  /** That one has not been seen for a while: what it was doing then is not what it does now. */
  gone?: true
  /** What the computers that worked on it and do not have it now did. Absent: none did. */
  others?: TotalProgress
}

export interface SpecOwnership {
  /** This computer may act on it by itself: supervise it, watch its checks, close it when it is merged. Answered without the network. */
  builds(item: Buildable): boolean
  /** The name of the other computer that has it: here it can only be read. Null when it can be changed. Answered without the network. */
  elsewhere(item: Buildable): string | null
  /** Whoever has it is not building it any more: it is delivered. What is left of it, merging it too, is still theirs. Answered without the network. */
  isDelivered?(item: Buildable): boolean
  /**
   * The other computer that has it is not in the account any more: nobody goes on with it or decides anything of it there, so
   * what it asks is asked here. One that is only asleep has not gone. Answered without the network.
   */
  abandoned?(item: Buildable): boolean
  /**
   * Before a build starts or a chain is launched: publishes what is pending, takes the turn and brings the latest.
   * Refuses with `OwnershipError`. `abandon`: the start failed after all, so nobody has to wait for this computer.
   */
  claim(item: Buildable): Promise<{ abandon(): void }>
  /** Before anything leaves this computer (a push, a pull request, a merge): the turn is still its own, asked of the server. */
  confirm(item: Buildable): Promise<void>
  /** What just happened should reach the other computers now, not at the next round. Never fails, never waits. */
  publish(): void
  /** What the other computers say of how a Spec goes. Answered without the network. */
  told?(spec: number): ToldOfSpec
  /** Another of their computers wrote it last, a moment ago, and is there: what it says to be doing with it goes on. Answered without the network. */
  isAtIt?(spec: number): boolean
}

/**
 * The ones that begin with `cloud-` say nothing against the Spec, only that it cannot be asked now: a chain waits, and tries again by itself (`chain-build.ts`).
 * `cloud-slow-down`: the server asks to be left alone for a while. Bringing the profile up to date is refused too until then.
 */
export type OwnershipErrorCode = 'cloud-offline' | 'cloud-not-ready' | 'cloud-slow-down' | 'built-elsewhere' | 'delivered-elsewhere' | 'renumbered' | 'earlier-work-elsewhere'
/** A refusal like any other of a Spec. `details`: the computer, the new number, or the earlier Spec and its pull request. */
export class OwnershipError extends SpecRecordError {
  constructor(override readonly code: OwnershipErrorCode, message: string, details: Array<string | undefined> = []) { super(code, message, details.filter((detail): detail is string => !!detail)); this.name = 'OwnershipError' }
}
export const LOCAL_OWNERSHIP: SpecOwnership = { builds: () => true, elsewhere: () => null, claim: async () => ({ abandon: () => {} }), confirm: async () => {}, publish: () => {} }
/** Refuses a change of what another computer is building, or has delivered. */
export function refuseElsewhere(ownership: Pick<SpecOwnership, 'elsewhere' | 'isDelivered'> | undefined, item: Buildable): void {
  const computer = ownership?.elsewhere(item), what = 'spec' in item ? `Spec #${item.spec}` : `Chain ${item.chain}`
  if (!computer) return
  throw ownership?.isDelivered?.(item) ? new OwnershipError('delivered-elsewhere', `${what} was delivered from ${computer}: it is merged or changed there, or here once this computer goes on with it.`, [computer])
    : new OwnershipError('built-elsewhere', `${what} is being built on ${computer}: here it can only be read.`, [computer])
}
