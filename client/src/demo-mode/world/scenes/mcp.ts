/**
 * Scene "MCP": the board of the Rails scene, driven from outside by a coding agent. In its terminal
 * the person launches the chain, turns an idea into a Spec that builds itself, asks what waits for
 * them and merges, and the app beside it follows because the calls reach it as any other.
 */
import { defineIntent } from '../../../../../server/modules/specs/domain/intent-card'
import { newIntent, setRepositories, type SpecRecord } from '../../../../../server/modules/specs/domain/spec-record'
import { statusFromChain, statusFromSpecState } from '../../../../../server/mcp/v2/core/status-map'
import { specApi } from '../../../features/specs/lib/spec-record-api'
import type { MergeView, RailRow, SpecSummary } from '../../../features/specs/lib/spec-record'
import { fetchInbox } from '../../../features/inbox/lib/inbox-api'
import type { SessionScript, SessionStage } from '../agent-session'
import { buildWorld, RAIL_CAPACITY } from '../build-world'
import { missionWorld, type TurnStage } from '../mission-world'
import { DEMO_PROJECT, DEMO_REPOSITORY } from '../project'
import type { Scene, SceneTurn } from '../scene'
import { mcpSceneText, type McpSceneText } from './mcp-text'
import { railsScene, script } from './rails'
import { railsSceneText } from './rails-text'

const SPECS = 'specrails_specs', WAIT = 'specrails_wait', PROJECT = DEMO_PROJECT.id, SLUG = DEMO_PROJECT.slug
const CHAIN = 'K1', AGAIN = 55, INVOICE = 47
const specRef = (id: number): string => `spec:${SLUG}/${id}`
const fill = (text: string, values: Record<string, string | number>): string => text.replace(/\{(\w+)\}/g, (all, name: string) => String(values[name] ?? all))
const pullOf = (url: string | undefined): string => url?.split('/').pop() ?? ''

/** One wait on the server: it answers when what it follows gets there. */
async function wait<Result>(stage: SessionStage, ref: string, ask: () => Promise<Result>, reached: (result: Result) => boolean, status: (result: Result) => string): Promise<Result> {
  const { t } = stage
  return (await stage.call(WAIT, { action: 'until', refs: [ref] }, {
    run: () => stage.until(ask, reached),
    summary: result => t('wait.summary.fired_one', { item: t('wait.item', { ref, label: t(`core.status.${status(result)}`) }) }),
  }))!
}
const chainNow = async () => (await specApi.chains(PROJECT)).find(chain => chain.id === CHAIN)!
const specNow = async (id: number): Promise<SpecSummary> => (await specApi.summaries(PROJECT)).find(record => record.id === id)!
/** A build has ended, one way or the other. */
const settled = ({ state }: SpecSummary): boolean => state !== 'saved' && state !== 'building'
const railNow = async (id: number): Promise<RailRow> => (await specApi.rails(PROJECT)).rails.find(rail => rail.id === id)!
/** Its rail has nothing left to do: a delivered Spec still waits for the checks of its pull request. */
const over = ({ standing }: RailRow): boolean => standing === 'stopped' || standing === 'delivered'

/** The Intent of an earlier order repeated, as its agent presents it. `said`: what the person decided in the conversation. */
export function orderAgain({ title, problem, outcome, criteria, shown }: McpSceneText['again'], conversationId: string, said?: { question: string; answer: string }): SpecRecord {
  const at = new Date().toISOString()
  return defineIntent(setRepositories(newIntent(AGAIN, at, { conversationId }), [DEMO_REPOSITORY.id], at), {
    title, problem, outcome, criteria: criteria.map((text, index) => ({ text, shown: shown[index]! })), ...(said ? { openQuestions: [said] } : {}),
    found: { places: [{ path: 'src/pages/OrderList.tsx', why: '' }, { path: 'src/cart/cart.ts', symbol: 'addToCart', why: '' }] },
  }, 'agent', at)
}

