/**
 * What the person's other computers have of this world. A Spec is built by one computer at a time and a chain is moved by one, so
 * whoever is about to do something with them asks here first. What a scene does not say is on this computer, as in most of them.
 */
let here = ''
const names = new Map<string, string>()
/** The id of the computer, by what it has. */
const held = new Map<string, string>()
const left = new Set<string>()

/** As they are called in an order and among the documents of a project. */
export const specItem = (id: number): string => `spec/${id}`
export const chainItem = (id: string): string => `chain/${id}`

/** `here`: the id of this one. */
export interface ComputersSeed { here: string; names: Record<string, string>; has: Record<string, string> }

export const computers = {
  reset(seed?: ComputersSeed): void {
    here = seed?.here ?? ''
    names.clear(); held.clear(); left.clear()
    for (const [id, name] of Object.entries(seed?.names ?? {})) names.set(id, name)
    for (const [item, id] of Object.entries(seed?.has ?? {})) held.set(item, id)
  },
  /** `null`: this one. One that is not in the account any more is still called what it was. */
  name: (id: string | null): string => names.get(id ?? here) ?? '',
  rename(id: string, name: string): void { names.set(id, name) },
  /** The other computer that has it. */
  of: (item: string): string | undefined => held.get(item),
  /** `null`: this one. */
  give(item: string, computer: string | null): void { if (computer) held.set(item, computer); else held.delete(item) },
  held: (): Array<[item: string, computer: string]> => [...held],
  /** It is taken out of the account: what it had stays as it left it. */
  leave(id: string): void { left.add(id) },
  hasLeft: (id: string): boolean => left.has(id),
}
