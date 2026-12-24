/**
 * What the app's own API answers to the tools, out of the documents. Only what a phone can know is here, and only to be read:
 * each route calls the same functions as Desktop's (`server/project-router-*.ts`, `modules/…/http.ts`), over the files of
 * `files.ts`. Anything else is unknown, and says so with an error: whoever asked must not take it for something empty.
 */
import type { SpecRecord } from '../../../../server/modules/specs/domain/spec-record'
import { DEFAULT_SPEC_RULES, SpecRecordError } from '../../../../server/modules/specs/domain/spec-record'
import { readProjectSpecRuleOverrides, readProjectSpecRules, listSpecRecords } from '../../../../server/modules/specs/runtime/spec-record-store'
import { loadSpec, specOfConversation, specRules, summarizeSpec } from '../../../../server/modules/specs/runtime/spec-records'
import { searchSpecs } from '../../../../server/modules/specs/runtime/spec-search'
import { ticketList } from '../../../../server/modules/specs/runtime/ticket-list'
import { readStore } from '../../../../server/modules/specs/runtime/ticket-store'
import { readTrash, TRASH_RETENTION_DAYS, TRASH_RETENTION_MS, trashPathFor } from '../../../../server/modules/specs/runtime/ticket-trash'
import { shownAutoCheck } from '../../../../server/modules/harness/runtime/auto-check-service'
import { specState, type BuildEnv } from '../../../../server/modules/harness/runtime/build-service'
import { chainOfConversation, chainStartRefusal, chainView, chainViews, loadChain, type ChainView } from '../../../../server/modules/harness/runtime/chain-service'
import { intentUnread } from '../../../../server/modules/harness/runtime/intent-service'
import { railLog, readRailState } from '../../../../server/modules/harness/runtime/rail-supervisor'
import { onRail, railRows, railStanding, railStandingThere, specUsage } from '../../../../server/modules/harness/runtime/rail-view'
import { collectInbox } from '../../../../server/modules/inbox/application'
import { specInboxItems } from '../../../../server/modules/inbox/adapters/spec-source'
import { inboxItemId, type InboxItem } from '../../../../server/modules/inbox/domain'
import { readProgress } from '../../../../server/modules/specs/domain/spec-progress'
import type { Computers } from './computers'
import type { Missions } from './missions'
import type { DeskProject, Projects } from './projects'
import type { Spend } from './spend'

export interface Answer { status: number; body: unknown }
/** Nobody here knows it: the route is not one of these, or of this only a computer has the answer. */
export class NotKnownHere extends Error { constructor(readonly what: string) { super(`${what} is only known on a computer`); this.name = 'NotKnownHere' } }
type Query = Record<string, string | undefined>
type Handler = (params: string[], query: Query) => unknown

const refused = (status: number, error: string, more: object = {}): Answer => ({ status, body: { error, ...more } })
class Refused extends Error { constructor(readonly answer: Answer) { super(String(answer.status)) } }