export function mcpScene(language: string, now?: number): Scene {
  const text = mcpSceneText(language), rails = railsSceneText(language), board = railsScene(language, now)
  /** Written by the agent of the mission: the scene's turn for whatever this terminal starts. */
  let define: SceneTurn['define'] = async () => undefined

  async function launch(stage: SessionStage): Promise<void> {
    const { t } = stage
    const chains = (await stage.call(SPECS, { action: 'record', project: SLUG, options: { op: 'chains' } }, {
      run: () => specApi.chains(PROJECT),
      summary: list => t(list.length === 1 ? 'specs.summary.chains_one' : 'specs.summary.chains', { project: DEMO_PROJECT.name, count: list.length }),
    }))!
    const chain = chains.find(item => item.id === CHAIN)
    if (!chain || chain.state === 'done') { await stage.say(fill(text.launch.already, { pull: pullOf(chain?.prUrl) })); stage.suggest('idea', 'waiting'); return }
    if (chain.state === 'running') await stage.say(text.launch.following)
    else {
      await stage.call(SPECS, { action: 'record', project: SLUG, options: { op: 'launch_chain', chain: CHAIN } }, {
        run: () => specApi.launchChain(PROJECT, CHAIN), writes: true,
        summary: ({ name, done, total }) => t('specs.summary.chain', { chain: name, done, total }),
      })
      await stage.say(fill(text.launch.started, { specs: chain.total }))
    }
    for (const { id } of chain.members) {
      const { state, title } = await wait(stage, specRef(id), () => specNow(id), settled, summary => statusFromSpecState(summary.state))
      if (state === 'stopped') { await stage.say(text.launch.stopped); stage.suggest('waiting', 'idea'); return }
      await stage.say(fill(text.launch.delivered, { spec: title }))
    }
    const { prUrl } = await wait(stage, `chain:${SLUG}/${CHAIN}`, chainNow, ({ standing }) => standing !== 'working' && standing !== 'checks', ({ standing }) => statusFromChain(standing))
    await stage.say(fill(text.launch.done, { pull: pullOf(prUrl) }))
    stage.suggest('mergeChain', 'idea', 'waiting')
  }

  /** The mission's own turn: it looks at the code and writes the Intent down. */
  const missionTurn = (conversationId: string) => async (turn: TurnStage): Promise<void> => {
    await turn.say(text.idea.looks)
    await turn.tool({ tool: 'Read', input: 'src/pages/OrderList.tsx' })
    await turn.tool({ tool: 'Grep', input: 'addToCart', output: 'src/cart/cart.ts\nsrc/pages/Product.tsx' })
    await define(orderAgain(text.again, conversationId))
    missionWorld.name(conversationId, text.again.title)
    await turn.say(text.idea.found)
  }

  async function idea(stage: SessionStage): Promise<void> {
    const { t } = stage, { title, criteria } = text.again
    if (await specNow(AGAIN)) { await stage.say(fill(text.idea.already, { spec: title })); stage.suggest('build', 'launch', 'waiting'); return }
    await stage.call('specrails_missions', { action: 'create', project: SLUG, message: text.idea.message }, {
      run: async () => {
        const { id } = missionWorld.open(null, { projectId: PROJECT, client: 'claude-code' })
        missionWorld.person(id, text.idea.message, undefined, missionTurn(id), { surface: 'mcp' })
        await stage.until(async () => missionWorld.busy(id), busy => !busy)
        return `mission:${id}`
      },
      summary: mission => `${t('missions.summary.created_started', { mission })} ${t('missions.summary.replied', { mission, reply: text.idea.found })}`,
    })
    await stage.say(`${text.idea.relay}\n\n${criteria.map((criterion, index) => `C${index + 1}. ${criterion}`).join('\n')}\n\n${text.idea.question}`)
    stage.suggest('build', 'launch', 'waiting')
  }

  async function build(stage: SessionStage): Promise<void> {
    const { t } = stage, ref = specRef(AGAIN), before = await specNow(AGAIN)
    if (before?.state !== 'intent') { await stage.say(text.build.already); stage.suggest('waiting', 'launch'); return }
    const { record } = await specApi.standing(PROJECT, AGAIN), running = buildWorld.working(), isFull = running >= RAIL_CAPACITY
    // The client asks them with everything their yes takes with it, and it is to what they read there.
    const asked = [
      t('specs.confirm.agree.alone', { target: ref }), `“${record.title}”: ${record.outcome}`, ...record.criteria.map(({ text: criterion, shown }) => `- ${criterion}${shown ? ` (${shown})` : ''}`),
      ...(isFull ? [t('specs.agree.place', { running, most: RAIL_CAPACITY })] : []), t('specs.agree.can_undo'),
    ].join('\n')
    const agreed = await stage.call(SPECS, { action: 'record', ref, options: { op: 'agree', then: 'alone' } }, {
      run: () => specApi.agree(PROJECT, AGAIN, { then: 'alone', seen: before.intent!.version, press: crypto.randomUUID(), ...(isFull ? { decided: true } : {}) }), writes: true, confirm: asked,
      summary: ({ queued }) => t(`specs.summary.agreed.${queued ? 'queued' : 'alone'}`, { target: ref }),
    })
    if (!agreed) { await stage.say(text.build.declined); stage.suggest('build', 'launch', 'waiting'); return }
    await stage.say(text.build.onRail)
    const { standing, title, prUrl } = await wait(stage, ref, () => railNow(AGAIN), over, rail => statusFromSpecState(rail.standing, rail.standing))
    if (standing === 'stopped') { await stage.say(text.launch.stopped); stage.suggest('waiting', 'launch'); return }
    await stage.say(fill(text.build.done, { spec: title, pull: pullOf(prUrl) }))
    stage.suggest('mergeAgain', 'launch', 'waiting')
  }

  const mergeState = (stage: SessionStage, ref: string, about: Record<string, unknown>, run: () => Promise<MergeView>) => stage.call(SPECS, { action: 'record', ...about, options: { op: 'merge_state' } }, {
    run, summary: merge => stage.t('specs.summary.merge_state', { target: ref, state: merge.reason ? `${merge.state} (${merge.reason})` : merge.state }),
  })

  async function waiting(stage: SessionStage): Promise<void> {
    const { t } = stage
    const { items } = (await stage.call('specrails_inbox', { action: 'list' }, {
      run: () => fetchInbox(),
      summary: ({ items: all }) => {
        const first = all[0]
        if (!first) return t('inbox.summary.empty')
        const about = { title: first.title, project: first.projectName }
        const kinds = [...new Set(all.map(item => item.kind))].map(kind => t(`inbox.kinds.${kind}`, { count: all.filter(item => item.kind === kind).length })).join(', ')
        return all.length === 1 ? t('inbox.summary.list_one', about) : t('inbox.summary.list', { count: all.length, kinds, ...about })
      },
    }))!
    const merge = await mergeState(stage, specRef(INVOICE), { ref: specRef(INVOICE) }, () => specApi.mergeState(PROJECT, INVOICE))
    const stopped = items.find(item => item.stop), ready = merge?.state === 'ready'
    await stage.say([
      ...(stopped ? [fill(text.waiting.stopped, { spec: stopped.title, reason: stopped.stop!.reason })] : []),
      ...(ready ? [fill(text.waiting.ready, { spec: rails.invoice.title, pull: pullOf(merge.pullRequests[0]?.url) })] : []),
      ...(!stopped && !ready ? [text.waiting.nothing] : []),
    ].join('\n\n'))
    stage.suggest(...(ready ? ['mergeInvoice'] : []), 'launch', 'idea')
  }

  /** The person says yes in the client's own question, which names what goes in: nobody else can. */
  const merge = (target: string, about: Record<string, unknown>, options: Record<string, unknown>, state: () => Promise<MergeView>, run: () => ReturnType<typeof specApi.merge>) => async (stage: SessionStage): Promise<void> => {
    const { t } = stage, now = await state()
    if (now.state !== 'ready') { await stage.say(text.merge.notReady); return }
    const effect = `${t('specs.confirm.merge_delivery', { target, prs: now.pullRequests.map(({ url }) => url).join(', '), base: now.pullRequests[0]?.base ?? 'main' })} ${t('core.confirm.class.irreversible')}`
    const done = await stage.call(SPECS, { action: 'record', ...about, options: { op: 'merge', ...options } }, {
      run, writes: true, confirm: effect, summary: answer => t('specs.summary.merged', { target, merged: 'merged' in answer ? answer.merged.length : 0, closed: 'closed' in answer ? answer.closed.length : 0 }),
    })
    await stage.say(done ? text.merge.done : text.merge.declined)
    stage.suggest(...('chain' in options ? [] : ['launch']), 'idea', 'waiting')
  }
  const mergeSpec = (id: number) => merge(specRef(id), { ref: specRef(id) }, {}, () => specApi.mergeState(PROJECT, id), () => specApi.merge(PROJECT, id))

  const session: SessionScript = {
    prompts: {
      launch: { text: text.ask.launch, play: launch }, idea: { text: text.ask.idea, play: idea }, build: { text: text.ask.build, play: build }, waiting: { text: text.ask.waiting, play: waiting },
      mergeChain: { text: text.ask.mergeChain, play: merge(CHAIN, { project: SLUG }, { chain: CHAIN }, () => specApi.chainMergeState(PROJECT, CHAIN), () => specApi.mergeChain(PROJECT, CHAIN)) },
      mergeAgain: { text: text.ask.mergeAgain, play: mergeSpec(AGAIN) }, mergeInvoice: { text: text.ask.mergeInvoice, play: mergeSpec(INVOICE) },
    },
    opens: ['launch', 'idea', 'waiting'],
    anything: text.anything,
    no: text.no,
  }
  return { ...board, id: 'mcp', language, session, builds: { ...board.builds, [AGAIN]: script(AGAIN, text.again, rails) }, defines: writer => { define = writer } }
}
