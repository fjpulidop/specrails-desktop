// The work is finished and git is well: it is the reviewer that cannot work, which may be another engine. It does not open, says
// nothing, its process dies, or it asks to sign in. The Spec stopped as if Specrails had failed, or the person was asked for git.
import { unattended, WORDS, type Unattended } from '../../__fixtures__/unattended'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { SessionRequestError } from '../../../agent-sessions/domain/errors'
import { runAgentOnce, type AgentSessionHost } from '../../runtime/agent-run'
import { readRailState } from '../../runtime/rail-supervisor'

let app: Unattended | undefined
afterEach(async () => { vi.useRealTimers(); await app?.ends(); app = undefined })

type Listener = (id: string, ops: unknown[]) => void
interface Needs { of: string; why: string; said: string }
/** What a delivery says that it needs when its reviewer ends like this. The words are the ones that the harness reads of its engine. */
async function needsOf(how: 'does not open' | 'opens no session' | 'its process dies' | 'says nothing' | { error: string }): Promise<Needs> {
  let listener: Listener = () => {}
  const client = { request: async (method: string) => {
    if (how === 'opens no session' && method === 'session.open') throw new SessionRequestError('The session could not be opened', { code: 'driver_unavailable', retryable: false })
    if (method !== 'session.send') return {}
    if (how === 'its process dies') setImmediate(() => { listener('s', [{ kind: 'process.ended', state: 'exited', reason: 'exit 1' }]) })
    if (typeof how === 'object') setImmediate(() => { listener('s', [{ kind: 'turn.closed', status: 'failed', text: '', error: how.error, usage: {} }]) })
    return {}
  } }
  const host = { acquire: async () => { if (how === 'does not open') throw new SessionRequestError('Core sessions are unavailable for shop: repeated host failures', { code: 'host_degraded', retryable: false }); return client },
    track: async (_scope: unknown, _id: unknown, _sink: unknown, heard: Listener) => { listener = heard }, untrack: () => {} } as unknown as AgentSessionHost
  const error = await runAgentOnce(host, { scope: 'shop', sessionId: 's', driver: 'codex', model: 'm', cwd: '/', systemPrompt: '', prompt: '', policy: {}, ...(how === 'says nothing' ? { timeoutMs: 50 } : {}) } as never)
    .then(() => ({}), (thrown: { needs?: Needs }) => thrown) as { needs?: Needs }
  expect(error.needs).toBeDefined()
  return error.needs!
}

describe('a finished Spec whose reviewer', () => {
  it.each([['does not open', 'engine'], ['opens no session', 'engine'], ['its process dies', 'provider'], ['says nothing', 'provider']] as const)('%s for three hours is delivered when it is back', { timeout: 60_000 }, async (what, why) => {
    const needs = await needsOf(what)
    expect(needs).toMatchObject({ of: 'codex', why })
    app = await unattended({ places: 1, everyMs: 60_000 })
    const night = app, id = night.rail('shop', { minutes: 240 })
    night.told.missing = needs as never
    night.engine.answers = () => ({ kind: 'works', minutes: night.turnsOf(id).length === 1 ? 40 : 2, delivers: true })
    await night.goesBy({ hours: 3 })
    expect([night.record(id).state, night.record(id).stop?.reason]).toEqual(['building', undefined])
    night.told.missing = null
    await night.goesBy({ hours: 1 })
    expect(night.record(id).state).toBe('delivered')
  })

  it('asks to sign in: the person is asked to sign in to that one, and not to git', async () => {
    const needs = await needsOf({ error: 'Not logged in · Please run /login' })
    app = await unattended({ places: 1, everyMs: 60_000 })
    const night = app
    night.rail()
    night.told.missing = needs as never
    night.engine.answers = () => ({ kind: 'works', minutes: 1, delivers: true })
    await night.goesBy({ hours: 1 })
    expect(night.inbox().map(({ kind, engine }) => [kind, engine])).toEqual([['engine', { of: 'codex', why: 'signin' }]])
  })

  // The engine that reviews it builds the others too, and after a while each one waits half an hour for its next try.
  it.each(['review', 'turn'] as const)('is the engine that builds another: once its session is back, whoever is answered first (the %s) takes the other along', { timeout: 60_000 }, async first => {
    app = await unattended({ places: 2, everyMs: 60_000 })
    const night = app, finished = night.rail(), builds = night.rail(), { env } = night.projects.get('shop')!
    let isOut = false
    night.told.missing = { of: 'claude', why: 'signin', said: WORDS.signedOut.text } as never
    night.engine.answers = ({ spec }) => isOut ? { kind: 'fails', ...WORDS.signedOut } : { kind: 'works', minutes: 25, delivers: spec === finished }
    await night.goesBy({ minutes: 26 })
    isOut = true
    /** In how many minutes each one tries again by itself. */
    const left = (): Record<'review' | 'turn', number> => {
      const { conversationId, savedAt } = night.record(builds)
      return { review: (Date.parse(readRailState(env, finished)!.deliver!.next) - Date.now()) / 60_000, turn: (Date.parse(night.ports.conversation(conversationId!, savedAt!)?.wait?.next ?? '') - Date.now()) / 60_000 }
    }
    await night.goesBy({ hours: 3 })
    const second = first === 'review' ? 'turn' : 'review'
    for (let minute = 0; minute < 40 && !(left()[first] <= 1 && left()[first] > 0 && left()[second] > 5); minute++) await night.goesBy({ minutes: 1 })
    expect(left()[second]).toBeGreaterThan(5)
    isOut = false; night.told.missing = null
    const turns = night.turnsOf(builds).length
    await night.goesBy({ minutes: 4 })
    expect([night.deliveries.at(-1)?.went, night.turnsOf(builds).length, night.standing(builds)]).toEqual([true, turns + 1, 'working'])
  })
})
