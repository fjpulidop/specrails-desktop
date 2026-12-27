/**
 * What the person does with their phone on one of their computers, from afar, as if the two were connected directly: the app makes the
 * same call, which goes there in an order of its own and comes back with what that computer answers (`domain/phone-calls.ts`).
 *
 * Whoever makes one waits for it. Nothing is left for later: what no computer takes in a moment is taken back, and the app is told that
 * nobody was there.
 */
import { whyNotAsked } from '../../../server/modules/cloud-profiles/domain/asking'
import { PICTURE_BYTES } from '../../../server/modules/cloud-profiles/domain/encryption'
import { LONGEST_ANSWER, isCallRead, isCarried, itemOfCall, readCallAnswer, type CallAnswer } from '../../../server/modules/cloud-profiles/domain/phone-calls'
import type { Reply } from './answers'
import type { Desk } from './desk/desk'
import type { DeskProject } from './desk/projects'
import { No, type Orders } from './orders'
import type { KnownComputer, Session } from './session'
import { bytesOf, unzipped } from './unseal'

type Args = Record<string, unknown>
const asObject = (value: unknown): Args => value && typeof value === 'object' && !Array.isArray(value) ? value as Args : {}
/** While a yes of theirs waits there, how it stands is asked again this often. */
const WAITING_YES_MS = 20_000
/** Heard of a moment ago: it would take it now. */
const THERE_MS = 10 * 60_000

