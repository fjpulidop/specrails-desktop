/**
 * What a phone does on one of the person's computers from afar, as if it were connected to it directly: which calls go, what each one is
 * about, and what each device calls the project they share.
 *
 * It runs in a browser too: nothing of Node here. What a computer lets a phone do is decided there, by the door that a phone that is
 * connected directly goes through (`server/mobile/mobile-mcp.ts`): this list only says what is worth sending.
 */
type Args = Record<string, unknown>
const isObject = (value: unknown): value is Args => !!value && typeof value === 'object' && !Array.isArray(value)
const inside = (args: Args, field: string): Args => isObject(args[field]) ? args[field] : {}

/**
 * By tool, the actions that go to a computer. What the phone reads from its own copy stays there. Neither what is of one computer and of no
 * project (its limits, its processes), nor what the screens ask for every few seconds: each call takes some.
 */
export const CARRIED: Readonly<Record<string, readonly string[]>> = {
  specrails_specs: ['record', 'create', 'update', 'delete', 'restore', 'attach', 'schedule'],
  specrails_missions: ['create', 'send', 'abort', 'card_decide', 'queue_edit', 'queue_remove', 'queue_steer', 'update', 'archive', 'unarchive', 'delete', 'restore', 'branch', 'attach', 'ask', 'cost'],
  specrails_settings: ['get', 'set'],
  specrails_integrations: ['code_tree', 'code_find', 'code_read', 'git_initial_commit'],
  specrails_providers: ['models'],
  /** Only to go on with a mission on the computer that is asked (`isMove`). */
  specrails_projects: ['profiles'],
}
/** That computer goes on with a mission that another one has. It is the one that is chosen, so the call says which (`on`). */
export const isMove = (args: Args): boolean => args.action === 'profiles' && inside(args, 'options').op === 'continue_mission'
export const isCarried = (tool: string, args: Args): boolean => Object.hasOwn(CARRIED, tool) && CARRIED[tool]!.includes(String(args.action)) && (args.action !== 'profiles' || isMove(args))

const READS: ReadonlySet<string> = new Set(['get', 'cost', 'models', 'code_tree', 'code_find', 'code_read'])
const RECORD_READS: ReadonlySet<unknown> = new Set([undefined, '', 'state', 'sketch', 'summaries', 'rails', 'archived_rails', 'chains', 'merge_state'])
/** What starts by itself on that computer, of every project that the two have: it is asked once, and not once for each. */
export const isOfSchedule = (tool: string, args: Args): boolean => (tool === 'specrails_specs' && args.action === 'schedule') || isOfPlanCard(args)
/** What its agent proposed to leave for an hour: it may have Specs of any of them. Until they say yes, it is only what the card shows. */
const isOfPlanCard = ({ action, cardId }: Args): boolean => action === 'card_decide' && /:schedule-plan:/.test(String(cardId))
/** A file that is left for the next message of a mission: until that one goes, only its computer has to know of it. */
const isForNextMessage = (args: Args): boolean => args.action === 'attach' && itemOfCall(args).startsWith('mission/')
/** Nothing changes there that others have to see: nothing has to reach the cloud before it is answered. What has an hour is known only there, until it begins. */
export const isCallRead = (args: Args): boolean => isForNextMessage(args) || (args.action === 'schedule' ? !['now', 'go_on'].includes(String(inside(args, 'options').op)) : isOfPlanCard(args) ? args.decision === 'approve' && !args.confirm : args.action === 'record' ? RECORD_READS.has(inside(args, 'options').op) : READS.has(String(args.action)))

/** What the answer changes things of, for the order that takes it: a Spec, a chain, a mission, or only the project. */
export function itemOfCall(args: Args): string {
  const { chain, mission } = inside(args, 'options')
  // The one that is asked does not have it yet: as one about the mission, it would be refused.
  if (isMove(args)) return 'project'
  // A card is named by its number alone too, beside its project.
  if (typeof args.ref === 'string' && /^[1-9]\d{0,8}$/.test(args.ref.trim())) return `spec/${args.ref.trim()}`
  for (const named of [args.ref, chain, mission]) {
    if (typeof named !== 'string') continue
    const [, kind, key = ''] = /^(spec|chain|mission):(?:[^/]*\/)?([^/]+)$/.exec(named.trim()) ?? []
    if (kind === 'spec' && /^[1-9]\d{0,8}$/.test(key)) return `spec/${key}`
    if (kind === 'mission' && /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(key)) return `mission/${key}`
    const plan = kind === 'chain' ? key : named === chain ? named : ''
    if (/^K[1-9]\d{0,5}$/.test(plan)) return `chain/${plan}`
  }
  return 'project'
}

/** What a device calls a project. */
export interface ProjectNames { id: string; slug: string }
/** The same thing, said by another device: the project goes by the name that it has there. Nothing else of it is touched. */
export function renamed<Value>(value: Value, from: ProjectNames, to: ProjectNames): Value {
  const called = encodeURIComponent(from.slug), calls = encodeURIComponent(to.slug)
  const text = (said: string): string => {
    const [, kind, slug, rest = ''] = /^([a-z]+):([^/\s]+)(\/[^/\s]+)?$/.exec(said) ?? []
    return kind && (slug === called || slug === from.id) && (rest || kind === 'project') ? `${kind}:${calls}${rest}` : said === from.id ? to.id : said.startsWith(`inbox:${from.id}:`) ? `inbox:${to.id}:${said.slice(`inbox:${from.id}:`.length)}` : said
  }
  const walk = (one: unknown): unknown => typeof one === 'string' ? text(one) : Array.isArray(one) ? one.map(walk) : isObject(one) ? Object.fromEntries(Object.entries(one).map(([name, inner]) => [name, walk(inner)])) : one
  return walk(value) as Value
}

/** The same with all the projects that the two have, each one by its id alone: it is the only name that none of them shares with another. */
export const renamedAll = <Value>(value: Value, pairs: ReadonlyArray<readonly [from: ProjectNames, to: ProjectNames]>): Value => pairs.reduce((said, [from, to]) => renamed(said, from, to), value)
export const byItsId = (id: string): ProjectNames => ({ id, slug: id })

/** What comes back. `after`: how the Spec stands then, which only its computer knows whole (a yes that waits, whether it can be taken back). */
export interface CallAnswer { status: number; json: unknown; after?: unknown }
export function readCallAnswer(text: string): CallAnswer | null {
  try {
    const { status, json, after } = JSON.parse(text) as Partial<CallAnswer>
    return Number.isInteger(status) && status! >= 200 && status! < 600 && json !== undefined ? { status: status!, json, ...(after === undefined ? {} : { after }) } : null
  } catch { return null }
}
/** Far more than what fits compressed in an answer. */
export const LONGEST_ANSWER = 8 * 1024 * 1024
