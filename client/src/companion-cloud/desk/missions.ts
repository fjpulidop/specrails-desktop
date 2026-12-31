/** The missions of the projects, as the rows of the app say them (`agents/runtime/agent-store.ts`). Only read, and only what travels of them. */
import type { AgentConversation, AgentMessage } from '../../../../server/modules/agents/runtime/agent-store'
import type { Json, JsonObject, MissionDocument, MissionMessage } from '../../../../server/modules/cloud-profiles/domain/contract'
import { writtenPictures } from '../../../../server/modules/missions/runtime/written-pictures-text'
import { foldSearchText, MARK_END, MARK_START, parseMarkedSnippet, windowMarked, type SearchSnippet } from '../../../../server/util/search-snippet'
import type { Computers } from './computers'
import { pictureId, typeOf } from './picture-ids'
import type { DeskProject, Paper, Projects } from './projects'

/** For how long a search goes on opening missions: the page that asks gives up at 15 s. */
const SEARCH_MS = 8_000
const isObject = (value: unknown): value is JsonObject => !!value && typeof value === 'object' && !Array.isArray(value)

/** What a message names, of its project: its own is told without saying which one it is (`cloud-profiles/runtime/mission-files.ts`). */
function refOf(ref: Json, projectId: string): Json {
  if (!isObject(ref)) return ref
  const isOwn = (ref.kind === 'project' && ref.id === '') || (ref.kind === 'alias' && ref.id === 'current:'), { scope } = ref
  return { ...ref, ...(isOwn ? { id: `${ref.id as string}${projectId}` } : {}), ...(isObject(scope) ? { scope: { ...(Object.hasOwn(scope, 'projectId') ? {} : { projectId }), ...scope } } : {}) }
}
/** The pictures of a message, by what the computer that has them is asked with. */
function picturesOf({ id: message, content, files = [], role }: Pick<MissionMessage, 'id' | 'content' | 'files' | 'role'>): string[] {
  const seen = new Map<string, number>()
  const attached = files.map(name => { const nth = seen.get(name) ?? 0; seen.set(name, nth + 1); return { message, name, nth } }).filter(({ name }) => typeOf(name))
  return [...attached, ...(role === 'assistant' ? writtenPictures(content) : []).filter(typeOf).map(name => ({ message, name, nth: 0, isWritten: true }))].map((which, place) => pictureId(which, place))
}
const messageOf = (mission: string, projectId: string, { id, role, content, at, delivery, turnOrigin, turn, surface, intent, refs, files }: MissionMessage) => ({
  id, conversation_id: mission, role, content, created_at: at, attachment_ids: picturesOf({ id, content, files, role }), context_refs: (refs ?? []).map(ref => refOf(ref, projectId)), intents: Array.isArray(intent) ? intent : [], remote_files: (files ?? []).filter(name => !typeOf(name)),
  ...(delivery ? { delivery_status: delivery } : {}), ...(turnOrigin ? { turn_origin: turnOrigin } : {}), ...(turn ? { core_turn_id: turn } : {}), ...(surface ? { surface } : {}),
}) as unknown as AgentMessage

/** Where `needle` is in a text, folded as the search folds it. A letter with its accent is one letter here and two there. */
function marked(text: string, needle: string): string | null {
  if (!foldSearchText(text).includes(needle)) return null
  const letters = [...text], folded = letters.map(foldSearchText)
  for (let from = 0; from < letters.length; from++) {
    let to = from, found = ''
    while (to < letters.length && found.length < needle.length) found += folded[to++]
    if (found.startsWith(needle)) return `${letters.slice(0, from).join('')}${MARK_START}${letters.slice(from, to).join('')}${MARK_END}${letters.slice(to).join('')}`
  }
  return text
}

export interface Hit { conversation: AgentConversation; match: 'title' | 'content'; messageId: string | null; snippet: SearchSnippet | null }

