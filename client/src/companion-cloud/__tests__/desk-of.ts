/** A desk over some documents, as if a profile had just been read, and the answers over it. */
import { documentName, parseDocumentName, type Json, type MissionDocument } from '../../../../server/modules/cloud-profiles/domain/contract'
import { lastActivity } from '../../../../server/modules/cloud-profiles/runtime/mission-space'
import { createAnswers, type Reply } from '../answers'
import type { Held, ProfileCopy } from '../copy'
import { bindDesk, createDesk } from '../desk/desk'
import type { KnownComputer } from '../session'
import { at, LAPTOP, NOW, STUDIO } from './documents'

export const PROFILE = { id: '99999999-9999-4999-8999-999999999999', name: 'Work' }
export const COMPUTERS: KnownComputer[] = [
  { id: STUDIO, name: 'Studio', platform: 'darwin', lastSeenAt: at(-1), compared: true },
  { id: LAPTOP, name: 'Laptop', platform: 'win32', lastSeenAt: at(-300), compared: true },
]
/** Who builds what, by its name in the project. */
export const turnsIn = (project: string, turns: Record<string, string>): Record<string, string> => Object.fromEntries(Object.entries(turns).map(([local, computer]) => [documentName(project, local as never), computer]))
/** `wrote`: by document, which computer wrote it last, and when. */
type Wrote = Record<string, { by: string; at: number }>
export function copyOf(documents: Record<string, Json>, turns: Record<string, string> = {}, wrote: Wrote = {}): ProfileCopy {
  const held = Object.entries(documents).map(([name, content]): Held => {
    const isMission = parseDocumentName(name)?.kind === 'mission'
    return { id: name, name, content: isMission ? { ...content as object, messages: [] } : content, writes: wrote[name] ? { [LAPTOP]: 1, [wrote[name].by]: wrote[name].at } : {}, rev: 1, changedAt: wrote[name]?.at ?? 1, ...(isMission ? { lastAt: lastActivity(content as unknown as MissionDocument) } : {}) }
  })
  return { documents: () => held, turnOf: (id: string) => turns[id] ?? null, mission: async ({ name }: Held) => documents[name] ?? null } as unknown as ProfileCopy
}
export function deskOf(documents: Record<string, Json>, { turns = {}, computers = COMPUTERS, wrote }: { turns?: Record<string, string>; computers?: KnownComputer[]; wrote?: Wrote } = {}) {
  const desk = createDesk({ now: () => NOW })
  bindDesk(desk)
  desk.put([{ profile: PROFILE, copy: copyOf(documents, turns, wrote) }], new Set(), 'Ana', computers)
  const answers = createAnswers({ desk, language: () => 'en' })
  return { desk, answers, ask: (tool: string, args: Record<string, unknown>): Promise<Reply> => answers.call(`specrails_${tool}`, args) }
}
