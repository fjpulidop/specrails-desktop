/**
 * The Spec of a card through `specrails_specs`: its record (criteria, decisions,
 * amendments, proofs, review findings, state) and its rules. Thin over the routes
 * in `project-router-tickets-record.ts`.
 *
 * Everything here that changes a Spec is the person's to do. The agent of a
 * mission reaches a Spec through its own tools; it can read through these, and
 * every write is refused for it: above all the rules, which it must never set.
 */
import { V2ToolError, result, type ResultMeta } from '../core/envelope'
import { personOnly } from '../core/person-only'
import { api } from '../core/loopback'
import { asRecord, rowsOf, type Row } from '../core/text'
import { optionsOf } from '../core/views'
import type { V2CallContext } from '../core/registry'
import type { ProjectRow } from '../../../desktop-db'
import { hourField, listName, markLine, scheduledMarks, withHour, wordsNow } from '../core/schedule'
import { formatRef, parseRef, type Ref } from '../core/refs'
import { shortHash } from '../core/canonical'
import { bindingArgs } from '../core/confirm'
import type { PreviewInput } from '../core/registry'
import { cloudOf, cloudPointers, elsewhereHold, inLine, profileField, progressLine, type CloudProject, type Elsewhere } from '../core/cloud'
import { projectAtRest, projectElsewhere, projectFinished, projectPlan, projectSpec } from '../core/decision-sources'
import { RESPONSE_BUDGET } from '../core/size-guard'
import { cardOf } from '../core/spec-card'
import { holdsMerge, mergeWords } from '../core/merge-words'
import { atRest, withRail } from '../core/spec-rail'
import { addressOf, deliveredElsewhere, isOwnershipRefusal } from '../core/ownership-refusals'
import { statusFromChain, statusFromRail, statusFromSpecState } from '../core/status-map'
import { untrusted } from '../core/untrusted'
import { acceptingHere, commandLines, commandsAt, leftOut, leftWaiting } from '../core/commands-elsewhere'
import { AGREE_DOC, AGREE_OPS, agreeConfirm, agreeOp, agreeTier, specAgreeOps } from './spec-agree'
import { HISTORY_DOC, HISTORY_OPS, historyConfirm, historyOp, specHistoryOps } from './spec-history'

type Target = (ctx: V2CallContext, args: Row) => { row: ProjectRow; id: number; ref: Ref }
const base = (row: ProjectRow): string => `/projects/${encodeURIComponent(row.id)}`

/** «1 chain in …», «2 chains in …»: a list says how many it brings. */
const counted = (ctx: V2CallContext, key: 'specs.summary.rails' | 'specs.summary.archived_rails' | 'specs.summary.records' | 'specs.summary.chains', row: ProjectRow, count: number): string =>
  ctx.v2.t(count === 1 ? `${key}_one` : key, { project: row.name, ...(count === 1 ? {} : { count: String(count) }) })

/** For the agent of a mission, of a Spec that another conversation builds: how what the person asks for here gets into it. */
function askedHere(ctx: V2CallContext, { id, state, conversationId }: Row): Row {
  if (ctx.firstPartyAgent !== true || !conversationId || conversationId === ctx.originConversationId || !['building', 'delivered', 'stopped'].includes(String(state))) return {}
  return { next: `mission:${String(conversationId)} builds it. If it was defined here, what the person asks for of it goes into it first: specrails_mission(amend), with spec ${String(id)} and all they wrote in words. The answer says who takes it up.` }
}
/** The acts that leave a Spec somewhere else: they say where. Of the rest it is said that it changed. */
const MOVES: ReadonlySet<string> = new Set(['save', 'discard', 'restore', 'close', 'start', 'stop', 'take_back'])
const SAID_NOW: ReadonlySet<string> = new Set(['saved', 'building', 'stopped', 'delivered', 'closed', 'discarded'])
/** What became of a Spec, in a sentence that a person can read as it is. */
function becameOf(ctx: V2CallContext, ref: Ref, op: string, body: Row): string {
  const state = String(asRecord(body.record).state ?? asRecord(body.summary).state)
  return ctx.v2.t(op === 'deliver' ? body.delivered === true ? 'specs.summary.now.delivered' : body.running === true ? 'specs.summary.delivering' : 'specs.summary.not_delivered'
    : MOVES.has(op) && SAID_NOW.has(state) ? `specs.summary.now.${state}` : 'specs.summary.record_changed', { ref })
}
/** The phone draws the whole Spec; an assistant reads what its card says, and the rest when it asks for the detail. */
const isBrief = (ctx: V2CallContext): boolean => ctx.v2.view === 'summary' && ctx.sessionState?.companion !== true
/** `more`: what an act answers beside the Spec; `said`: how it went, in words. */
function view(ctx: V2CallContext, ref: Ref, body: Row, key: 'specs.summary.record' | 'specs.summary.record_changed', more: Row = {}, said: ResultMeta = {}) {
  const { project, id } = parseRef(ref)!, mark = scheduledMarks(ctx.desktopDb)(ctx.v2.project({ project }).id, { spec: Number(id) })
  const summary = asRecord(body.summary), criteria = asRecord(summary.criteria)
  const brief = isBrief(ctx), ownRules = !Array.isArray(body.changed) || body.changed.length > 0
  return result({ ref, ...hourField(mark, ctx.v2.t, ctx.v2.lang), record: brief ? cardOf(asRecord(body.record)) : body.record, persisted: body.persisted === true, summary, ...(brief && !ownRules ? {} : { rules: body.rules }), changedRules: body.changed, ...(body.missing !== undefined ? { missing: body.missing } : {}), ...(body.marks !== undefined ? { marks: body.marks } : {}), ...(body.repositories !== undefined ? { repositories: body.repositories } : {}), ...(body.saved === true ? { saved: true } : {}), ...(body.undoable === true ? { undoable: true } : {}), ...(body.kept !== undefined ? { kept: body.kept } : {}), ...(body.lapsed ? { lapsed: body.lapsed } : {}), ...askedHere(ctx, asRecord(body.record)), ...more },
    { summary: ctx.v2.t(key, { ref, criteria: String(criteria.total ?? 0) }), refs: { spec: ref }, ...(brief ? { capTokens: RESPONSE_BUDGET.detailTarget } : {}), ...(summary.wait ? { untrusted: untrusted('/data/summary/wait/said') } : {}), ...said, state: ctx.v2.state(withHour(ref, projectSpec(ref, { ...summary, undoable: body.undoable === true || !!body.kept }), mark)) })
}

