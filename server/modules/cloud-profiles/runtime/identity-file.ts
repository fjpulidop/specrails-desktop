/**
 * The secrets of this computer: its token, its private key and the keys of the profiles, in one file only the person can
 * read. Losing it can mean losing the profiles for good, so it is never overwritten by accident.
 */
import fs from 'fs'
import path from 'path'
import { z } from 'zod'
import { readPrivateTextFile, writePrivateTextFile } from '../../../util/secure-token-file'

/** The keys a profile has after the first one. */
export interface LaterKeys {
  version: number
  /** The name of this key for everybody (`keyId`). */
  id: string
  key: string
  names: string
  writers: string
  /** What came with them: who had been removed when they were made, and the keys of before. */
  out: string[]
  old: Array<{ version: number; key: string }>
  /** What seals for a recovery code, hidden with these keys, as it goes in the profile. Kept because it comes out different each time. */
  hidden?: { publicKey: string; sealed: string }
}
export interface HeldProfile {
  /**
   * The key of version 1, for ever, and that it is that one: the ids come from it, and it is all that a Specrails from before keys
   * changed knows of. With it alone it stops at a profile that has others, and writes nothing under a key that is no longer good.
   */
  key: string
  keyVersion: number
  name: string
  /** What was sent to create it, to send exactly the same if the person asks for it again. */
  unanswered?: { sealedName: string; sealedKey: string }
  /** The keys it has now, when they are not the first one. */
  now?: LaterKeys
  /** The highest version ever held here. Nothing is written under a lower one, whatever the server goes back to. */
  highest?: number
  /** Somebody who had the first key was removed, and the keys had to change with it. Of later ones, `out` tells. */
  owed?: boolean
}
/** Keys and sealed values in base64. */
export interface CloudIdentity {
  /** Whose token this is: it is never sent to another one. */
  server: string
  /** Which computer it was made on (`machine-id.ts`). Copied to another one it is not this computer's: two would be one for the server. Absent: it could not be known. */
  machine?: string
  token: string
  account: { id: string; name: string }
  /** `approved` only when both sides are done: the server lets it in, and the person compared the letters here (or used the recovery code). */
  device: { id: string; name: string; state: 'pending' | 'approved' }
  publicKey: string
  privateKey: string
  /** Public keys the person compared. Its own too. Never what the server says. Before keys changed, also what a trusted computer wrote in a profile: those stay. */
  trusted: Record<string, string>
  /** Those the person compared letters with here, so they trust this one too. */
  compared: string[]
  /** The recovery key in force, when a trusted computer wrote it. */
  recovery: { publicKey: string; seal: string } | null
  /** Every recovery key a trusted computer wrote, with its seal. The server may only choose among these. Null: replaced or cancelled, and never good again. */
  recoveryKeys: Record<string, string | null>
  /** A code nobody has said they keep: it is shown only once it is in force, and again until they do. */
  pendingRecovery: { code: string; publicKey: string; seal: string; sealedKey: string; proof: string } | null
  profiles: Record<string, HeldProfile>
  /**
   * The computers and phones of the account, to name them without a network. One that the person removed is never trusted again, whatever arrives later;
   * one that only the server says is out may be in again, and the person compares its letters again.
   * `dismissed`: it is not only the server who says so, but the person, on a trusted computer: the profiles tell the others.
   * `leaving`: the person asked for it and the answer did not arrive; `changes`: with new keys. `entered`: it has opened a profile, so the keys are there too.
   * `keyless`: it was removed while it waited, and never had a key. `keeps`: the profiles that had their first key when it was removed, and
   * did not change it then, or whose keys this computer did not have. `phone`: the letters compared here were those of a phone.
   */
  computers: Record<string, { name: string; removed: boolean; dismissed?: boolean; leaving?: boolean; changes?: boolean; entered?: boolean; keyless?: boolean; keeps?: string[]; phone?: boolean }>
  /** The server has said that keys can be changed. If it stops saying so, it is not believed in anything. */
  changesKeys?: boolean
  /** The public key of a recovery code that somebody who was removed knew how to seal for: the person is asked for another one. */
  renewRecovery?: string
  /** The person asked here to delete the account, and it is not known yet whether it was done. */
  deleting?: boolean
}
export interface IdentityStore {
  /** What was written last. Not to be changed in place. */
  read(): CloudIdentity | null
  write(identity: CloudIdentity | null): void
  /** Who another computer was, when its files were copied to this one. The last one first. They are not this computer: not even its earlier ones. */
  copies(): CloudIdentity[]
}

const text = z.string().min(1), flag = z.boolean().optional()
const Later = z.looseObject({
  version: z.number().int().min(2), id: text, key: text, names: text, writers: text, out: z.array(text), old: z.array(z.looseObject({ version: z.number(), key: text })),
  hidden: z.looseObject({ publicKey: text, sealed: text }).optional(),
})
// Loose: what a newer Specrails keeps here survives an older one.
const Identity: z.ZodType<CloudIdentity> = z.looseObject({
  server: text, token: text, publicKey: text, privateKey: text, machine: text.optional(),
  account: z.looseObject({ id: text, name: z.string() }),
  device: z.looseObject({ id: text, name: z.string(), state: z.enum(['pending', 'approved']) }),
  trusted: z.record(z.string(), text),
  compared: z.array(text),
  recovery: z.looseObject({ publicKey: text, seal: text }).nullable(),
  recoveryKeys: z.record(z.string(), text.nullable()),
  pendingRecovery: z.looseObject({ code: text, publicKey: text, seal: text, sealedKey: text, proof: text }).nullable(),
  profiles: z.record(z.string(), z.looseObject({ key: text, keyVersion: z.number(), name: z.string(), unanswered: z.looseObject({ sealedName: text, sealedKey: text }).optional(), now: Later.optional(), highest: z.number().optional(), owed: flag })),
  computers: z.record(z.string(), z.looseObject({ name: z.string(), removed: z.boolean(), dismissed: flag, leaving: flag, changes: flag, entered: flag, keyless: flag, keeps: z.array(text).optional(), phone: flag })),
  changesKeys: flag, renewRecovery: text.optional(), deleting: flag,
})
/** Every key that is written down of a profile. */
const keysIn = ({ key, now }: HeldProfile): string[] => [key, ...(now ? [now.key, ...now.old.map(old => old.key)] : [])]

