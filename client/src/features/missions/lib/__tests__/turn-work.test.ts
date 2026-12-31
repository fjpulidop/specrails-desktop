import { describe, expect, it } from 'vitest'
import i18n from '../../../../lib/i18n'
import type { AgentMessage } from '../agent-api'
import { endWords, turnRowOf, workWords, type TurnEnd, type TurnWork } from '../turn-work'

const t = i18n.getFixedT('en', 'agent') as unknown as Parameters<typeof workWords>[1]
const AT = '2026-12-25T10:00:00.000Z'
const work = (some: Partial<TurnWork> = {}): TurnWork => ({ kind: 'turn-work', turnId: 't1', startedAt: AT, endedAt: AT, calls: 1, running: 0, failed: 0, asked: 0, did: [], ...some })
const row = (content: string, role: AgentMessage['role'] = 'system'): AgentMessage => ({ id: 'r', conversation_id: 'm', role, content, created_at: AT })
const end = (code: string, some: Partial<TurnEnd> = {}): TurnEnd => ({ kind: 'turn-end', turnId: 't1', status: 'failed', code, ...some })

describe('the rows of a turn', () => {
  it('are read by what they are, and nothing else is one', () => {
    expect(turnRowOf(row(JSON.stringify(work())))).toEqual(work())
    expect(turnRowOf(row(JSON.stringify(end('stopped'))))).toEqual(end('stopped'))
    expect(turnRowOf(row(JSON.stringify(work()), 'assistant'))).toBeNull()
    expect(turnRowOf(row('{"kind":"turn-work"}'))).toBeNull()
    expect(turnRowOf(row('{"kind":"network-wait","about":"turn-work"}'))).toBeNull()
    expect(turnRowOf(row('"turn-'))).toBeNull()
  })

  it('tell what was done in the order it was first done, the first in capital, and how long it took', () => {
    const words = workWords(work({
      endedAt: '2026-12-25T10:00:34.400Z', calls: 7, failed: 1, erred: 2, asked: 1,
      did: [{ do: 'read', n: 4 }, { do: 'edit', n: 1, added: 12, removed: 0 }],
    }), t)
    expect(words).toEqual({
      did: [{ text: 'Read 4 files' }, { text: 'edited 1 file', added: 12 }],
      asked: '1 asked for your OK', failed: '1 failed', erred: '2 commands ended in an error', time: '34s',
    })
  })

  it('say nothing of a time under a second, of nothing done while it runs, nor of a kind that is not known', () => {
    expect(workWords(work({ endedAt: '2026-12-25T10:00:00.900Z', did: [{ do: 'run', n: 1 }] }), t)).toEqual({ did: [{ text: 'Ran 1 command' }], asked: null, failed: null, erred: null, time: null })
    expect(workWords(work({ endedAt: null, running: 1 }), t, true).did).toEqual([])
    expect(workWords(work({ did: [{ do: 'fly' as 'tool', n: 2 }] }), t).did).toEqual([{ text: 'Used 2 tools' }])
  })

  it('count as calls the ones that the turn left without an end, when there is nothing else to tell', () => {
    expect(workWords(work({ calls: 2, running: 2 }), t).did).toEqual([{ text: 'Used 2 tools' }])
    expect(workWords(work({ calls: 3, running: 1, did: [{ do: 'read', n: 2 }] }), t).did).toEqual([{ text: 'Read 2 files' }])
  })

  it('say why a turn ended, and what is not known in general', () => {
    expect(endWords(end('stopped', { status: 'stopped' }), t)).toBe('You stopped it')
    expect(['budget', 'specrails_failure', 'other_computer', 'other_mission'].map((code) => endWords(end(code, { status: 'stopped' }), t)))
      .toEqual(['The time or the spend set for this Spec was used up', 'Specrails itself kept failing', 'Another computer went on with it', 'Another mission went on with it'])
    expect(endWords(end('closed', { status: 'interrupted' }), t)).toBe('Specrails was closed while the agent was answering')
    expect(endWords(end('stop_unconfirmed'), t)).toBe('It did not answer when asked to stop, and may have gone on')
    expect(['not_installed', 'not_started', 'exited', 'no_network', 'service_down', 'signed_out', 'limit', 'refused'].map((code) => endWords(end(code, { provider: 'codex' }), t))).toEqual([
      'Codex is not installed', 'Codex could not be started', 'Codex closed before it finished', 'Connection to Codex lost',
      'Codex’s service failed. Try again in a while.', 'Codex asks you to sign in', 'Codex usage limit reached', 'Codex declined to answer this',
    ])
    expect(endWords(end('no_answer'), t)).toBe('It ended without an answer')
    expect(endWords(end('provider_inactivity'), t)).toMatch(/^The provider stopped responding/)
    expect(endWords(end('tool_inactivity'), t)).toMatch(/^A tool ran too long/)
    expect(endWords(end('policy_unenforceable', { provider: 'codex' }), t)).toMatch(/Codex/)
    expect(endWords(end('something_new'), t)).toBe('The agent turn failed.')
  })
})