const onItsRail = async (ctx: V2CallContext, row: ProjectRow, body: Row): Promise<Row> => ({ ...body, summary: await withRail(ctx, row, asRecord(body.summary)) })
const cloudProject = async (ctx: V2CallContext, row: ProjectRow): Promise<CloudProject> => (await cloudOf(ctx)).project(row.id)
/** A list has no pages, and all in it may be waiting: each says for what, until when and what was said. */
const wholeList = (ctx: V2CallContext): { capTokens?: number } => ctx.v2.view === 'summary' ? { capTokens: RESPONSE_BUDGET.detailTarget } : {}
/** A Spec another computer has carries its decision state: why it can only be read here, and taking it over. */
function stateElsewhere(ctx: V2CallContext, ref: Ref, state: unknown, there: Elsewhere | null): Pick<ResultMeta, 'state'> {
  if (!there) return {}
  return { state: ctx.v2.state({ ...projectElsewhere(ref, statusFromSpecState(String(state ?? '')), there), versionFacts: { e: there.id, s: state ?? null } }) }
}

type Operation = { path: (args: Row) => string; method: 'POST' | 'PUT' | 'GET'; body: (args: Row) => unknown; /** `build`: the routes of building and delivering; they answer with their own shape. */ area?: 'build'; /** Anyone may ask, the agent of a mission included. */ open?: true }

