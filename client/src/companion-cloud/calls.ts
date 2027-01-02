/**
 * What the person does with their phone on one of their computers, from afar, as if the two were connected directly: the app makes the
 * same call, which goes there in an order of its own and comes back with what that computer answers (`domain/phone-calls.ts`).
 *
 * Whoever makes one waits for it. Nothing is left for later: what no computer takes in a moment is taken back, and the app is told that
 * nobody was there.
 */
import { whyNotAsked } from '../../../server/modules/cloud-profiles/domain/asking'
import { PICTURE_BYTES } from '../../../server/modules/cloud-profiles/domain/encryption'
import { isQuick } from '../../../server/modules/cloud-profiles/domain/live-link'
import { LONGEST_ANSWER, byItsId, isCallRead, isCarried, isMove, isOfSchedule, itemOfCall, readCallAnswer, renamedAll, type CallAnswer } from '../../../server/modules/cloud-profiles/domain/phone-calls'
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
/** What a computer has moves while it is looked at: how it stands is asked again no more often than this, as an hour has only so many calls. */
const HELD_MS = 45_000
/** What it said before stands in for what is being asked again, and no longer than this. */
const MEANWHILE_MS = 2 * 60_000
/** Heard of a moment ago: it would take it now. */
const THERE_MS = 10 * 60_000
/** One that was asked something looks at its mailbox closely for some two minutes: before they are over, there is no need to ask it for anything more. */
const AWAKE_MS = 100_000
/** The models of a computer hardly change: they are asked again once an hour, and whoever chooses one does not wait. */
const MODELS_MS = 60 * 60_000

/**
 * What a computer said of a Spec, with how far it has got by now: the copy has that as soon as it moves, and nobody has to ask for it.
 * The rest of what was said (its last verification, what can be undone) is only there.
 */
function withItsProgress(said: unknown, copied: unknown): unknown {
  const data = asObject(asObject(said).data), now = asObject(asObject(copied).data), record = asObject(data.record), later = asObject(now.record), { criteria } = asObject(now.summary)
  const isLater = Date.parse(String(later.updatedAt)) >= Date.parse(String(record.updatedAt))
  return { ...asObject(said), data: {
    ...data, ...(now.usage ? { usage: now.usage } : {}),
    ...(isLater && later.proofs && criteria ? { record: { ...record, proofs: later.proofs }, summary: { ...asObject(data.summary), criteria } } : {}),
  } }
}

