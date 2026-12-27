import type { CloudErrorCode, CloudView, ComputerView, MissionAsk, OrderRequest, OrderView, SentThere } from '../../../modules/cloud-profiles/domain/contract'
import { whyNotAsked } from '../../../modules/cloud-profiles/domain/asking'
import { ORDER_KINDS, ORDER_LIMITS, isLaunch, lifeOf, type OrderKind } from '../../../modules/cloud-profiles/domain/orders'
import type { ProjectRow } from '../../../desktop-db'
import { apiCall } from '../../tools/types'
import { shortHash } from '../core/canonical'
import { cloudFrom, cloudName, goneSince, holdKey, holdParams, inLine, minute, type Elsewhere } from '../core/cloud'
import { PreviewOutdated, V2ToolError, result } from '../core/envelope'
import { clockText, hasMessage, type Translate } from '../core/lang'
import { formatRef, type Ref } from '../core/refs'
import type { PreviewInput, V2CallContext } from '../core/registry'
import { asRecord, clip, type Row } from '../core/text'
import { neutralize, untrusted } from '../core/untrusted'
import { optionsOf } from '../core/views'

/**
 * What the person asks of another of their computers, over `/api/cloud/orders`. Nothing is asked without their own yes, in a
 * dialog that says all of it: a message whole, each finding that is let through, each change of the criteria. What says that
 * they were looking at what is there (`seen`) is read here from what that computer published, and never taken from the call.
 */

/** What `specrails_projects(profiles)` lends: its routes, its refusals and how it finds what a call names. */
export interface CloudTools {
  call(options: Row, args?: Row): { tool: string; args: Row }
  send(ctx: V2CallContext, method: 'GET' | 'POST', at: string, body?: Row, timeoutMs?: number): Promise<{ cloud: CloudView } & Row>
  signedIn(ctx: V2CallContext): Promise<CloudView>
  no(ctx: V2CallContext, code: CloudErrorCode): unknown
  computer(ctx: V2CallContext, all: readonly ComputerView[], value: unknown): ComputerView
  titled(name: string, title: string | undefined): string
  quoted(text: string): string
}
type Args = Record<string, unknown>
interface Asking { request: OrderRequest; computer: ComputerView; ref: Ref; what: string; /** What the person has to know besides, before they agree. */ says: string[]; /** Their yes is for this, and for nothing else. */ version: string }

/** That computer looks at what is asked of it, does it and answers. */
const THERE_TIMEOUT_MS = 150_000
/** Fewer than what the window shows at once, unless they ask for the detail. */
const PAGE_DEFAULT = 20
const text = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.map(asRecord) : []
const enc = encodeURIComponent
const refKinds = (kind: OrderKind): Array<'spec' | 'chain' | 'mission'> => kind === 'check' ? ['spec', 'chain'] : [kind.split('.')[0] as 'spec' | 'chain' | 'mission']

/** What is asked, in words: `Build Spec #7 «Export»`. */
export function orderWords(ctx: V2CallContext, { kind, item, title }: Pick<OrderView, 'kind' | 'item' | 'title'>, titled: CloudTools['titled']): string {
  const t = ctx.v2.t
  if (!kind || !item || !hasMessage(`cloud.order.kind.${kind}`)) return t('cloud.order.something')
  const [what, key] = item.split('/') as ['spec' | 'chain' | 'mission', string]
  // The phrases about a chain or a mission say what it is by themselves.
  const name = what === 'mission' ? '' : what === 'chain' && kind !== 'check' ? key : t(`cloud.word.${what}`, { [what]: key })
  return t(`cloud.order.kind.${kind}`, { item: titled(name, title || undefined).trim() }).trim()
}
/** How it ended, or what it waits for. */
export function orderState(ctx: V2CallContext, order: OrderView): string {
  const state = order.code === 'not_sent' ? 'notSent' : order.state === 'running' && order.direction === 'in' ? 'runningHere' : order.state
  // An order waits for a day at most: its hour says which one.
  const until = order.expiresAt ? clockText(ctx.v2.lang, order.expiresAt, new Date(order.expiresAt)) : ''
  return ctx.v2.t(`cloud.order.state.${state}`, { computer: cloudName(order.computer.name, order.computer.id), time: until })
}
/** Why it was not done. A code of a newer version, or of the app itself, is said as it is behind words of ours. */
export function orderWhy(t: Translate, { state, code, detail, comes }: Pick<OrderView, 'state' | 'code' | 'detail' | 'comes'>): string | undefined {
  if (state === 'done' || code === 'not_sent' || (!code && !detail)) return undefined
  const chain = code === 'more_comes' && comes?.[0]?.chain, named = (name: string, title: string): string => title ? `${name} «${inLine(title, 200)}»` : name
  if (chain) return t('cloud.order.comes', { chain: named(t('cloud.word.chain', { chain: inLine(chain.id, 40) }), chain.name), specs: comes!.map(({ spec, title }) => named(t('cloud.word.spec', { spec }), title)).join(', ') })
  const known = code && hasMessage(`cloud.order.why.${code}`), said = inLine(detail ?? (known || state !== 'refused' ? '' : code ?? ''), 300)
  const why = known ? t(`cloud.order.why.${code}`) : state === 'refused' ? t('cloud.order.why.other') : ''
  return (why && said ? `${why} (${said})` : why || said) || undefined
}