/** The action `specrails_specs` adds for a card's Spec: it reads, or changes when `options.op` says how. `target` resolves the spec ref of a call. */
export function specRecordActions(target: Target) {
  const history = specHistoryOps(target), agreement = specAgreeOps(target, {
    spec: (ctx, ref, body, more, said) => view(ctx, ref, body, 'specs.summary.record_changed', more, said),
    chain: (ctx, row, chain, more, said) => result({ chain: chainRow(ctx, row, chain), ...more }, said),
  })
  const option = (args: Row, key: string): string => {
    const value = optionsOf(args)[key]
    if (typeof value !== 'string' || !value) throw new V2ToolError('invalid_input', `Pass options.${key}.`)
    return encodeURIComponent(value)
  }
  const value = (args: Row): unknown => 'value' in optionsOf(args) ? { value: optionsOf(args).value } : {}
  const operations: Record<string, Operation> = {
    edit: {
      path: () => 'intent', method: 'PUT',
      // `patch` beside options (like specs update) or inside them (like every other op): an edit with nothing in it
      // used to answer "updated" while nothing changed.
      body: args => {
        const patch = asRecord(args.patch ?? optionsOf(args).patch)
        if (!Object.keys(patch).length) throw new V2ToolError('invalid_input', 'edit changes nothing without patch: { title?, problem?, outcome?, criteria?, constraints?, outOfScope?, openQuestions?, decisions?, seeing?, careful?, later?, small?, keep?, drop? }.')
        return patch
      },
    },
    item: { path: () => 'intent/item', method: 'PUT', body: args => { const { op: _op, ...item } = optionsOf(args); return item } },
    accept: { path: () => 'accept', method: 'POST', body: args => Array.isArray(optionsOf(args).criteria) ? { ids: optionsOf(args).criteria } : {} },
    dismiss: { path: args => `marks/${option(args, 'mark')}/dismiss`, method: 'POST', body: () => ({}) },
    // A question the reader asked: the person answers it, or leaves it to the agent.
    answer_mark: { path: args => `marks/${option(args, 'mark')}/answer`, method: 'POST', body: args => optionsOf(args).delegated === true ? { delegated: true } : { answer: optionsOf(args).answer } },
    decide: { path: () => 'decisions', method: 'POST', body: args => ({ text: optionsOf(args).text, reason: optionsOf(args).reason, criteria: optionsOf(args).criteria, replaces: optionsOf(args).replaces, beforePublishing: optionsOf(args).beforePublishing }) },
    // What was left empty for them to give is in its place, or it is not after all.
    filled_in: { area: 'build', path: args => `decisions/${option(args, 'decision')}/filled-in`, method: 'PUT', body: args => ({ filledIn: optionsOf(args).filledIn !== false }) },
    amend: { path: () => 'amendments', method: 'POST', body: args => ({ change: optionsOf(args).change, criterionId: optionsOf(args).criterion, text: optionsOf(args).text, kind: optionsOf(args).kind, shown: optionsOf(args).shown, reason: optionsOf(args).reason, replaces: optionsOf(args).replaces }) },
    answer: { path: args => `amendments/${option(args, 'amendment')}/decide`, method: 'POST', body: args => ({ accept: optionsOf(args).accept }) },
    rule: { path: args => `rules/${option(args, 'rule')}`, method: 'PUT', body: value },
    // The repositories the Spec is built in, by name or id: the person corrects what the agent found, before the work starts.
    repositories: { path: () => 'repositories', method: 'PUT', body: args => ({ repositories: optionsOf(args).repositories }) },
    check: { path: () => 'check', method: 'POST', body: () => ({}) },
    auto_check: { path: () => 'auto-check', method: 'POST', body: () => ({}) },
    stop_auto_check: { path: () => 'auto-check/stop', method: 'POST', body: () => ({}) },
    save: { path: () => 'save', method: 'POST', body: () => ({}) },
    discard: { path: () => 'discard', method: 'POST', body: () => ({}) },
    restore: { path: () => 'restore', method: 'POST', body: () => ({}) },
    close: { path: () => 'close', method: 'POST', body: () => ({}) },
    state: { area: 'build', open: true, path: () => 'state', method: 'GET', body: () => undefined },
    start: { area: 'build', path: () => 'start', method: 'POST', body: args => ({ mode: optionsOf(args).mode, conversationId: optionsOf(args).conversation }) },
    verify: { area: 'build', path: () => 'verify', method: 'POST', body: args => ({ only: optionsOf(args).only, waitMs: optionsOf(args).waitMs }) },
    deliver: { area: 'build', path: () => 'deliver', method: 'POST', body: args => ({ byPerson: true, ...(optionsOf(args).accept === true ? { acceptOpenFindings: true } : {}), waitMs: optionsOf(args).waitMs }) },
    // The person's own stop: its agent is interrupted and what it did stays.
    stop: { area: 'build', path: () => 'stop-by-person', method: 'POST', body: () => ({}) },
    review: { area: 'build', path: () => 'review', method: 'POST', body: args => ({ waitMs: optionsOf(args).waitMs }) },
    take_back: { area: 'build', path: () => 'take-back', method: 'POST', body: args => ({ reason: optionsOf(args).reason }) },
    // What it waits for is there again: it is tried now, for every Spec that waits for the same.
    retry: { area: 'build', path: () => 'retry', method: 'POST', body: () => ({}) },
  }
  const projectRules = async (ctx: V2CallContext, args: Row, change: boolean): Promise<unknown> => {
    const row = ctx.v2.project(args)
    const body = change ? await api(ctx, 'PUT', `${base(row)}/spec-rules/${option(args, 'rule')}`, value(args)) : await api(ctx, 'GET', `${base(row)}/spec-rules`)
    return result({ rules: body.rules, changed: body.changed, defaults: body.defaults }, { summary: ctx.v2.t('specs.summary.rules', { project: row.name }) })
  }
  const read = async (ctx: V2CallContext, args: Row): Promise<unknown> => {
    if (args.ref === undefined) return projectRules(ctx, args, false)
    const { row, id, ref } = target(ctx, args)
    const [body, cloud] = await Promise.all([api(ctx, 'GET', `${base(row)}/tickets/${id}/record`).then(answer => onItsRail(ctx, row, answer)), cloudProject(ctx, row)])
    const shown = view(ctx, ref, body, 'specs.summary.record'), there = cloud.spec(id), progress = there ? progressLine(there) : {}
    // What it says may have been written on another computer, not in front of this person.
    return { ...shown, data: { ...shown.data, ...profileField(cloud.profile), ...(Object.keys(progress).length ? { progress } : {}) }, untrusted: untrusted(...shown.untrusted ?? [], ...cloudPointers(cloud, ...(progress.step ? ['/data/progress/step'] : []), '/data/record', '/data/summary/title', '/data/marks', '/state/hold/reason', '/state/offers/*/effect')), ...stateElsewhere(ctx, ref, asRecord(body.record).state, there) }
  }
  /** The Specs of the project that are being built with nobody present, one row each. Anyone may ask. */
  const rails = async (ctx: V2CallContext, args: Row): Promise<unknown> => {
    const row = ctx.v2.project(args)
    const [body, cloud] = await Promise.all([api(ctx, 'GET', `${base(row)}/spec-rails`), cloudProject(ctx, row)])
    const rows = rowsOf(body.rails).map(item => { const ref = formatRef('spec', item.id as number, row.slug); return { ...item, ref, status: statusFromRail(String(item.standing)), ...atRest(ctx, ref, item), ...elsewhereHold(ctx, cloud.spec(Number(item.id))) } })
    // While a spending limit of the project or the app is used up, no rail works: the app's own sentence says which.
    const limitSpent = typeof body.limitSpent === 'string' && body.limitSpent ? body.limitSpent : undefined
    return result({ rails: rows, capacity: body.capacity, ...(limitSpent ? { limitSpent } : {}), ...profileField(cloud.profile) }, { summary: counted(ctx, 'specs.summary.rails', row, rows.length), ...wholeList(ctx), ...(limitSpent ? { warnings: [limitSpent] } : {}), untrusted: untrusted('/data/rails/*/step/text', '/data/rails/*/wait/said', '/data/rails/*/last/detail', '/data/rails/*/stop/reason', ...cloudPointers(cloud, '/data/rails/*/title', '/data/rails/*/hold/reason')) })
  }
  /** What is over on the rails: chains and Specs built alone, completed or cancelled, the newest first. Anyone may ask. */
  const archivedRails = async (ctx: V2CallContext, args: Row): Promise<unknown> => {
    const row = ctx.v2.project(args), [body, cloud] = await Promise.all([api(ctx, 'GET', `${base(row)}/spec-rails/archived`), cloudProject(ctx, row)])
    const rows = Array.isArray(body.archived) ? body.archived as Row[] : []
    return result({ archived: rows.map(item => chainRow(ctx, row, item)), ...profileField(cloud.profile) }, { summary: counted(ctx, 'specs.summary.archived_rails', row, rows.length), untrusted: untrusted(...cloudPointers(cloud, '/data/archived/*/name', '/data/archived/*/members/*/title')) })
  }
  /** One summary per Spec of the project that has a record; with options.conversation, only the Spec that mission is about, with the plan (`plan`) that went from it to another one, and then the other Intents it is defining. Anyone may ask. */
  const summaries = async (ctx: V2CallContext, args: Row): Promise<unknown> => {
    const row = ctx.v2.project(args), cloud = await cloudProject(ctx, row)
    const conversation = optionsOf(args).conversation
    let rows: Row[]
    if (typeof conversation === 'string' && conversation) {
      const { summary, plan, beside } = await api(ctx, 'GET', `${base(row)}/conversations/${encodeURIComponent(conversation)}/spec`)
      rows = summary ? [{ ...asRecord(summary), ...(plan ? { plan } : {}) }, ...(Array.isArray(beside) ? beside as Row[] : [])] : []
    } else {
      const body = await api(ctx, 'GET', `${base(row)}/spec-records`)
      rows = Array.isArray(body.records) ? body.records as Row[] : []
    }
    return result({ records: rows.map(item => ({ ...item, ref: formatRef('spec', item.id as number, row.slug), ...elsewhereHold(ctx, cloud.spec(Number(item.id))) })), ...profileField(cloud.profile) }, { summary: counted(ctx, 'specs.summary.records', row, rows.length), untrusted: untrusted(...cloudPointers(cloud, '/data/records/*/title', '/data/records/*/plan/name', '/data/records/*/hold/reason')) })
  }
  // Chains: several saved Specs in order, launched at once and built one after another on one branch.
  /** `options.specs` as numbers: a spec ref (`spec:proj/7`, `#7`) or the number itself. */
  const specNumbers = (ctx: V2CallContext, args: Row): number[] | undefined => {
    const listed = optionsOf(args).specs
    if (listed === undefined) return undefined
    if (!Array.isArray(listed)) throw new V2ToolError('invalid_input', 'options.specs is the list of Specs, in the order they are built.')
    return listed.map(item => typeof item === 'number' ? item : target(ctx, { ...args, ref: item }).id)
  }
  const chainRow = (ctx: V2CallContext, row: ProjectRow, chain: Row): Row => ({ ...chain, members: rowsOf(chain.members).map(member => { const ref = formatRef('spec', member.id as number, row.slug); return { ...member, ref, ...atRest(ctx, ref, member) } }) })
  /** Every chain of the project, or with options.conversation the one that mission planned. Anyone may ask. */
  const chains = async (ctx: V2CallContext, args: Row): Promise<unknown> => {
    const row = ctx.v2.project(args)
    const conversation = optionsOf(args).conversation
    const rows = typeof conversation === 'string' && conversation
      ? [(await api(ctx, 'GET', `${base(row)}/conversations/${encodeURIComponent(conversation)}/plan`)).chain].filter(Boolean) as Row[]
      : ((await api(ctx, 'GET', `${base(row)}/spec-chains`)).chains as Row[] | undefined) ?? []
    const cloud = await (await cloudOf(ctx)).project(row.id, conversation ? undefined : rows)
    // A chain another computer has can only be taken over: its row carries that decision.
    const stateOf = (chain: Row): Row => {
      const there = cloud.chain(String(chain.id)), intent = asRecord(chain.intent), current = rowsOf(chain.members).find(({ id }) => id === chain.current)
      if (!there && chain.standing === 'done' && (chain.members as Row[]).some(member => member.state === 'delivered')) return { state: ctx.v2.state({ ...projectFinished(row.slug, chain as unknown as Parameters<typeof projectFinished>[1], String(chain.doneAt ?? '')), versionFacts: { d: chain.doneAt } }) }
      const rest = current && projectAtRest(formatRef('spec', current.id as number, row.slug), current)
      // What the Spec it is on waits for, it waits for.
      if (!there && rest) return { state: ctx.v2.state(rest) }
      // A plan that waits for the person's yes carries it.
      if (!there) return intent.version ? { state: ctx.v2.state({ status: 'waiting', ...projectPlan(row.slug, { id: String(chain.id), intent, lapsed: chain.lapsed as Parameters<typeof projectPlan>[1]['lapsed'] }, asRecord(chain.autoCheck).state === 'running'), versionFacts: { i: intent.version, l: asRecord(chain.lapsed).at ?? null } }) } : {}
      return { state: ctx.v2.state({ ...projectElsewhere(formatRef('chain', String(chain.id), row.slug), statusFromChain(String(chain.standing ?? '')), there, null), versionFacts: { e: there.id } }) }
    }
    const markOf = scheduledMarks(ctx.desktopDb)
    /** One that is ready is launched, or left for an hour. */
    const hourOf = (chain: Row): Row => {
      const ref = formatRef('chain', String(chain.id), row.slug), mark = markOf(row.id, { chain: String(chain.id) }), own = stateOf(chain)
      const isReady = !Object.keys(own).length && chain.standing === 'ready'
      const launch = { id: 'chain.launch', labelKey: 'core.offer.chain.launch', call: { tool: 'specrails_specs', args: { action: 'record', project: row.slug, options: { op: 'launch_chain', chain: chain.id } } } }
      return { ...own, ...(mark ? { scheduled: listName(mark, wordsNow(ctx.v2.t, ctx.v2.lang)) } : {}), ...(isReady ? { state: ctx.v2.state(withHour(ref, { status: statusFromChain('ready'), offers: [launch], versionFacts: { s: 'ready' } }, mark)) } : {}) }
    }
    return result({ chains: rows.map(chain => ({ ...chainRow(ctx, row, chain), ...hourOf(chain) })), ...profileField(cloud.profile) }, { summary: counted(ctx, 'specs.summary.chains', row, rows.length), ...wholeList(ctx), untrusted: untrusted('/data/chains/*/members/*/wait/said', '/data/chains/*/members/*/stop/reason', ...cloudPointers(cloud, '/data/chains/*/name', '/data/chains/*/members/*/title', '/data/chains/*/state/hold/reason', '/data/chains/*/state/offers/*/effect')) })
  }
  /** What the person does to a chain: put one together or change it, launch it, hold it, dissolve it. */
  const chainChange = async (ctx: V2CallContext, args: Row, name: string): Promise<unknown> => {
    personOnly(ctx, name)
    const row = ctx.v2.project(args), options = optionsOf(args)
    const id = typeof options.chain === 'string' && options.chain ? encodeURIComponent(options.chain) : undefined
    if (name !== 'chain' && !id) throw new V2ToolError('invalid_input', 'Pass options.chain: the id of the chain (K1…).')
    const specs = specNumbers(ctx, args)
    const sent = { ...(options.name !== undefined ? { name: options.name } : {}), ...(specs ? { specs } : {}), ...(options.engine !== undefined ? { engine: options.engine } : {}) }
    if (name === 'discard_chain') {
      const answer = await api(ctx, 'POST', `${base(row)}/spec-chains/${id}/discard`)
      const discarded = Array.isArray(answer.discarded) ? answer.discarded.map(Number) : []
      return result({ discarded: true, chain: options.chain, specs: discarded }, { summary: ctx.v2.t('specs.summary.chain_discarded', { chain: String(options.chain), count: String(discarded.length) }) })
    }
    if (name === 'dissolve_chain') {
      await api(ctx, 'DELETE', `${base(row)}/spec-chains/${id}`)
      return result({ dissolved: true, chain: options.chain }, { summary: ctx.v2.t('specs.summary.chain_dissolved', { chain: String(options.chain) }) })
    }
    const had = name === 'launch_chain' ? leavesList(ctx, row, { chain: String(options.chain) }) : {}
    const body = name === 'launch_chain' ? await api(ctx, 'POST', `${base(row)}/spec-chains/${id}/launch`, { ...(options.rules !== undefined ? { rules: options.rules } : {}), ...(options.engine !== undefined ? { engine: options.engine } : {}) })
      : name === 'auto_check_chain' || name === 'stop_auto_check_chain' ? await api(ctx, 'POST', `${base(row)}/spec-chains/${id}/auto-check${name === 'auto_check_chain' ? '' : '/stop'}`)
      : name === 'hold_chain' ? await api(ctx, 'POST', `${base(row)}/spec-chains/${id}/hold`)
      : id ? await api(ctx, 'PUT', `${base(row)}/spec-chains/${id}`, sent)
      : await api(ctx, 'POST', `${base(row)}/spec-chains`, { ...sent, ...(typeof options.conversation === 'string' && options.conversation ? { conversationId: options.conversation } : {}) })
    const chain = chainRow(ctx, row, asRecord(body.chain)), waiting = name === 'launch_chain' ? await leftOut(ctx, `${base(row)}/spec-chains/${id}/commands`) : []
    return result({ chain, ...had, ...(waiting.length ? { notAccepted: waiting } : {}) }, { ...leftWaiting(ctx, waiting), summary: ctx.v2.t('specs.summary.chain', { chain: String(chain.name ?? chain.id), done: String(chain.done ?? 0), total: String(chain.total ?? 0) }) })
  }
  /** Launched by hand before its hour: the list it was in and is no longer. */
  const leavesList = (ctx: V2CallContext, row: ProjectRow, what: { spec: number } | { chain: string }): Row => { const mark = scheduledMarks(ctx.desktopDb)(row.id, what); return mark ? { leftSchedule: markLine(mark, ctx.v2.t, ctx.v2.lang) } : {} }
  const CHAIN_OPS = ['chain', 'auto_check_chain', 'stop_auto_check_chain', 'launch_chain', 'hold_chain', 'dissolve_chain', 'discard_chain']
  /** The commands of a Spec (ref) or a chain (options.chain) that were written elsewhere: where they are read from and accepted. */
  const commandsTarget = (ctx: V2CallContext, args: Row): { path: string; about: Row; name: string } => { const { path, ...about } = mergeTarget(ctx, args); return { path: path.replace(/\/merge$/, '/commands'), ...about } }
  /** commands: which wait to be accepted on this computer (anyone may ask). accept_commands: the person accepts those they were shown, by their hash. */
  const commandsOp = async (ctx: V2CallContext, args: Row, name: 'commands' | 'accept_commands'): Promise<unknown> => {
    const { path, about } = commandsTarget(ctx, args)
    if (name === 'accept_commands') acceptingHere(ctx)
    const answer = name === 'accept_commands' ? (await api(ctx, 'POST', `${path}/accept`, { commands: hashesOf(args) })).commands : await commandsAt(ctx, path)
    const commands = Array.isArray(answer) ? answer : []
    return result({ ...about, commands }, { summary: ctx.v2.t(commands.length ? 'specs.summary.commands' : 'specs.summary.commands_none', { count: String(commands.length) }), untrusted: untrusted('/data/commands') })
  }
  const hashesOf = (args: Row): string[] => {
    const { commands } = optionsOf(args)
    if (!Array.isArray(commands) || !commands.length) throw new V2ToolError('invalid_input', 'Pass options.commands: the hash of each command the person accepts, as op commands lists them.')
    return commands.map(String)
  }
  /** The person's yes names every command that would run, whole, and goes stale when one of them is another one now. */
  const acceptPreview = async (ctx: V2CallContext, args: Row): Promise<PreviewInput> => {
    acceptingHere(ctx)
    const { path, name } = commandsTarget(ctx, args), hashes = hashesOf(args), asked = (await commandsAt(ctx, path)).filter(command => hashes.includes(String(command.hash)))
    if (new Set(asked.map(command => command.hash)).size !== new Set(hashes).size) throw new V2ToolError('stale', ctx.v2.t('settings.error.checks_changed'))
    return { effect: ctx.v2.t('specs.confirm.accept_commands', { target: name, commands: commandLines(asked) }), refs: typeof args.ref === 'string' ? [args.ref] : [], version: `c${shortHash(asked)}` }
  }
  /** What a Spec (ref) or a chain (options.chain) delivered, and merging it: where the merge is read from and done. */
  const mergeTarget = (ctx: V2CallContext, args: Row): { path: string; about: Row; name: string } => {
    const chain = optionsOf(args).chain
    if (typeof chain === 'string' && chain) { const row = ctx.v2.project(args); return { path: `${base(row)}/spec-chains/${encodeURIComponent(chain)}/merge`, about: { chain }, name: chain } }
    const { row, id, ref } = target(ctx, args)
    return { path: `${base(row)}/tickets/${id}/build/merge`, about: { ref }, name: ref }
  }
  /** What in a delivery only the person can give and is still empty, said beside the merge: it is theirs to fill in before anybody else sees it. */
  const emptyIn = (ctx: V2CallContext, merge: Row): string => {
    const empty = Array.isArray(merge.toFillIn) ? merge.toFillIn as Row[] : []
    return empty.length ? ` ${ctx.v2.t('specs.summary.to_fill_in')} ${empty.map(({ id, text }) => `${String(id)} ${String(text)}`).join(' ')}` : ''
  }
  /** What of a delivery is not in yet: its pull requests, and what stayed on a branch of this computer. */
  const stillOut = (merge: Row): { prs: Row[]; branches: Row[] } => {
    const out = (value: unknown): Row[] => (Array.isArray(value) ? value as Row[] : []).filter(({ state }) => state !== 'merged')
    return { prs: out(merge.pullRequests), branches: out(merge.branches) }
  }
  /** The pull request of no repository of the project that holds it all back, said by its address. */
  const foreignIn = (ctx: V2CallContext, merge: Row): string | undefined => {
    const foreign = merge.reason === 'foreign' && (Array.isArray(merge.pullRequests) ? merge.pullRequests as Row[] : []).find(pr => pr.state === 'foreign')
    return foreign ? ctx.v2.t('core.refused.foreign_pull_request', { url: addressOf(foreign.url) }) : undefined
  }
  /**
   * merge_state: whether it can be merged now, read from GitHub, or from Git where there is no remote (anyone may
   * ask). merge: the person merges it; Specrails merges each pull request at the head whose checks it read, and each
   * branch as it was delivered, and closes the Specs that are then in.
   */
  const mergeOp = async (ctx: V2CallContext, args: Row, name: 'merge' | 'merge_state'): Promise<unknown> => {
    if (name === 'merge') personOnly(ctx)
    const { path, about, name: shown } = mergeTarget(ctx, args)
    const body = name === 'merge' ? await api(ctx, 'POST', path, {}) : await api(ctx, 'GET', path)
    const merge = asRecord(body.merge)
    if (name === 'merge_state') {
      const foreign = foreignIn(ctx, merge)
      if (foreign) return result({ ...about, merge }, { summary: foreign })
      const summary = ctx.v2.t('specs.summary.merge_state', { target: shown, state: mergeWords(ctx.v2.t, merge) }) + emptyIn(ctx, merge)
      if (!merge.elsewhere) return result({ ...about, merge }, { summary })
      return result({ ...about, merge }, { summary: `${summary} ${ctx.v2.t('core.refused.delivered_elsewhere', { computer: inLine(String(merge.elsewhere), 80) })}`, untrusted: untrusted('/data/merge/elsewhere') })
    }
    const merged = Array.isArray(body.merged) ? body.merged.map(String) : [], closed = Array.isArray(body.closed) ? body.closed : []
    const branches = (Array.isArray(merge.branches) ? merge.branches as Row[] : []).filter(({ branch }) => merged.includes(String(branch)))
    // Where there is no remote no pull request went in: the branch did, here.
    const summary = branches.length && branches.length === merged.length
      ? ctx.v2.t('specs.summary.merged_here', { target: shown, branches: [...new Set(merged)].join(', '), base: [...new Set(branches.map(({ base: into }) => String(into)))].join(', '), closed: String(closed.length) })
      : ctx.v2.t('specs.summary.merged', { target: shown, merged: String(merged.length), closed: String(closed.length) })
    return result({ ...about, merge, merged, queued: body.queued, closed }, { summary })
  }
  /** resolve: the person asks the agent of the Spec (or of the chain's last Spec) to put right what holds the merge back. */
  const resolveOp = async (ctx: V2CallContext, args: Row): Promise<unknown> => {
    personOnly(ctx)
    const { path, about, name: shown } = mergeTarget(ctx, args)
    const merge = asRecord((await api(ctx, 'POST', path.replace(/\/merge$/, '/resolve'), {})).merge)
    return result({ ...about, merge }, { summary: ctx.v2.t('specs.summary.resolve', { target: shown, reason: holdsMerge(ctx.v2.t, merge) }) })
  }
  /** open_pr: the person has the pull request of a delivery opened, when it could not be: that step only. */
  const openPullRequest = async (ctx: V2CallContext, args: Row): Promise<unknown> => {
    personOnly(ctx)
    const { path, about, name: shown } = mergeTarget(ctx, args)
    const merge = asRecord((await api(ctx, 'POST', path.replace(/\/merge$/, '/pull-request'), {})).merge)
    const urls = (Array.isArray(merge.pullRequests) ? merge.pullRequests as Row[] : []).map(({ url }) => String(url)).join(', ')
    return result({ ...about, merge }, { summary: merge.reason === 'not-opened' || !urls ? ctx.v2.t('specs.summary.merge_state', { target: shown, state: mergeWords(ctx.v2.t, merge) }) : ctx.v2.t('specs.summary.opened_pr', { target: shown, prs: urls }) })
  }
  /** The person's confirmation: of a merge it names what goes in, and goes stale when a head moves; of commands, each one. */
  const confirmation = async (ctx: V2CallContext, args: Row): Promise<PreviewInput> => {
    if (String(optionsOf(args).op ?? '') === 'accept_commands') return acceptPreview(ctx, args)
    if (String(optionsOf(args).op ?? '') !== 'merge') return { version: `a${shortHash(bindingArgs(args))}`, refs: typeof args.ref === 'string' ? [args.ref] : [] }
    const { path, name } = mergeTarget(ctx, args)
    const merge = asRecord((await api(ctx, 'GET', path)).merge)
    if (merge.elsewhere) throw deliveredElsewhere(String(merge.elsewhere))
    // Nobody is asked for a yes to what would not go in.
    const foreign = foreignIn(ctx, merge)
    if (foreign) throw new V2ToolError('conflict', foreign, { backendCode: 'foreign-pull-request' })
    if (merge.state !== 'ready') throw new V2ToolError('conflict', ctx.v2.t('specs.summary.merge_state', { target: name, state: mergeWords(ctx.v2.t, merge) }), { backendCode: 'not-mergeable' })
    const { prs, branches } = stillOut(merge), named = [...new Set(branches.map(({ branch }) => String(branch)))]
    const base = [...new Set([...prs, ...branches].map(item => String(item.base ?? 'main')))].join(', ') || 'main'
    return {
      effect: (branches.length && !prs.length ? ctx.v2.t('specs.confirm.merge_delivery_here', { target: name, branches: named.join(', '), base })
        : ctx.v2.t('specs.confirm.merge_delivery', { target: name, prs: [...prs.map(pr => String(pr.url)), ...named].join(', ') || '-', base })) + emptyIn(ctx, merge),
      refs: typeof args.ref === 'string' ? [args.ref] : [],
      version: `m${shortHash([...prs.map(pr => [pr.url, pr.headSha]), ...branches.map(({ repositoryId, branch, headSha }) => [repositoryId, branch, headSha])])}`,
    }
  }
  const change = async (ctx: V2CallContext, args: Row): Promise<unknown> => {
    const name = String(optionsOf(args).op ?? ''), ofHistory = historyOp(args), ofAgreement = agreeOp(args)
    if (ofHistory) return history.handler(ctx, args, ofHistory)
    if (ofAgreement) return agreement.handler(ctx, args, ofAgreement)
    if (name === 'rails') return rails(ctx, args)
    if (name === 'archived_rails') return archivedRails(ctx, args)
    if (name === 'summaries') return summaries(ctx, args)
    if (name === 'chains') return chains(ctx, args)
    if (CHAIN_OPS.includes(name)) return chainChange(ctx, args, name)
    if (name === 'merge' || name === 'merge_state') return mergeOp(ctx, args, name)
    if (name === 'commands' || name === 'accept_commands') return commandsOp(ctx, args, name)
    if (name === 'resolve') return resolveOp(ctx, args)
    if (name === 'open_pr') return openPullRequest(ctx, args)
    const operation = operations[name]
    if (!operation) throw new V2ToolError('invalid_input', `options.op is one of ${[...Object.keys(operations), ...AGREE_OPS, 'rails', 'archived_rails', 'summaries', 'chains', ...CHAIN_OPS, 'merge_state', 'merge', 'resolve', 'open_pr', 'commands', 'accept_commands', ...HISTORY_OPS].join(', ')}.`)
    if (!operation.open) personOnly(ctx, name)
    if (args.ref === undefined) {
      if (name !== 'rule') throw new V2ToolError('invalid_input', 'Without a spec ref only op rule applies: it changes the project\'s own rule.')
      return projectRules(ctx, args, true)
    }
    const { row, id, ref } = target(ctx, args)
    if (operation.area === 'build') {
      const had = name === 'start' ? leavesList(ctx, row, { spec: id }) : {}
      const body = await api(ctx, operation.method, `${base(row)}/tickets/${id}/build/${operation.path(args)}`, operation.body(args))
      const there = operation.method === 'GET' ? (await cloudProject(ctx, row)).spec(id) : null, waiting = name === 'start' ? await leftOut(ctx, `${base(row)}/tickets/${id}/build/commands`) : []
      if (name === 'retry') return result({ ref, ...body }, { summary: ctx.v2.t('specs.summary.retrying'), refs: { spec: ref } })
      const summary = asRecord(body.summary), own = !there && summary.state ? { state: ctx.v2.state(withHour(ref, projectSpec(ref, { ...summary, standing: body.standing, wait: body.wait, undoable: body.undoable === true || !!body.kept }), scheduledMarks(ctx.desktopDb)(row.id, { spec: id }))) } : {}
      const brief = isBrief(ctx)
      return result({ ref, ...body, ...had, ...(brief && body.record ? { record: cardOf(asRecord(body.record)) } : {}), ...(waiting.length ? { notAccepted: waiting } : {}) }, { ...(brief ? { capTokens: RESPONSE_BUDGET.detailTarget } : {}), ...leftWaiting(ctx, waiting), ...own, ...stateElsewhere(ctx, ref, asRecord(body.record).state, there), ...(operation.method === 'GET' ? { untrusted: untrusted('/data/wait/said', '/data/usage/wait/said', '/data/supervisor/last/detail', '/data/supervisor/log/*/detail', '/data/record/stop/reason', ...(there ? ['/state/hold/reason', '/state/offers/*/effect', '/data/usage/step/text'] : [])) } : {}), summary: operation.method === 'GET' ? ctx.v2.t('specs.summary.record', { ref, criteria: String(asRecord(asRecord(body.summary).criteria).total ?? asRecord(asRecord(asRecord(body.record).criteria)).length ?? 0) }) : becameOf(ctx, ref, name, body), refs: { spec: ref } })
    }
    if (name === 'save') return save(ctx, row, id, ref)
    const body = await onItsRail(ctx, row, await api(ctx, operation.method, `${base(row)}/tickets/${id}/record/${operation.path(args)}`, operation.body(args)))
    return view(ctx, ref, body, 'specs.summary.record_changed', {}, { summary: becameOf(ctx, ref, name, body) })
  }
  /**
   * Saving runs the fresh reader first. When it leaves marks, the refusal says so in the person's words
   * and names them, as the app does (a phone shows this text as it is).
   */
  const save = async (ctx: V2CallContext, row: ProjectRow, id: number, ref: Ref): Promise<unknown> => {
    try {
      const body = await api(ctx, 'POST', `${base(row)}/tickets/${id}/record/save`, {})
      return view(ctx, ref, body, 'specs.summary.record_changed', {}, { summary: becameOf(ctx, ref, 'save', body) })
    } catch (error) {
      if (!(error instanceof V2ToolError) || isOwnershipRefusal(error)) throw error
      const state = await api(ctx, 'GET', `${base(row)}/tickets/${id}/build/state`).catch(() => null)
      const marks = (Array.isArray(asRecord(state?.record).marks) ? asRecord(state?.record).marks as unknown[] : []).map(asRecord).filter(mark => mark.state === 'open').map(mark => String(mark.id))
      if (!marks.length) throw error
      const words = ctx.v2.t(marks.length === 1 ? 'specs.refused.reader_marks_one' : 'specs.refused.reader_marks_other', { count: String(marks.length) })
      throw new V2ToolError(error.code, `${words} (${marks.join(', ')})`, error.extra)
    }
  }
  return {
    record: {
      tier: (args: Row) => { const ofAgreement = agreeOp(args); return ofAgreement ? agreeTier(ofAgreement) : optionsOf(args).op === undefined || ['state', 'rails', 'archived_rails', 'summaries', 'chains', 'merge_state', 'commands', 'history'].includes(String(optionsOf(args).op)) ? 'read' as const : ['rule', 'take_back', 'merge', 'discard_chain', 'forget_version', 'clear_history'].includes(String(optionsOf(args).op)) ? 'destructive' as const
        : ['start', 'verify', 'deliver', 'review', 'retry', 'check', 'auto_check', 'auto_check_chain', 'save', 'launch_chain', 'resolve'].includes(String(optionsOf(args).op)) ? 'ai-spawn' as const : 'write' as const },
      // Merging cannot be undone from here: always the person's confirmation, naming the pull requests.
      // Commands that somebody wrote elsewhere run on this computer once they are accepted: the person reads them first.
      confirm: (args: Row) => { const ofHistory = historyOp(args), ofAgreement = agreeOp(args); return ofHistory ? historyConfirm(ofHistory) : ofAgreement ? agreeConfirm(ofAgreement) : optionsOf(args).op === 'merge' ? 'irreversible' as const : optionsOf(args).op === 'accept_commands' ? 'risky' as const : null },
      preview: (ctx: V2CallContext, args: Row): Promise<PreviewInput> => { const ofHistory = historyOp(args), ofAgreement = agreeOp(args); return ofAgreement && agreeConfirm(ofAgreement) ? agreement.preview(ctx, args, ofAgreement) : ofHistory && ofHistory !== 'history' ? history.preview(ctx, args, ofHistory) : confirmation(ctx, args) },
      handler: (ctx: V2CallContext, args: Row): Promise<unknown> => optionsOf(args).op === undefined ? read(ctx, args) : change(ctx, args),
      doc: 'The Spec of a card (ref), as its card has it (view detail: all of it): state (intent|saved|building|stopped|delivered|closed|discarded), criteria (C1…, checkable or for the person to judge), open questions, reader marks (M1…), decisions (D1…), amendments (A1…), proofs, review findings (R1…), the rules in force, and summary.missing (what an Intent lacks before it can be saved) and summary.intent (how its card stands: stage incomplete|checking|failed|asks|unread|ready, asks: its questions nobody has touched, small, version). persisted false: a card from before criteria, read as an Intent. Without ref: the rules every Spec of the project starts with. '
        + 'To change it pass options.op; changes are the person\'s, and the agent of a mission cannot make them here. edit (an Intent before it is saved; patch: title, problem, outcome, criteria [{id?, text, kind: checkable|judgement, shown?: how it will be shown to them}], constraints, outOfScope, repositoryIds, openQuestions [{question, options?: [{text, recommended?: true, careful?, criteria?}], changes?: an example of what the answer changes, answer?, delegated?}], decisions [{id?, text, reason, otherwise?: {text, criteria?}}], seeing: how they will see it, careful [...], later [...]: what comes after it, a line each, small: true for a small change; each list is the whole list, or only what changes with keep: true, and what goes in drop [ids, or the text of a question]); item (one part of an Intent, the rest untouched: options.criterion C1 with text, kind and/or shown, or remove true; options.text alone adds a criterion; options.question <position from 0> with option <position from 0>, answer, delegated true or open true, and with asked, the question as it was shown, and chosen, the words of that option: changed-since when they are others by now; options.decision D1 with turn true for the other way it offers, instead <text>, or back true; options.small true|false); accept (options.criteria [C1…], or all); dismiss (options.mark M1: "it is fine as it is"); answer_mark (a mark that is a question: options.mark M1 with options.answer, or delegated true to leave it to the agent; it becomes an open question, settled); check (Auto Check: a reader who sees only the Intent marks what cannot be observed, what no criterion covers and what it would have to guess; after the first time it reads only what changed); auto_check (the person has all of it settled for them, up to the save: criteria accepted, the recommended answers and the reader\'s suggestions taken as written, what whoever builds it can answer left to them, and what changed read once more; what only the person can answer stays for them, and it ends needs-you; it answers at once and goes on by itself: record.autoCheck says the reading it is on (pass, maxPasses), then state saved|needs-you|stopped|failed with its reason and every change it made; specrails_wait with for changed tells when; an edit stops it), stop_auto_check (what it settled stays); save (the Intent becomes a Spec once every criterion is accepted, every question settled and no mark left open; it reads first what was not read. One yes to all of it: agree); repositories (options.repositories: the names of the repositories the work changes, in a project with several; the agent finds them while defining it, the person corrects them until the work starts); decide (options.text, options.reason, options.criteria; options.replaces [D1…]: the decisions that no longer hold, kept as replaced, so that the Spec never says two opposite things; options.beforePublishing true: something of the real world that only the person can give is left empty); filled_in (options.decision D1: what it left empty is in its place now, summary.toFillIn counts what is not; options.filledIn false when it is not after all); amend a saved Spec (options.change added|changed|retired, options.criterion, options.text, options.kind, options.shown, options.reason, options.replaces); answer an amendment an agent asked for (options.amendment A1, options.accept); rule (options.rule machine|keepTheBar|budget|personOnly|noProgress|specrailsFailure, options.value, omit it for the default; without ref it changes the project\'s rule). Building and delivering: state (anyone: the Spec, its checkout, the last verification, what stands between it and a delivery and, while it waits for their word, seeAt: where it can be seen running; before it is built, noCommits: its repositories with no commit, where nothing can be built until there is one: specrails_integrations(git_initial_commit)); start (options.mode live|alone, options.conversation: the Spec gets its checkout and is built, with the person present or alone; alone is refused with budget_exceeded while a spending limit is used up, error.budget.action says what the person can do); verify (options.only [criterion or check key]; a long one answers running: ask again); deliver (the gate: every criterion proved, verification, an independent review, then the commit, the push and a draft pull request written from the Spec, or with no remote the commit on its branch; it answers delivered, or the step it stopped at and why; what whoever uses it would suffer blocks it (a finding with harm: money|twice|lost|shown|stuck|invented), and what takes a minute (quick) is put right first; options.accept true is the person saying it goes out with findings that still block, when the reviews ran out); review (a new full review); stop (its build, live or alone: the agent is interrupted, what it did stays and start goes on from there); retry (one built alone that is at rest, once what it waits for is back, as when they have signed in: it and every Spec that waits for the same try again within 15 seconds; specrails_inbox(open) says what to type to sign in); take_back (options.reason: closes the pull request and leaves the Spec stopped); discard (the Spec is dropped, its work stays where it is), restore (a discarded Spec is taken up again) and close (a delivered Spec is over; one whose pull requests are merged, or whose branch is in, closes by itself). Without ref, op summaries (anyone): one summary per Spec (state, mode, its mission, criteria counts, amendments pending, the stop, the delivery; options.conversation: only that mission\'s Spec); op rails (anyone): the Specs being built alone, one row each with standing (stopped|working|delivering|queued|paused-quota|paused-network|paused-provider|paused-signin|paused-engine|paused-limit|watching-ci|delivered; at rest, hold says what it waits for, since when, and when it tries again by itself; paused-limit: a spending limit of the project or the app is used up, data.limitSpent says which), the rule that stopped it, the step of its plan, time worked, spend, its limits (total: with what the person\'s other computers did in it) and the last thing the supervisor did; op archived_rails (anyone): what is over on the rails, the newest first, chains and single Specs alike (kind chain|spec, outcome completed|cancelled, at, done of total, prUrl, merged when it is known to be, and its Specs). Writing in the conversation of a Spec that is built alone makes it live; it goes back to its rail by itself half an hour after the last word there, or at once with start and mode alone. Chains (several saved Specs built one after another on one branch, ending in one pull request where there is a remote; each starts when the one before it is delivered and its checks pass; one that stops holds the rest), all without ref: op chains (anyone: every chain with its Specs, how far it is and its standing plan|ready|working|checks|stopped|held|done; options.conversation: the chain that mission planned); chain (options.name, options.specs [refs in order], options.engine {provider, model?, effort?}; with options.chain K1 it changes that one, and specs is its whole order); auto_check_chain (options.chain: auto_check on every Intent of the plan, one after another; one that needs the person is left and it goes on; it answers at once: chain.autoCheck has state running|done|stopped|failed, current, done of total and left, the Specs still an Intent, and the autoCheck of each member what was settled; it never launches the chain; refused while a spending limit is used up), stop_auto_check_chain; launch_chain (options.chain, options.rules {rule: value} set on every Spec not started; refused with budget_exceeded while a spending limit is used up); hold_chain (no further Spec starts; a chain whose pull request was closed without being merged is held this way, and launch_chain builds its stopped Specs again to a new pull request); dissolve_chain (the Specs stay); discard_chain (gives the chain up: its Specs not closed are discarded, their work stays on its branch, and the chain is gone; refused while one is being built); merge_state (read; a delivered Spec by ref, or options.chain once every Spec of it finished: state ready|waiting|merged|none, reason ready|checks-pending|checks-failing|conflict|needs-review|behind|blocked|checking|closed|unknown|not-delivered|no-pull-request|in-chain|chain-not-done|not-opened (it is on its remote, and its pull request could not be opened: unopened has each branch and why, no-tool|signed-out|refused with what GitHub said), and each pull request; and branches, what stayed on a branch of this computer because its repository has no remote, each with the branch it goes into, reason conflict|undelivered (it has commits made after the delivery)|uncommitted|busy|gone|unknown, the files, and the command to merge it by hand; and toFillIn, what is still empty for the person to give before it is published, which holds nothing back); merge (the person merges it once merge_state is ready: each pull request at the head whose checks passed, a draft made ready first, by merge commit where the repository allows; each branch as it was delivered, on this computer, publishing nothing and touching nothing they have not committed; the Specs then fully in are closed; always confirmed); resolve (the person asks the agent of the Spec, or of the last Spec of a chain, to put right what merge_state says holds it back when that is conflict, checks-failing or behind: one turn in its own conversation, the press being the yes to deliver again; merge_state then has resolving until the pull request, or the delivery on its branch, moves on); open_pr (when merge_state says not-opened: the person has that pull request opened, only that, with nothing built, verified or reviewed again; one they opened by hand is taken; it answers merge as it stands then). Commands that were written on another computer, or checks from a phone, do not run here until the person accepts them, and a launch goes on without them (its answer lists them in notAccepted): commands (read; ref or options.chain: each with its hash, kind verification|setup|proof, the criterion it proves and who wrote it), accept_commands (options.commands [hash…]: the person accepts the ones they were shown, before launching; always confirmed, never from a phone). '
        + HISTORY_DOC
        + AGREE_DOC
        + 'Values: budget (the time and spend limit) {minutes, spendUsd} with null for no limit; noProgress {warnAt, stopAt} or null; machine {strict, allow[]}; personOnly {provided[]}; specrailsFailure {retries}; keepTheBar boolean. In a cloud profile, a Spec or a chain that another of the person\'s computers is building is only read here: its state says so (hold elsewhere), progress how it goes there, and it offers taking it over (specrails_projects(profiles), op take_over); every change of it here is refused, and what that computer lets be decided from this one goes with op order of that same action.',
    },
  }
}