export interface CallsDeps {
  desk: Desk
  session: Pick<Session, 'identity' | 'known' | 'carries'>
  orders: Pick<Orders, 'call'>
  /** Leaves the file of a call for that computer. Its id. */
  sendFile: (to: string, file: { name: string; content: Uint8Array }) => Promise<string>
  /** Once what is there now has been read. */
  fresh: () => Promise<void>
  now: () => number
}
export function createCalls({ desk, session, orders, sendFile, fresh, now }: CallsDeps) {
  /** How a Spec stood after something was done to it, as its computer said it: good while the copy says of it what it said then. */
  const stands = new Map<string, { rev: string; at: number; json: unknown }>()
  const asking = new Map<string, Promise<void>>()

  const takes = ({ id, compared }: KnownComputer, project: DeskProject): boolean => {
    const said = desk.computers.saysOf(id), me = session.identity()?.device
    return said?.calls === true && !!me && whyNotAsked({ compared, there: { ...said, accepts: said.accepts.includes(me) } }, project.row.id) === null
  }
  const takers = (project: DeskProject): KnownComputer[] => session.known().filter(computer => takes(computer, project))
  const holderOf = (project: DeskProject, item: string): string | null => {
    const [kind, key = ''] = item.split('/')
    return kind === 'mission' ? project.missions.get(key)?.content.home ?? null : kind === 'spec' ? desk.computers.holderOf(project, { spec: Number(key) }) : kind === 'chain' ? desk.computers.holderOf(project, { chain: key }) : null
  }
  /** Whoever has it does it. What nobody has is done where it is being talked about, or else on the computer that was heard of last. */
  function whereTo(project: DeskProject, item: string): KnownComputer | undefined {
    const can = takers(project), holder = holderOf(project, item)
    if (holder) return can.find(({ id }) => id === holder)
    const said = item.startsWith('spec/') ? project.specs.get(Number(item.slice('spec/'.length)))?.content.mission : undefined, home = typeof said === 'string' ? project.missions.get(said)?.content.home : undefined
    const isHome = ({ id, lastSeenAt }: KnownComputer): boolean => id === home && now() - Date.parse(lastSeenAt) < THERE_MS
    return can.find(isHome) ?? can.sort((a, b) => Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt))[0]
  }
  function projectOf(args: Args, item: string): DeskProject | undefined {
    const named = args.project ?? asObject(args.filter).project, slug = typeof args.ref === 'string' ? /^(?:spec|chain):([^/]+)\//.exec(args.ref)?.[1] : undefined, all = desk.projects.all()
    for (const name of [named, slug && decodeURIComponent(slug)]) if (typeof name === 'string' && name) return all.find(({ row }) => row.id === name || row.slug === name)
    if (item.startsWith('mission/')) return desk.projects.ofMission(item.slice('mission/'.length))?.project
    // What is of no project is asked in the name of any of them.
    return all.find(project => takers(project).length > 0)
  }

  const revOf = (project: DeskProject, item: string): string => { const held = project.specs.get(Number(item.slice('spec/'.length)))?.held; return `${held?.rev} ${held?.changedAt}` }
  const keyOf = (project: DeskProject, item: string): string => `${project.row.id}/${item}`
  function keepHow(project: DeskProject, item: string, json: unknown): void {
    // The copy has been read again since: what counts is what it says now.
    stands.set(keyOf(project, item), { rev: revOf(desk.projects.get(project.row.id) ?? project, item), at: now(), json })
  }

  async function make(tool: string, args: Args, project: DeskProject, item: string): Promise<CallAnswer> {
    const computer = whereTo(project, item)
    if (session.carries() === 'never' || !computer) throw new No(409, 'not_available')
    const options = asObject(args.options), { base64, ...others } = options
    let said = args, picture: string | undefined
    if (args.action === 'attach' && typeof base64 === 'string') {
      const content = bytesOf(base64)
      if (content.length > PICTURE_BYTES - 1024) throw new No(413, 'too_large')
      picture = await sendFile(computer.id, { name: String(options.file ?? 'file').slice(0, 200), content })
      said = { ...args, options: others }
    }
    const { state, reply } = await orders.call({ to: computer.id, project, item, tool, args: said, slug: project.row.slug, ...(picture ? { picture } : {}) })
    if (state === 'expired' || state === 'cancelled') throw new No(0, 'offline')
    const answer = reply?.answer ? readCallAnswer(await unzipped(bytesOf(reply.answer), LONGEST_ANSWER)) : null
    // It may have been done: the app looks at how it is, and says that it did not hear.
    if (state === 'unknown' || (state === 'done' && !answer)) throw new No(408, 'timeout')
    if (!answer) throw new No(409, reply?.code ?? 'not_available')
    if (!isCallRead(args)) await fresh()
    if (answer.after !== undefined && item.startsWith('spec/')) keepHow(project, item, answer.after)
    return answer
  }

  return {
    /** Some computer does what a phone asks: what can be done from here is known by this. */
    works: (): boolean => session.carries() !== 'never' && desk.projects.all().some(project => takers(project).length > 0),
    /** Whoever has it does what is asked from here, so it is not only to be read. */
    acts(project: DeskProject, item: string): boolean { const holder = holderOf(project, item); return !!holder && takers(project).some(({ id }) => id === holder) },
    async make(tool: string, args: Args): Promise<Reply> {
      const item = itemOfCall(args), project = projectOf(args, item)
      try {
        if (!project || !isCarried(tool, String(args.action))) throw new No(409, 'not_available')
        const { status, json } = await make(tool, args, project, item)
        return { status, json }
      } catch (error) {
        if (error instanceof No) return { status: error.status, json: { error: error.code } }
        throw error
      }
    },
    /** What its computer said of how a Spec stands, when it is of what the copy has. A yes that waits there moves by itself: it is asked again without anybody waiting. */
    standing(projectId: string, id: number): unknown {
      const project = desk.projects.get(projectId), item = `spec/${id}`, known = stands.get(`${projectId}/${item}`)
      if (!project || !known) return undefined
      if (known.rev !== revOf(project, item)) { stands.delete(keyOf(project, item)); return undefined }
      const isWaiting = !!asObject(asObject(known.json).data).kept, key = keyOf(project, item)
      if (isWaiting && now() - known.at > WAITING_YES_MS && !asking.has(key)) {
        asking.set(key, make('specrails_specs', { action: 'record', project: projectId, ref: String(id), options: { op: 'state' } }, project, item)
          .then(({ status, json }) => { if (status === 200 && asObject(json).ok === true) keepHow(project, item, json) }, () => undefined).finally(() => asking.delete(key)))
      }
      return known.json
    },
    forget(): void { stands.clear() },
  }
}
export type Calls = ReturnType<typeof createCalls>