export interface RoutesDeps { projects: Projects; computers: Computers; missions: Missions; spend: Spend; account: () => string; now?: () => number }
export function createRoutes({ projects, computers, missions, spend, account, now = Date.now }: RoutesDeps) {
  const projectOf = (id: string): DeskProject => { const project = projects.get(id); if (!project) throw new Refused(refused(404, 'Unknown project')); return project }
  const numberOf = (id: string): number => { if (!/^\d{1,9}$/.test(id)) throw new Refused(refused(400, 'Invalid ticket id')); return Number(id) }
  const envOf = (project: DeskProject, ownership = computers.ownershipOf(project)): BuildEnv => ({
    projectHome: project.home, ticketStorePath: project.store, ownership,
    repositories: () => project.repositories.map(({ id, name, isPrimary }) => ({ id, name, isPrimary })),
    projectChecks: () => ({ checks: [], setup: [] }),
    // Nothing runs here, so there is nothing to accept: that a proof waits for it is of the computer that would run it.
    commands: { isAccepted: () => true, accept: () => undefined, waiting: () => [], waitingChecks: () => [] } as unknown as BuildEnv['commands'],
    verification: {} as BuildEnv['verification'],
    chainEngine: mission => { const row = mission ? missions.get(mission) : undefined; return row && { provider: row.provider, ...(row.model ? { model: row.model } : {}), ...(row.reasoning_effort ? { effort: row.reasoning_effort } : {}) } },
  })
  const repositoriesToShow = ({ repositories }: DeskProject): object => repositories.length > 1 ? { repositories: repositories.map(({ id, name }) => ({ id, name })) } : {}

  /**
   * A Spec and what stands between it and its delivery. What was verified, and on what content, stays on the computer that
   * builds it: `notKnown` names what is missing, and the gap that is left in its place says why.
   */
  async function stateOf(project: DeskProject, id: number): Promise<unknown> {
    const env = envOf(project), read = await specState(env, id), record = shownAutoCheck(env, read.record), told = env.ownership!.told!(id), usage = specUsage(record, null, told), rail = readRailState(env, id)
    const isBuilt = record.state !== 'intent' && record.state !== 'saved', gaps = !isBuilt ? read.gaps : [
      ...read.gaps.filter(({ kind }) => kind !== 'verification' && (kind !== 'review' || !record.reviews.length)),
      { kind: 'verification' as const, notKnown: true, text: 'Only the computer that builds it knows whether its content is verified and reviewed.' },
    ]
    return {
      record, summary: summarizeSpec(record), rules: read.rules, gaps, supervisor: railLog(env, id), ...(usage ? { usage } : {}),
      ...(onRail(record) ? { standing: told.there !== undefined ? railStandingThere(record, rail, told) : railStanding(record, rail, usage, false) } : {}),
      delivering: !!told.there?.delivering, ...(record.state === 'intent' ? { unread: intentUnread(record) } : {}), ...(isBuilt ? { notKnown: ['lastVerification', 'candidateHash', 'undelivered'] } : {}), ...repositoriesToShow(project),
    }
  }
  function trashOf({ store }: DeskProject): unknown {
    const items = Object.values(readTrash(trashPathFor(store)).items).map(({ ticket, deleted_at: deletedAt }) => ({ ticket, deletedAt, purgeAt: new Date(Date.parse(deletedAt) + TRASH_RETENTION_MS).toISOString() }))
    return { items: items.filter(({ purgeAt }) => Date.parse(purgeAt) > now()).sort((a, b) => b.deletedAt.localeCompare(a.deletedAt)), retentionDays: TRASH_RETENTION_DAYS }
  }
  async function missionOf(id: string): Promise<unknown> {
    const conversation = missions.get(id), messages = conversation && await missions.messages(id)
    if (!messages) throw new Refused(refused(404, 'Conversation not found'))
    // Its session is on the computer that has it: what that one says of it is in `conversation.elsewhere`.
    return { conversation, messages, pendingMessages: [], live: { isStreaming: false }, session: null, supervisor: null, limitContinueAt: null, planReminder: null }
  }
  function specOfMission(project: DeskProject, mission: string): unknown {
    const record = specOfConversation(envOf(project), mission)
    if (!record) throw new Refused(refused(404, 'spec_not_found'))
    return { id: record.id, state: record.state, summary: summarizeSpec(record) }
  }
  const planOf = (project: DeskProject, mission: string): unknown => { const env = envOf(project), chain = chainOfConversation(env, mission); return { chain: chain ? chainView(env, chain) : null } }
  function recordOf(project: DeskProject, id: number): unknown {
    const env = envOf(project), read = loadSpec(env, id), record: SpecRecord = shownAutoCheck(env, read.record)
    return { record, persisted: read.persisted, summary: summarizeSpec(record), ...specRules(env, record), ...repositoriesToShow(project) }
  }
  /**
   * The deliveries that wait for the person, as the computer that has each Spec says it: what was verified is there, so nobody
   * else knows. Also when that computer does nothing that this phone asks: that it waits is so all the same. What a computer said
   * last stays after another one ended the Spec, so it counts only where a delivery may wait (`delivery-waiting.ts`).
   */
  const mayWait = ({ state, mode, delivery }: SpecRecord): boolean => (state === 'building' || (state === 'delivered' && !!delivery?.candidateHash)) && (mode ?? 'live') === 'live'
  const deliveriesOf = (project: DeskProject): InboxItem[] => [...project.specs].flatMap(([spec, { content: { record, trashedAt, progress, mission } }]) => {
    const holder = computers.holderOf(project, { spec }), asked = Object.entries(readProgress(progress)).find(([id, { asks }]) => asks?.delivery && !computers.hasLeft(id) && (holder ?? id) === id)?.[1].asks!.delivery
    if (!record || trashedAt || !asked || !mayWait(record as unknown as SpecRecord)) return []
    const { row: { id, name } } = project, { waits, findings, seen } = asked, { title, updatedAt } = record as unknown as SpecRecord
    return [{
      id: inboxItemId(id, 'delivery', String(spec)), projectId: id, projectName: name, kind: 'delivery', title, detail: null, at: updatedAt ?? new Date(now()).toISOString(), version: `delivery:${waits}:${seen}`,
      action: 'open-spec', subjectId: String(spec), conversationId: mission && project.missions.has(mission) ? mission : null, specId: spec, delivery: { waits, ...(findings ? { findings } : {}) },
    }]
  })
  const inbox = (): unknown => collectInbox(projects.all().map(project => ({
    projectId: project.row.id, projectName: project.row.name,
    collect: () => [...specInboxItems({ project: project.row, env: envOf(project, computers.askedOf(project)), facts: null }, new Date(now()).toISOString()), ...deliveriesOf(project)],
  })), () => new Date(now()))

  const P = '/projects/([^/]+)'
  const routes: ReadonlyArray<[path: RegExp, handler: Handler]> = ([
    ['/cloud', () => ({ cloud: computers.view(account()) })],
    ['/inbox', inbox],
    ['/budget', () => spend.today()],
    ['/analytics', (_none, query) => spend.ofAll(query)],
    ['/agent/active-turns', () => ({ turns: missions.working().map(conversationId => ({ conversationId })), sessions: [] })],
    ['/agent/conversations', (_none, { archiveScope }) => ({ conversations: missions.list(archiveScope === 'archived' || archiveScope === 'all' ? archiveScope : 'active') })],
    ['/agent/conversations/([^/]+)', ([id]) => missionOf(id!)],
    ['/agent/search', (_none, { q, limit }) => missions.search(q ?? '', Math.max(1, Math.min(50, Math.floor(Number(limit)) || 20)))],
    [`${P}/tickets`, ([id], query) => ticketList(readStore(projectOf(id!).store), query)],
    [`${P}/tickets/trash`, ([id]) => trashOf(projectOf(id!))],
    [`${P}/tickets/([^/]+)`, ([id, spec]) => { const { tickets, revision } = readStore(projectOf(id!).store), ticket = tickets[numberOf(spec!)]; if (!ticket) throw new Refused(refused(404, 'Ticket not found')); return { ticket, revision } }],
    [`${P}/search/specs`, ([id], { q, limit }) => ({ results: searchSpecs(Object.values(readStore(projectOf(id!).store).tickets), q ?? '', limit ? Number(limit) || undefined : undefined) })],
    [`${P}/spec-rules`, ([id]) => { const { home } = projectOf(id!); return { rules: readProjectSpecRules(home), changed: Object.keys(readProjectSpecRuleOverrides(home)), defaults: DEFAULT_SPEC_RULES } }],
    [`${P}/spec-records`, ([id]) => { const env = envOf(projectOf(id!)); return { records: listSpecRecords(env.projectHome).map(record => summarizeSpec(shownAutoCheck(env, record))) } }],
    [`${P}/tickets/([^/]+)/record`, ([id, spec]) => recordOf(projectOf(id!), numberOf(spec!))],
    [`${P}/tickets/([^/]+)/build/state`, ([id, spec]) => stateOf(projectOf(id!), numberOf(spec!))],
    // How many rails may work at once, and whether a limit is spent, is of each computer.
    [`${P}/spec-rails`, ([id]) => ({ rails: railRows(envOf(projectOf(id!)), { facts: null, delivering: () => false }) })],
    [`${P}/spec-chains`, ([id]) => ({ chains: chainViews(envOf(projectOf(id!))) })],
    [`${P}/spec-chains/([^/]+)`, ([id, chain]) => { const env = envOf(projectOf(id!)); return { chain: chainView(env, loadChain(env, chain!)) } }],
    [`${P}/conversations/([^/]+)/plan`, ([id, mission]) => planOf(projectOf(id!), mission!)],
    [`${P}/conversations/([^/]+)/spec`, ([id, mission]) => specOfMission(projectOf(id!), mission!)],
    [`${P}/spending`, ([id], query) => spend.ofProject(projectOf(id!).row.id, query)],
  ] as Array<[string, Handler]>).map(([path, handler]) => [new RegExp(`^${path}$`), handler])

  /** Throws `NotKnownHere` for what is not known, also when it is asked to change something. */
  async function answer(method: string, address: string): Promise<Answer> {
    const [path = '', search = ''] = address.split('?')
    for (const [pattern, handler] of method === 'GET' ? routes : []) {
      const match = pattern.exec(path)
      if (!match) continue
      try { return { status: 200, body: await handler(match.slice(1).map(decodeURIComponent), Object.fromEntries(new URLSearchParams(search))) } } catch (error) {
        if (error instanceof Refused) return error.answer
        // As the routes of Desktop say it.
        if (error instanceof SpecRecordError) return refused(error.code.startsWith('unknown') ? 404 : 409, error.code, { detail: error.message, ...(error.details ? { details: error.details } : {}) })
        const { name, status, code } = error as { name?: string; status?: unknown; code?: unknown }
        if (name === 'SpecNotFoundError') return refused(404, 'spec_not_found')
        if (typeof status === 'number') return refused(status, String(code ?? name))
        throw error
      }
    }
    throw new NotKnownHere(path)
  }
  return {
    answer,
    chainOf: (project: DeskProject, id: string): ChainView => { const env = envOf(project); return chainView(env, loadChain(env, id)) },
    /** A Spec does not begin by itself while its chain says otherwise. Null: it may. */
    startRefusal: (project: DeskProject, spec: number): string | null => chainStartRefusal(envOf(project), spec),
  }
}
export type Routes = ReturnType<typeof createRoutes>