/** Why a file is not in its place any more. What is in the first two can be read, and is of this same server. */
type Aside = 'former' | 'another-computer' | 'other-server' | 'damaged' | 'unread'

/** `machine`: which computer this is. Asked once, when there is something to compare it with. */
export function createIdentityFile(file: string, machine: () => string | null = () => null): IdentityStore {
  /** `undefined`: not read yet, or it could not be. */
  let known: CloudIdentity | null | undefined
  let here: string | null | undefined, others: CloudIdentity[] | undefined
  let reported = ''
  const report = (what: string, error?: unknown): void => { if (reported === what) return; reported = what; console.error(`[cloud-profiles] ${file} ${what}`, ...(error ? [(error as NodeJS.ErrnoException).code ?? (error as Error).name] : [])) }
  const thisMachine = (): string | null => here === undefined ? here = machine() : here
  /** A name of its own: what is set aside never takes the place of something else. */
  function aside(why: Aside): string {
    others = undefined
    for (let at = Date.now(); ; at++) if (!fs.existsSync(`${file}.${why}-${at}`)) return `${file}.${why}-${at}`
  }
  const setAside = (why: Aside): void => { fs.renameSync(file, aside(why)) }
  /** The ones that can still be read, the last one first. */
  function asides(...reasons: Aside[]): Array<{ name: string; identity: CloudIdentity }> {
    const start = `${path.basename(file)}.`
    let names: string[]
    try { names = fs.readdirSync(path.dirname(file)) } catch { return [] }
    return names.flatMap(name => { const [, why, at] = /^([a-z-]+)-(\d+)$/.exec(name.startsWith(start) ? name.slice(start.length) : '') ?? []; return reasons.includes(why as Aside) ? [{ name: path.join(path.dirname(file), name), at: Number(at) }] : [] })
      .sort((a, b) => b.at - a.at)
      .flatMap(({ name }) => { try { return [{ name, identity: Identity.parse(JSON.parse(readPrivateTextFile(name) ?? '')) }] } catch { return [] } })
  }

  function read(): CloudIdentity | null {
    if (known !== undefined) return known
    let content: string | null
    // The disk may answer the next time, so nothing is given for lost.
    try { content = readPrivateTextFile(file) } catch (error) { report('cannot be read:', error); return null }
    if (content === null) return known = null
    let found: CloudIdentity | undefined, why: Aside = 'another-computer'
    try { found = Identity.parse(JSON.parse(content)) } catch (error) { why = 'damaged'; report('is damaged and is set aside: this computer has to sign in again:', error) }
    if (found) {
      if (!found.machine || !thisMachine() || found.machine === thisMachine()) {
        known = found
        // From before it was known which computer it is of.
        if (!found.machine && thisMachine()) try { save(found) } catch { /* the next time something is written */ }
        return known
      }
      report('was copied from another computer and is set aside: this one has to sign in')
    }
    // If it cannot be moved now, it is before anything is written over it.
    try { setAside(why); known = null } catch { /* asked again the next time */ }
    return null
  }
  function save(identity: CloudIdentity): void {
    const next = thisMachine() ? { ...identity, machine: thisMachine()! } : identity, content = JSON.stringify(next, null, 2)
    // What could not be read back would be as good as lost.
    Identity.parse(JSON.parse(content))
    const before = read()
    if (known === undefined) setAside('unread')
    // Its keys may be the only ones of the profiles it had.
    else if (before) {
      const why = before.server !== next.server ? 'other-server' : before.device.id !== next.device.id && Object.keys(before.profiles).length ? 'former' : null
      if (why) writePrivateTextFile(aside(why), JSON.stringify(before, null, 2))
    }
    writePrivateTextFile(file, content)
    known = next
  }
  return {
    read,
    copies() { read(); return others ??= asides('another-computer').map(({ identity }) => identity) },
    write(identity) {
      if (identity) return save(identity)
      const before = read()
      if (known === undefined) setAside('unread')
      fs.rmSync(file, { force: true })
      known = null
      // Forgetting the keys is forgetting them wherever they are. One that is nowhere else stays.
      for (const { name, identity: old } of before ? asides('former', 'another-computer') : []) {
        if (old.server !== before!.server || old.account.id !== before!.account.id || !Object.entries(old.profiles).every(([id, profile]) => { const held = before!.profiles[id], here = held ? keysIn(held) : []; return keysIn(profile).every(key => here.includes(key)) })) continue
        others = undefined
        try { fs.rmSync(name, { force: true }) } catch (error) { report('was forgotten, but not who this computer was before:', error) }
      }
    },
  }
}

/** The same without a disk, for tests. */
export function createMemoryIdentity(): IdentityStore {
  let known: CloudIdentity | null = null
  return { read: () => known, write: identity => { known = identity && structuredClone(identity) }, copies: () => [] }
}