export function cloudOrders(tools: CloudTools) {
  const { call, send, signedIn, no, computer: named, titled, quoted } = tools
  const itemRef = (slugs: Map<string, string>, { projectId, item }: Pick<OrderView, 'projectId' | 'item'>): Ref | null => {
    const [kind, key] = (item ?? '').split('/') as ['spec' | 'chain' | 'mission', string], slug = projectId ? slugs.get(projectId) : undefined
    return !key ? null : kind === 'mission' ? formatRef('mission', key) : slug ? formatRef(kind, key, slug) : null
  }
  function shown(ctx: V2CallContext, order: OrderView, detail = false): Row {
    const slugs = new Map(ctx.v2.projects().map(row => [row.id, row.slug])), why = orderWhy(ctx.v2.t, order), isOpen = ['sending', 'waiting', 'running'].includes(order.state)
    return {
      order: formatRef('order', order.id), ...(order.direction === 'out' ? { to: cloudName(order.computer.name, order.computer.id) } : { from: cloudName(order.computer.name, order.computer.id) }),
      kind: order.kind, ref: itemRef(slugs, order), what: orderWords(ctx, order, titled), at: minute(order.at), state: order.state, says: orderState(ctx, order), ...(why ? { why } : {}), ...(isOpen ? { until: minute(order.expiresAt) } : {}),
      ...(order.comes?.length ? { comes: order.comes.map(({ spec, title, chain }) => ({ spec, title: inLine(title, 200), ...(chain ? { chain: { id: inLine(chain.id, 40), name: inLine(chain.name, 200) } } : {}) })) } : {}),
      ...(detail && order.check ? { check: order.check } : {}),
    }
  }
  const POINTERS = (root: string): string[] => ['to', 'from', 'what', 'says', 'why', 'comes', 'check'].map(field => `${root}/${field}`)

  /** The project, what is asked about and who has it. */
  async function about(ctx: V2CallContext, args: Args, cloud: CloudView, kind: OrderKind): Promise<{ row: ProjectRow; ref: Ref; item: string; title: string; there: Elsewhere | null; read: Row }> {
    const kinds = refKinds(kind), { kind: found, id, ref, project } = ctx.v2.target(args, kinds[0], kinds)
    if (found === 'mission') {
      const conversation = asRecord(asRecord(await apiCall(ctx, 'GET', `/agent/conversations/${enc(id)}`)).conversation), at = asRecord(conversation.elsewhere)
      const row = ctx.v2.projects().find(one => one.id === conversation.pinned_project_id), has = cloud.computers.find(one => one.id === at.computerId)
      if (!row) throw no(ctx, 'not_found')
      return { row, ref, item: `mission/${id}`, title: text(conversation.title) ?? '', read: {}, there: conversation.elsewhere ? { id: String(at.computerId), computer: cloudName(String(at.name ?? ''), String(at.computerId)), lastSeenAt: has?.lastSeenAt ?? null, ...goneSince(ctx, has?.lastSeenAt ?? null) } : null }
    }
    const row = project!, places = await cloudFrom(ctx, cloud).project(row.id), at = `/projects/${enc(row.id)}`
    if (found === 'chain') {
      const chain = rows((await apiCall(ctx, 'GET', `${at}/spec-chains`) as Row).chains).find(one => one.id === id)
      if (!chain) throw new V2ToolError('not_found', ctx.v2.t('cloud.error.unknown', { field: 'ref', value: ref }))
      return { row, ref, item: `chain/${id}`, title: text(chain.name) ?? '', there: places.chain(id), read: chain }
    }
    const read = asRecord(await apiCall(ctx, 'GET', `${at}/tickets/${id}/record`))
    return { row, ref, item: `spec/${id}`, title: text(asRecord(read.record).title) ?? '', there: places.spec(Number(id)), read }
  }

  /** Everything a call asks for, checked against what is known here, with what the person has to be told before they agree. */
  async function asking(ctx: V2CallContext, args: Args): Promise<Asking> {
    const t = ctx.v2.t, options = optionsOf(args), kind = options.kind as OrderKind
    if (!(ORDER_KINDS as readonly OrderKind[]).includes(kind)) throw new V2ToolError('invalid_input', t('cloud.error.order_kind', { kinds: ORDER_KINDS.join(', ') }))
    const cloud = await signedIn(ctx)
    if (!cloud.orders.ready) throw no(ctx, 'not_yet')
    const { row, ref, item, title, there, read } = await about(ctx, args, cloud, kind), shared = cloud.projects.find(one => one.projectId === row.id)
    if (!shared) throw new V2ToolError('not_found', t('cloud.error.only_here', { project: row.name }))
    // What is being done there is asked of whoever does it; what begins, of the computer that the person names.
    const others = cloud.computers.filter(one => !one.here && !one.phone && one.state === 'approved'), isToBegin = isLaunch(kind) || kind === 'check'
    if (!isToBegin && !there) throw new V2ToolError('conflict', t('cloud.error.order_here'))
    if (!isToBegin && there!.left) throw new V2ToolError('conflict', t(holdKey(there!), holdParams(there!)))
    const computer = named(ctx, isToBegin ? others : others.filter(one => one.id === there!.id), options.computer ?? (there && !there.left ? there.id : undefined)), name = cloudName(computer.name, computer.id), why = whyNotAsked(computer, shared.id)
    if (why) throw new V2ToolError('conflict', `${name}: ${t(`cloud.order.where.${why}`)}`, why === 'notCompared' ? { next: [{ ...call({ op: 'compare', computer: computer.id }), why: 'The person compares the letters of both computers.' }] } : {})

    const request: OrderRequest = { to: computer.id, projectId: row.id, kind, item }, says: string[] = [], record = asRecord(read.record), asks = there?.id === computer.id ? there.progress?.asks : undefined
    const nothing = (): V2ToolError => new V2ToolError('conflict', t('cloud.error.order_nothing', { computer: name }), { next: [{ ...call({ op: 'list' }), why: 'What each computer waits for.' }] })
    let version: unknown = null
    switch (kind) {
      case 'check': break
      case 'spec.start': case 'chain.launch': {
        const engine = asRecord(options.engine), holder = cloud.builds.find(one => one.projectId === row.id && ('spec' in one.item ? `spec/${one.item.spec}` : `chain/${one.item.chain}`) === (there?.chain ? `chain/${there.chain}` : item))?.computer
        if (Object.keys(engine).length) request.engine = { provider: String(engine.provider ?? ''), ...(text(engine.model) ? { model: text(engine.model)! } : {}), ...(text(engine.effort) ? { effort: text(engine.effort)! } : {}) }
        says.push(t('cloud.effect.order_launch'))
        if (holder && holder.id !== computer.id) says.push(holder.here ? t('cloud.order.where.begunHere') : t('cloud.order.where.begun', { computer: cloudName(holder.name, holder.id) }))
        if (request.engine) says.push(t('cloud.effect.order_engine', { engine: inLine(Object.values(request.engine).join(' · '), 300) }))
        version = [holder?.id ?? null, request.engine ?? null, ...built(read)]
        break
      }
      case 'spec.discard': says.push(t('cloud.effect.order_discard')); version = built(read); break
      case 'chain.hold': version = built(read); break
      case 'spec.stop':
        if (!asks?.build) throw nothing()
        request.seen = asks.build; says.push(t('cloud.order.there.stopBody'))
        break
      case 'spec.answer': {
        const waiting = asks?.changes ?? [], wanted = text(options.amendment) ?? (waiting.length === 1 ? waiting[0].id : null), found = waiting.find(one => one.id === wanted), change = rows(record.amendments).find(one => one.id === wanted)
        if (!waiting.length) throw nothing()
        if (!found || !change) throw new V2ToolError('invalid_input', t('cloud.error.which', { field: 'options.amendment' }), { choices: waiting.map(one => ({ id: one.id, name: changeText(rows(record.amendments).find(({ id }) => id === one.id)) })) })
        if (typeof options.accept !== 'boolean') throw new V2ToolError('invalid_input', t('cloud.error.which', { field: 'options.accept' }))
        Object.assign(request, { seen: found.seen, change: found.id, accept: options.accept })
        says.push(`${t(options.accept ? 'cloud.effect.order_accept' : 'cloud.effect.order_reject')}\n${quoted(changeText(change))}`)
        break
      }
      case 'spec.deliver': {
        const waits = asks?.delivery, blocking = (waits?.findings ?? []).map(id => ({ id, text: neutralize(String(rows(record.findings).find(one => one.id === id)?.text ?? '')) }))
        if (!waits) throw nothing()
        const list = quoted(blocking.map(one => `${one.id}: ${one.text}`).join('\n'))
        if (blocking.length && options.accept !== true) throw new V2ToolError('conflict', `${t('cloud.error.order_findings')}\n${list}`)
        request.seen = waits.seen; request.acceptFindings = blocking.map(one => one.id)
        says.push(t('cloud.effect.order_deliver'), ...(blocking.length ? [`${t('cloud.effect.order_findings')}\n${list}`] : []))
        break
      }
      case 'mission.stop': break
      default: {
        const { asks: cards, last } = await send(ctx, 'GET', `/missions/${enc(item.slice('mission/'.length))}/asks`) as unknown as { asks: MissionAsk[]; last: string | null }
        if (kind === 'mission.send') {
          const said = typeof options.text === 'string' ? options.text.trim() : ''
          if (!said) throw new V2ToolError('invalid_input', t('cloud.error.which', { field: 'options.text' }))
          if (said.length > ORDER_LIMITS.text) throw new V2ToolError('invalid_input', t('cloud.error.order_text', { max: ORDER_LIMITS.text }))
          if (!last) throw nothing()
          request.seen = last; request.text = said
          says.push(`${t('cloud.effect.order_text')}\n${quoted(neutralize(said))}`)
          break
        }
        const card = text(options.card) ? cards.find(one => one.card === options.card) : cards.length === 1 ? cards[0] : undefined, { answer } = options
        if (!cards.length) throw nothing()
        const choices = (one: MissionAsk): Row[] => [...one.options.map((name, answer) => ({ card: one.card, answer, name: inLine(name, 300) })), ...(one.dismiss ? [{ card: one.card, answer: 'dismiss', name: t('cloud.order.there.dismissCard') }] : [])]
        const picked = card && (answer === 'dismiss' ? card.dismiss && t('cloud.order.there.dismissCard') : typeof answer === 'number' ? card.options[answer] : undefined)
        if (!card || !picked) throw new V2ToolError('invalid_input', t('cloud.error.order_answer'), { choices: (card ? [card] : cards).flatMap(choices) })
        Object.assign(request, { seen: card.seen, card: card.card, answer })
        says.push(`${t('cloud.effect.order_answer')}\n${quoted(neutralize(picked))}`)
      }
    }
    // It takes one sent in time: how long it may wait is part of what they agree to.
    if (kind !== 'check') says.push(t('cloud.effect.order_waits', { minutes: lifeOf(kind) / 60_000 }))
    // What is said in a mission meanwhile does not void the yes to a message: it is the same message.
    return { request, computer, ref, says, what: orderWords(ctx, { kind, item, title }, titled), version: `o${shortHash([kind === 'mission.send' ? { ...request, seen: undefined } : request, version])}` }
  }

  /** A mission that is to be on another computer: which one, and what is sent there. */
  async function bound(ctx: V2CallContext, args: Args, op: 'start_mission' | 'send_mission'): Promise<{ computer: ComputerView; name: string; row: ProjectRow; ref?: Ref; id?: string; title: string; from?: string; says: string; engine: Row }> {
    const t = ctx.v2.t, options = optionsOf(args), cloud = await signedIn(ctx), engine = asRecord(options.engine), says = text(options.text) ?? ''
    if (op === 'start_mission' && !says) throw new V2ToolError('invalid_input', t('cloud.error.which', { field: 'options.text' }))
    const of = op === 'start_mission' ? { row: ctx.v2.project(args), title: '' } : await about(ctx, args, cloud, 'mission.send'), there = 'there' in of ? of.there : null
    const shared = cloud.projects.find(one => one.projectId === of.row.id)
    if (!shared) throw new V2ToolError('not_found', t('cloud.error.only_here', { project: of.row.name }))
    const computer = named(ctx, cloud.computers.filter(one => !one.here && !one.phone && one.state === 'approved' && one.id !== there?.id), options.computer), name = cloudName(computer.name, computer.id)
    const why = whyNotAsked(computer, shared.id) ?? (computer.there?.calls ? null : 'older')
    if (why) throw new V2ToolError('conflict', `${name}: ${t(`cloud.order.where.${why}`)}`)
    return {
      computer, name, row: of.row, title: of.title, says, ...('ref' in of ? { ref: of.ref, id: of.item.slice('mission/'.length) } : {}), ...(there ? { from: there.computer } : {}),
      engine: Object.fromEntries(['provider', 'model', 'effort'].flatMap(key => text(engine[key]) ? [[key, text(engine[key])]] : [])),
    }
  }

  /** What this call showed the person: `ctx.v2` is made for each one. */
  const agreed = new WeakMap<object, string>()
  return {
    shown,
    async preview(ctx: V2CallContext, args: Args): Promise<PreviewInput> {
      const { computer, ref, what, says, version } = await asking(ctx, args), seen = goneSince(ctx, computer.lastSeenAt).gone ?? ''
      agreed.set(ctx.v2, version)
      return { effect: [ctx.v2.t('cloud.effect.order', { computer: cloudName(computer.name, computer.id), what, seen }), ...says].join('\n'), refs: [ref], version }
    },
    async previewMission(ctx: V2CallContext, args: Args, op: 'start_mission' | 'send_mission'): Promise<PreviewInput> {
      const { computer, name, row, ref, title, from, says, engine } = await bound(ctx, args, op), t = ctx.v2.t
      const effect = op === 'start_mission'
        ? [t('cloud.effect.start_mission', { computer: name, project: row.name }), ...(Object.keys(engine).length ? [t('cloud.effect.order_engine', { engine: inLine(Object.values(engine).join(' · '), 300) })] : []), `${t('cloud.effect.order_text')}\n${quoted(neutralize(says))}`].join('\n')
        : t('cloud.effect.send_mission', { computer: name, mission: title ? `«${inLine(title, 200)}»` : ref! })
      return { effect, refs: ref ? [ref] : [formatRef('project', row.slug)], version: `m${shortHash([op, computer.id, row.id, ref ?? null, from ?? null, says, engine])}` }
    },
    /** Begins a mission on another computer, or has it go on with one. What that computer says is the answer. */
    async mission(ctx: V2CallContext, args: Args, op: 'start_mission' | 'send_mission'): Promise<unknown> {
      const { computer, name, row, id, title, says, engine } = await bound(ctx, args, op), t = ctx.v2.t, agreedThere = text(optionsOf(args).agreed)
      const sent = await send(ctx, 'POST', op === 'start_mission' ? '/missions/start' : `/missions/${enc(id!)}/send-to`, { to: computer.id, projectId: row.id, ...(op === 'start_mission' ? { text: says, ...engine } : agreedThere ? { confirm: agreedThere } : {}) }, THERE_TIMEOUT_MS) as unknown as SentThere
      if (sent.asks) throw new V2ToolError('conflict', t('cloud.error.mission_asks', { computer: name, effect: inLine(neutralize(sent.asks.effect), 1_000) }), { next: [{ ...call({ op, computer: computer.id, agreed: sent.asks.confirm }, { ref: args.ref }), why: 'Only once the person agrees to that.' }] })
      const mission = op === 'start_mission' ? sent.mission : id
      if (sent.order.state !== 'done' || sent.said || !mission) {
        const why = sent.said ? inLine(neutralize(sent.said), 500) : [orderState(ctx, sent.order), orderWhy(t, sent.order)].filter(Boolean).join('. ')
        throw new V2ToolError('conflict', `${name}: ${why}`)
      }
      const at = formatRef('mission', mission)
      return result({ mission: at, on: name }, { summary: t(`cloud.done.${op}`, { computer: name, mission: title ? `«${inLine(title, 200)}»` : at }), refs: { mission: at }, untrusted: untrusted('/summary', '/data/on') })
    },
    async order(ctx: V2CallContext, args: Args): Promise<unknown> {
      const { request, computer, ref, what, version } = await asking(ctx, args)
      if (agreed.get(ctx.v2) !== version) throw new PreviewOutdated()
      const { order } = await send(ctx, 'POST', '/orders', { ...request }) as unknown as { order: OrderView }, own = formatRef('order', order.id)
      return result({ ...shown(ctx, order), wait: { tool: 'specrails_wait', args: { action: 'until', refs: [own] } } }, {
        summary: ctx.v2.t('cloud.done.order', { computer: cloudName(computer.name, computer.id), what, state: orderState(ctx, order) }), refs: { [ref.split(':')[0]]: ref, order: own }, untrusted: untrusted('/summary', ...POINTERS('/data')),
      })
    },
    async cancel(ctx: V2CallContext, args: Args): Promise<unknown> {
      await signedIn(ctx)
      const id = idOf(ctx, args)
      if (!id) throw new V2ToolError('invalid_input', ctx.v2.t('cloud.error.which', { field: 'options.order' }), { next: [{ ...call({ op: 'orders' }), why: 'What was asked, with the ref of each one.' }] })
      const { order } = await send(ctx, 'POST', `/orders/${enc(id)}/cancel`) as unknown as { order: OrderView }
      return result(shown(ctx, order), { summary: ctx.v2.t('cloud.summary.order', { what: orderWords(ctx, order, titled), state: orderState(ctx, order) }), refs: { order: formatRef('order', order.id) }, untrusted: untrusted('/summary', ...POINTERS('/data')) })
    },
    /** What was asked between the computers, the newest first; with `options.order`, all of one. */
    async list(ctx: V2CallContext, args: Args): Promise<unknown> {
      const cloud = await signedIn(ctx), t = ctx.v2.t, options = optionsOf(args), id = idOf(ctx, args)
      if (id) {
        const { order } = await send(ctx, 'GET', `/orders/${enc(id)}`) as unknown as { order: OrderView }, why = orderWhy(t, order)
        return result(shown(ctx, order, true), { summary: [t('cloud.summary.order', { what: orderWords(ctx, order, titled), state: orderState(ctx, order) }), ...(why ? [why] : [])].join(' '), refs: { order: formatRef('order', order.id) }, untrusted: untrusted('/summary', ...POINTERS('/data')) })
      }
      const before = text(options.before), asked = [...(before ? [`before=${enc(before)}`] : []), ...(ctx.v2.view === 'detail' ? [] : [`size=${PAGE_DEFAULT}`])].join('&')
      const { orders, next } = await send(ctx, 'GET', `/orders${asked ? `?${asked}` : ''}`) as unknown as { orders: OrderView[]; next: string | null }
      const from = cloud.orders.from.map(one => cloudName(cloud.computers.find(({ id }) => id === one)?.name, one))
      return result({
        ready: cloud.orders.ready, acceptsFrom: from, orders: orders.map(order => shown(ctx, order)), ...(next ? { before: next } : {}),
      }, {
        summary: [t(cloud.orders.ready ? 'cloud.summary.orders' : 'cloud.error.not_yet', { count: orders.length, detail: '' }), t(from.length ? 'cloud.summary.orders_from' : 'cloud.summary.orders_nobody', { computers: from.join(', ') })].join(' '),
        untrusted: untrusted('/summary', '/data/acceptsFrom', ...POINTERS('/data/orders/*')),
      })
    },
  }
  /** `options.order`: its ref or its id. */
  function idOf(ctx: V2CallContext, args: Args): string | null { const wanted = text(optionsOf(args).order); return wanted ? ctx.v2.target({ ref: wanted }, 'order').id : null }
}

/** What would be built, or dropped, as the person has it in front: its state, what it asks for and under which rules. */
function built({ record, rules, state, standing, members, name }: Row): unknown[] {
  const { state: at, title, problem, outcome, criteria, constraints, outOfScope } = asRecord(record)
  return [at ?? state ?? null, standing ?? null, name ?? title ?? null, problem ?? null, outcome ?? null, criteria ?? null, constraints ?? null, outOfScope ?? null, rules ?? null, rows(members).map(one => one.id)]
}
/** A proposed change of the criteria, as it is read before answering it. */
function changeText(change: Row | undefined): string {
  if (!change) return ''
  const { change: what, criterionId, before, after, reason } = change
  return clip(neutralize([`${String(criterionId ?? '')} (${String(what ?? '')})`, ...(before ? [`- ${String(before)}`] : []), ...(after ? [`+ ${String(after)}`] : []), ...(reason ? [String(reason)] : [])].join('\n')), 4_000)
}
