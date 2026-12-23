/** What a paired Desktop would say when something changes, so that the screens that are open read it again. */
import { parseDocumentName, type DocumentKind } from '../../../server/modules/cloud-profiles/domain/contract'

export type Frame = { type: string } & Record<string, unknown>
const SAYS: Partial<Record<DocumentKind, string[]>> = { meta: ['hub.projects'], settings: ['hub.projects'], rules: ['spec_record_updated'], spec: ['ticket_updated', 'spec_record_updated'], chain: ['spec_chain_updated'] }

/** `changed`: names of documents. `everywhere`: projects where who builds what is told in another way. */
export function framesOf(changed: Iterable<string>, everywhere: Iterable<string> = []): Frame[] {
  const frames = new Map<string, Frame>(), say = (frame: Frame): void => { frames.set(JSON.stringify(frame), frame) }
  for (const name of changed) {
    const { kind, key, cloudProjectId: projectId } = parseDocumentName(name) ?? {}
    if (!kind) continue
    if (kind === 'mission') say({ type: 'mission.updated', projectId, conversationId: key, event: 'agent_done' })
    for (const type of SAYS[kind] ?? []) say(type === 'hub.projects' ? { type } : { type, projectId })
  }
  for (const projectId of everywhere) for (const type of ['ticket_updated', 'spec_record_updated', 'spec_chain_updated']) say({ type, projectId })
  return [...frames.values()]
}
