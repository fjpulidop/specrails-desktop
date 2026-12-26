/**
 * Who has each Spec and each chain, as a test says it: `away` names the computer that has it, `delivered` is what nobody
 * builds any more, `free` is what nobody has yet, and everything else is built here. What was asked is in `asked`, in order.
 */
import { refuseElsewhere, type Buildable, type SpecOwnership } from '../../specs/domain/spec-ownership'

const named = (item: Buildable): string => 'spec' in item ? `#${item.spec}` : item.chain

export class FakeOwnership implements SpecOwnership {
  asked: string[] = []
  away = new Map<string, string>()
  free = new Set<string>()
  delivered = new Set<string>()
  /** What taking a turn brings, or why it is refused (it throws). */
  onClaim: (item: Buildable) => void = () => {}
  onConfirm: (item: Buildable) => void = () => {}
  builds(item: Buildable): boolean { return !this.away.has(named(item)) && !this.free.has(named(item)) }
  elsewhere(item: Buildable): string | null { return this.away.get(named(item)) ?? null }
  isDelivered(item: Buildable): boolean { return this.delivered.has(named(item)) }
  async claim(item: Buildable): Promise<{ abandon(): void }> {
    this.asked.push(`claim ${named(item)}`)
    this.onClaim(item)
    refuseElsewhere(this, item)
    this.free.delete(named(item))
    return { abandon: () => { this.asked.push(`abandon ${named(item)}`) } }
  }
  async confirm(item: Buildable): Promise<void> { this.asked.push(`confirm ${named(item)}`); this.onConfirm(item); refuseElsewhere(this, item) }
  publish(): void { this.asked.push('publish') }
}