export function createMissions(projects: Projects, computers: Computers, now: () => number = Date.now) {
  const conversationOf = (project: DeskProject, id: string, { held, content }: Paper<MissionDocument>): AgentConversation => ({
    id, title: content.title, provider: content.provider, model: content.model, session_id: null, pinned_project_id: project.row.id, reasoning_effort: content.effort ?? null,
    archivedAt: content.archivedAt ?? null, favorite: !!content.favoritedAt, ...(content.origin === 'mcp' ? { origin: 'mcp' as const, ...(content.originClient ? { origin_client: content.originClient } : {}) } : {}),
    elsewhere: computers.homeOf(content.home, content.workingSince), created_at: content.createdAt, updated_at: held.lastAt ?? content.createdAt,
  })
  const newestFirst = (a: AgentConversation, b: AgentConversation): number => a.updated_at === b.updated_at ? (a.id < b.id ? 1 : -1) : a.updated_at < b.updated_at ? 1 : -1
  const everyOne = (): Array<{ project: DeskProject; paper: Paper<MissionDocument>; conversation: AgentConversation }> =>
    projects.all().flatMap(project => [...project.missions].map(([id, paper]) => ({ project, paper, conversation: conversationOf(project, id, paper) }))).sort((a, b) => newestFirst(a.conversation, b.conversation))
  const wordsOf = async (project: DeskProject, { held }: Paper<MissionDocument>): Promise<MissionMessage[]> => {
    const content = await project.copy.mission(held) as MissionDocument | null
    if (!content) throw new Error('its messages cannot be read')
    return content.messages
  }

  /** The last search that was asked for: nobody waits any more for the ones before it. */
  let searches = 0

  return {
    get(id: string): AgentConversation | undefined { const found = projects.ofMission(id); return found && conversationOf(found.project, id, found.paper) },
    list: (scope: 'active' | 'archived' | 'all' = 'active'): AgentConversation[] => everyOne().map(({ conversation }) => conversation).filter(({ archivedAt }) => scope === 'all' || (scope === 'archived') === !!archivedAt),
    /** The ones of a project that are not put away, the last ones first: what the phone's list asks. */
    ofProject: (projectId: string): AgentConversation[] => { const project = projects.get(projectId); return project ? [...project.missions].map(([id, paper]) => conversationOf(project, id, paper)).filter(({ archivedAt }) => !archivedAt).sort(newestFirst) : [] },
    /** An agent works in them now, on a computer that has been seen a moment ago. */
    working: (): string[] => everyOne().flatMap(({ conversation: { id, elsewhere } }) => elsewhere?.workingSince && !elsewhere.gone ? [id] : []),
    /** What each computer that worked in it says that it used. */
    usageOf(id: string): { home: string; usage: NonNullable<MissionDocument['usage']> } | undefined { const found = projects.ofMission(id); return found && { home: found.paper.content.home, usage: found.paper.content.usage ?? {} } },
    /** With its messages, which are opened now. */
    async messages(id: string): Promise<AgentMessage[] | undefined> {
      const found = projects.ofMission(id)
      return found && (await wordsOf(found.project, found.paper)).map(message => messageOf(id, found.project.row.id, message))
    },
    /**
     * By title, and then by what was said, the last ones first. The words of a mission are only opened to be looked at: `unread` is how many
     * were left when the time was over, or when something else was searched.
     */
    async search(asked: string, limit: number): Promise<{ results: Hit[]; unread: number }> {
      const needle = foldSearchText(asked.trim()), all = everyOne(), end = now() + SEARCH_MS, own = ++searches, results: Hit[] = []
      if (!needle) return { results, unread: 0 }
      const inTitle = all.filter(({ conversation: { title } }) => title && foldSearchText(title).includes(needle)), rest = all.filter(item => !inTitle.includes(item))
      let unread = 0
      for (const [at, { project, paper, conversation }] of [...inTitle, ...rest].entries()) {
        const isTitle = at < inTitle.length
        if (results.length >= limit) break
        if (now() > end || own !== searches) { if (isTitle) results.push({ conversation, match: 'title', messageId: null, snippet: null }); unread++; continue }
        let found: { messageId: string; snippet: SearchSnippet } | null = null
        const words = await wordsOf(project, paper).catch(() => { unread++; return [] })
        for (const { id, role, content } of [...words].reverse()) {
          const text = role === 'system' ? null : marked(content, needle)
          if (text !== null) { found = { messageId: id, snippet: parseMarkedSnippet(windowMarked(text)) }; break }
        }
        if (isTitle || found) results.push({ conversation, match: isTitle ? 'title' : 'content', messageId: found?.messageId ?? null, snippet: found?.snippet ?? null })
      }
      return { results, unread }
    },
  }
}
export type Missions = ReturnType<typeof createMissions>