export interface CallsDeps {
  desk: Desk
  session: Pick<Session, 'identity' | 'known' | 'carries'>
  orders: Pick<Orders, 'call'>
  /** Leaves the file of a call for that computer. Its id. */
  sendFile: (to: string, file: { name: string; content: Uint8Array }) => Promise<string>
  /** Once what is there now has been read. `isDirect`: it was told over a line, so the last look does not have it. */
  fresh: (isDirect: boolean) => Promise<void>
  /** There is a direct line with that computer: it hears at once. */
  isLinked: (to: string) => boolean
  /** How that Spec stands is known better than a moment ago. */
  changed: (project: DeskProject, id: number) => void
  now: () => number
}
export function createCalls({ desk, session, orders, sendFile, fresh, isLinked, changed, now }: CallsDeps) {
  /** How a Spec stood after something was done to it, as its computer said it: good while the copy says of it what it said then. */
  const stands = new Map<string, { rev: string; at: number; json: unknown }>()
  const asking = new Map<string, Promise<void>>()
  const askedAt = new Map<string, number>()
  /** When each computer was asked for something the last time. */
  const askedOf = new Map<string, number>()
  /** The models that each computer said. */
  const models = new Map<string, { at: number; answer: Promise<CallAnswer> }>()

  const takes = ({ id, compared }: KnownComputer, project: DeskProject): boolean => {
    const said = desk.computers.saysOf(id), me = session.identity()?.device
    return said?.calls === true && !!me && whyNotAsked({ compared, there: { ...said, accepts: said.accepts.includes(me) } }, project.row.id) === null
  }
  const takers = (project: DeskProject): KnownComputer[] => session.known().filter(computer => takes(computer, project))
  const holderOf = (project: DeskProject, item: string): string | null => {
    const [kind, key = ''] = item.split('/')
    return kind === 'mission' ? desk.projects.whereIs(key)?.home ?? null : kind === 'spec' ? desk.computers.holderOf(project, { spec: Number(key) }) : kind === 'chain' ? desk.computers.holderOf(project, { chain: key }) : null
  }
  /** The one that the person chose (`on`), or whoever has it. What nobody has is done where it is being talked about, or else on the computer that was heard of last. */
  function whereTo(project: DeskProject, item: string, on?: unknown): KnownComputer | undefined {
    const can = takers(project)
    if (typeof on === 'string') return can.find(({ id }) => id === on)
    const holder = holderOf(project, item)
    if (holder) return can.find(({ id }) => id === holder)
    const said = item.startsWith('spec/') ? project.specs.get(Number(item.slice('spec/'.length)))?.content.mission : undefined, home = typeof said === 'string' ? project.missions.get(said)?.content.home : undefined
    const isHome = ({ id, lastSeenAt }: KnownComputer): boolean => id === home && now() - Date.parse(lastSeenAt) < THERE_MS
    return can.find(isHome) ?? can.sort((a, b) => Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt))[0]
  }
  function projectOf(args: Args, item: string): DeskProject | undefined {
    const named = args.project ?? asObject(args.filter).project, slug = typeof args.ref === 'string' ? /^(?:spec|chain):([^/]+)\//.exec(args.ref)?.[1] : undefined, all = desk.projects.all()
    for (const name of [named, slug && decodeURIComponent(slug)]) if (typeof name === 'string' && name) return all.find(({ row }) => row.id === name || row.slug === name)
    if (item.startsWith('mission/')) return desk.projects.whereIs(item.slice('mission/'.length))?.project
    // What is of no project is asked in the name of any that the computer has.
    return all.find(project => takers(project).some(({ id }) => typeof args.on !== 'string' || id === args.on))
  }

  const revOf = (project: DeskProject, item: string): string => { const held = project.specs.get(Number(item.slice('spec/'.length)))?.held; return `${held?.rev} ${held?.changedAt}` }
  const keyOf = (project: DeskProject, item: string): string => `${project.row.id}/${item}`
  function keepHow(project: DeskProject, item: string, json: unknown): void {
    // The copy has been read again since: what counts is what it says now.
    stands.set(keyOf(project, item), { rev: revOf(desk.projects.get(project.row.id) ?? project, item), at: now(), json })
  }

  async function make(tool: string, { on, ...args }: Args, project: DeskProject, item: string): Promise<CallAnswer> {
    const computer = isMove(args) && typeof on !== 'string' ? undefined : whereTo(project, item, on)
    if (session.carries() === 'never' || !computer) throw new No(409, 'not_available')
    if (args.action !== 'models') return ask(computer, tool, args, project, item)
    const key = JSON.stringify([computer.id, args]), known = models.get(key)
    if (known && now() - known.at < MODELS_MS) return known.answer
    const answer = ask(computer, tool, args, project, item), said = { at: now(), answer }, drop = (): void => { if (models.get(key) === said) models.delete(key) }
    models.set(key, said)
    answer.then(({ status, json }) => { if (status !== 200 || asObject(json).ok !== true) drop() }, drop)
    return answer
  }
  async function ask(computer: KnownComputer, tool: string, args: Args, project: DeskProject, item: string): Promise<CallAnswer> {
    const options = asObject(args.options), { base64, ...others } = options
    let said = args, picture: string | undefined
    if (args.action === 'attach' && typeof base64 === 'string') {
      const content = bytesOf(base64)
      if (content.length > PICTURE_BYTES - 1024) throw new No(413, 'too_large')
      picture = await sendFile(computer.id, { name: String(options.file ?? 'file').slice(0, 200), content })
      said = { ...args, options: others }
    }
    // What is scheduled is of all the projects: each one goes by its id, and comes back with the name that it has in this page.
    const names = isOfSchedule(tool, args) ? desk.projects.all().map(({ row: { id, slug } }) => [{ id, slug }, byItsId(id)] as const) : []
    askedOf.set(computer.id, now())
    const { state, reply, isDirect = false } = await orders.call({ to: computer.id, project, item, tool, args: renamedAll(said, names), slug: project.row.slug, ...(picture ? { picture } : {}) })
    if (state === 'expired' || state === 'cancelled' || (state === 'refused' && reply?.code === 'expired')) throw new No(0, 'offline')
    const answer = reply?.answer ? readCallAnswer(await unzipped(bytesOf(reply.answer), LONGEST_ANSWER)) : null
    // It may have been done: the app looks at how it is, and says that it did not hear.
    if (state === 'unknown' || (state === 'done' && !answer)) throw new No(408, 'timeout')
    if (!answer) throw new No(409, reply?.code ?? 'not_available')
    const isNewMission = tool === 'specrails_missions' && args.action === 'create', ref = isNewMission ? asObject(asObject(answer.json).data).ref : undefined
    if (typeof ref === 'string' && ref.startsWith('mission:')) desk.projects.begins(ref.slice('mission:'.length), project.row.id, computer.id)
    // What begins or moves a mission is seen over the same line: nobody waits for the copy to have it. Nor for one that has nothing in it yet: what it is about comes next.
    if (!isCallRead(args) && !(isDirect && isQuick(tool, args)) && !(isNewMission && args.message === undefined)) await fresh(isDirect)
    if (answer.after !== undefined && item.startsWith('spec/')) keepHow(project, item, answer.after)
    return names.length ? { ...answer, json: renamedAll(answer.json, names.map(([mine, theirs]) => [theirs, mine] as const)) } : answer
  }

  return {
    /** Some computer does what a phone asks: what can be done from here is known by this. */
    works: (): boolean => session.carries() !== 'never' && desk.projects.all().some(project => takers(project).length > 0),
    /** Whoever has it does what is asked from here, so it is not only to be read. */
    acts(project: DeskProject, item: string): string | null { const holder = holderOf(project, item); return (holder && takers(project).find(({ id }) => id === holder)?.name) || null },
    /**
     * The person is about to ask for something there. A computer that nobody has asked anything of for a while only looks at its mailbox now and then, and closely once
     * something comes: so that they do not wait for that, it is asked now for something that is only read, and nobody waits for what it says.
     */
    wake(projectId: unknown, on: unknown): void {
      const project = typeof projectId === 'string' ? desk.projects.get(projectId) : undefined, computer = project && session.carries() === 'now' ? whereTo(project, 'project', on) : undefined
      if (!project || !computer || isLinked(computer.id) || now() - Date.parse(computer.lastSeenAt) > THERE_MS || now() - (askedOf.get(computer.id) ?? -Infinity) < AWAKE_MS) return
      void ask(computer, 'specrails_specs', { action: 'record', project: project.row.id, options: { op: 'chains' } }, project, 'project').catch(() => undefined)
    },
    async make(tool: string, args: Args): Promise<Reply> {
      const item = itemOfCall(args), project = projectOf(args, item)
      try {
        if (!project || !isCarried(tool, args)) throw new No(409, 'not_available')
        const { status, json } = await make(tool, args, project, item)
        return { status, json }
      } catch (error) {
        if (error instanceof No) return { status: error.status, json: { error: error.code } }
        throw error
      }
    },
    /**
     * What its computer said of how a Spec stands, when it is of what the copy has. It is asked again without anybody waiting: a yes that
     * waits there moves by itself, and what a computer has on it (its last verification, what can be undone) is not in the copy.
     * `copied`: what the copy answers.
     */
    standing(projectId: string, id: number, copied: unknown): unknown {
      const project = desk.projects.get(projectId), item = `spec/${id}`
      if (!project) return undefined
      const key = keyOf(project, item), known = stands.get(key), isOfNow = known?.rev === revOf(project, item), isHeld = this.acts(project, item) !== null
      const isWaiting = isOfNow && !!asObject(asObject(known.json).data).kept
      const every = isWaiting ? WAITING_YES_MS : isHeld && !isOfNow ? HELD_MS : null
      if (every !== null && now() - Math.max(isWaiting ? known.at : 0, askedAt.get(key) ?? 0) > every && !asking.has(key)) {
        askedAt.set(key, now())
        asking.set(key, make('specrails_specs', { action: 'record', project: projectId, ref: String(id), options: { op: 'state' } }, project, item)
          .then(({ status, json }) => { if (status === 200 && asObject(json).ok === true) { keepHow(project, item, json); changed(project, id) } }, () => undefined).finally(() => asking.delete(key)))
      }
      if (!known || isOfNow) return known?.json
      // It moved. While it is asked, what was said last goes on but for how far it has got, unless the copy says that it is somewhere else by now.
      const stateOf = asObject(asObject(asObject(known.json).data).record).state, isNow = asObject(project.specs.get(id)?.content.record).state
      if (isHeld && stateOf === isNow && now() - known.at < MEANWHILE_MS) return withItsProgress(known.json, copied)
      stands.delete(key)
      return undefined
    },
    forget(): void { models.clear(); stands.clear(); askedAt.clear(); askedOf.clear() },
  }
}
export type Calls = ReturnType<typeof createCalls>
