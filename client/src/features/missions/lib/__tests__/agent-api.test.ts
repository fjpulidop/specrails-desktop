import { describe, it, expect, beforeEach, vi } from 'vitest'
import * as api from '../agent-api'
import { ApiResponseError } from '../../../../lib/api-response'

function mockFetch(body: unknown, ok = true, status = 200) {
  const fn = vi.fn(async () => ({
    ok,
    status,
    text: async () => (body === undefined ? '' : JSON.stringify(body)),
  }))
  vi.stubGlobal('fetch', fn)
  return fn
}

const conv = {
  id: 'c1', title: null, provider: 'claude', model: null, session_id: null,
  pinned_project_id: null, archivedAt: null, created_at: '', updated_at: '',
}

describe('agent-api', () => {
  beforeEach(() => vi.unstubAllGlobals())

  it('lists conversations', async () => {
    mockFetch({ conversations: [conv] })
    expect(await api.listAgentConversations()).toEqual([conv])
  })

  it.each(['active', 'archived', 'all'] as const)('lists explicit %s scope on the global API', async (archiveScope) => {
    const fetch = mockFetch({ conversations: [conv] })
    expect(await api.listAgentConversations({ archiveScope })).toEqual([conv])
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining(`/api/agent/conversations?archiveScope=${archiveScope}`))
  })

  it('reads a body without the list as no conversations, never undefined (the demo crashed on it)', async () => {
    mockFetch({})
    expect(await api.listAgentConversations()).toEqual([])
  })

  it('defaults list scope to Active', async () => {
    const fetch = mockFetch({ conversations: [] })
    await api.listAgentConversations()
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining('/api/agent/conversations?archiveScope=active'))
  })

  it.each(['archiveAgentConversation', 'unarchiveAgentConversation'] as const)('%s encodes IDs and returns the timestamp', async (operation) => {
    const conversation = { ...conv, archivedAt: '2026-01-02T03:04:05.000Z' }
    const fetch = mockFetch({ conversation })
    expect(await api[operation]('mission/a ?')).toEqual(conversation)
    expect(fetch).toHaveBeenCalledWith(expect.stringContaining(`/mission%2Fa%20%3F/${operation === 'archiveAgentConversation' ? 'archive' : 'unarchive'}`), { method: 'POST' })
  })

  it.each(['archiveAgentConversation', 'unarchiveAgentConversation'] as const)('%s propagates not found and network failures', async (operation) => {
    mockFetch({ error: 'Unknown conversation' }, false, 404)
    await expect(api[operation]('missing')).rejects.toThrow('Unknown conversation')
    vi.stubGlobal('fetch', vi.fn().mockRejectedValue(new Error('offline')))
    await expect(api[operation]('missing')).rejects.toThrow('offline')
  })

  it.each(['MISSION_LIVE', 'NOT_ARCHIVED', 'MISSION_ARCHIVED'])('preserves %s through ApiResponseError', async (code) => {
    mockFetch({ error: 'Mission conflict', code }, false, 409)
    await expect(api.archiveAgentConversation('c1')).rejects.toMatchObject({ code, status: 409, message: 'Mission conflict' })
    await expect(api.archiveAgentConversation('c1')).rejects.toBeInstanceOf(ApiResponseError)
  })

  it('creates a conversation (POST body)', async () => {
    const f = mockFetch({ conversation: conv })
    const out = await api.createAgentConversation({ provider: 'claude' })
    expect(out).toEqual(conv)
    expect(f).toHaveBeenCalledWith(expect.stringContaining('/api/agent/conversations'), expect.objectContaining({ method: 'POST' }))
  })

  it('gets a conversation with messages', async () => {
    mockFetch({ conversation: conv, messages: [] })
    const out = await api.getAgentConversation('c1')
    expect(out.conversation.id).toBe('c1')
  })

  it('starts from scratch through the existing API, preserving source settings without copying history', async () => {
    const source = { ...conv, provider: 'codex', model: 'selected-model', pinned_project_id: 'project', reasoning_effort: 'high' }
    const f = mockFetch({ conversation: source, messages: [{ id: 'selected' }] })
    f.mockResolvedValueOnce({ ok: true, status: 200, text: async () => JSON.stringify({ conversation: source, messages: [{ id: 'selected' }] }) })
    f.mockResolvedValueOnce({ ok: true, status: 201, text: async () => JSON.stringify({ conversation: { ...source, id: 'new' } }) })
    expect((await api.branchAgentConversation('source/a', 'selected', 'empty')).id).toBe('new')
    expect(f.mock.calls).toEqual([
      [expect.stringContaining('/conversations/source%2Fa')],
      [expect.stringMatching(/\/conversations$/), {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ provider: 'codex', model: 'selected-model', pinnedProjectId: 'project', reasoningEffort: 'high' }),
      }],
    ])
  })

  it('does not create a fresh mission when the selected message is gone', async () => {
    const f = mockFetch({ conversation: conv, messages: [] })
    await expect(api.branchAgentConversation('c1', 'missing', 'empty')).rejects.toThrow('Unknown source message')
    expect(f).toHaveBeenCalledTimes(1)
  })

  it('requires the snapshot endpoint for a fork and never falls back to an empty mission', async () => {
    const f = mockFetch({ error: 'api_route_not_found' }, false, 404)
    await expect(api.branchAgentConversation('c1', 'selected', 'fork')).rejects.toMatchObject({ code: 'endpointUnavailable' })
    expect(f).toHaveBeenCalledExactlyOnceWith(expect.stringContaining('/conversations/c1/branch'), {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ throughMessageId: 'selected', mode: 'fork' }),
    })
  })

  it('patches, deletes, sends, aborts', async () => {
    mockFetch({ conversation: { ...conv, title: 'X' } })
    expect((await api.patchAgentConversation('c1', { title: 'X' })).title).toBe('X')
    const del = mockFetch(undefined)
    await api.deleteAgentConversation('c1')
    expect(del).toHaveBeenCalledWith(expect.stringContaining('/c1'), expect.objectContaining({ method: 'DELETE' }))
    const send = mockFetch({ accepted: true, queued: false })
    expect(await api.sendAgentMessage('c1', 'hi')).toEqual({ queued: false })
    expect(send).toHaveBeenCalledWith(expect.stringContaining('/c1/send'), expect.objectContaining({ method: 'POST' }))
    const sendQueued = mockFetch({ accepted: true, queued: true })
    expect(await api.sendAgentMessage('c1', 'later', { queueId: 'q-1' })).toEqual({ queued: true })
    const [, init] = sendQueued.mock.calls[0] as [string, RequestInit]
    // The app's language rides every turn (the agent writes its intent card in it).
    expect(JSON.parse(String(init.body))).toMatchObject({ text: 'later', queueId: 'q-1', language: 'en' })
    mockFetch({ accepted: true, queued: true, deliveryMode: 'steer' })
    expect(await api.sendAgentMessage('c1', 'steer', { queueId: 'q-2', attachments: { ids: ['a1'] } })).toEqual({ queued: true, deliveryMode: 'steer' })
    const ab = mockFetch(undefined)
    await api.abortAgentTurn('c1')
    expect(ab).toHaveBeenCalledWith(expect.stringContaining('/c1/abort'), expect.objectContaining({ method: 'POST' }))
  })

  it('sends an explicit interrupt and falls back to a normal send when the server no longer takes one', async () => {
    const ok = mockFetch({ accepted: true, queued: true, deliveryMode: 'interrupt' })
    expect(await api.sendAgentMessage('c1', 'make it blue', { queueId: 'q-9', deliveryMode: 'interrupt' })).toEqual({ queued: true, deliveryMode: 'interrupt' })
    expect(JSON.parse(String((ok.mock.calls[0] as [string, RequestInit])[1].body))).toMatchObject({ deliveryMode: 'interrupt', queueId: 'q-9' })
    const responses = [
      { ok: false, status: 409, body: { error: 'interrupt_requires_flow' } },
      { ok: true, status: 202, body: { accepted: true, queued: true } },
    ]
    const fallback = vi.fn(async () => {
      const r = responses.shift()!
      const res = { ok: r.ok, status: r.status, text: async () => JSON.stringify(r.body), json: async () => r.body, clone: () => res }
      return res
    })
    vi.stubGlobal('fetch', fallback)
    expect(await api.sendAgentMessage('c1', 'late', { queueId: 'q-10', deliveryMode: 'interrupt' })).toEqual({ queued: true })
    const second = JSON.parse(String((fallback.mock.calls[1] as unknown as [string, RequestInit])[1].body))
    expect(second).toMatchObject({ text: 'late', queueId: 'q-10', language: 'en' })
    expect(second).not.toHaveProperty('deliveryMode')
  })

  it('reads + enables MCP', async () => {
    mockFetch({ enabled: true, running: true })
    expect((await api.getMcpStatus()).enabled).toBe(true)
    const en = mockFetch(undefined)
    await api.enableMcp()
    expect(en).toHaveBeenCalledWith(expect.stringContaining('/api/mcp-admin/enable'), expect.objectContaining({ method: 'POST' }))
  })

  it('retains the default queue delivery mode returned by the server', async () => {
    mockFetch({ accepted: true, queued: true, deliveryMode: 'queue' })
    expect(await api.sendAgentMessage('c1', 'next turn')).toEqual({ queued: true, deliveryMode: 'queue' })
  })

  it('preserves a removed input tombstone on an idempotent send retry', async () => {
    mockFetch({ accepted: true, queued: false, duplicate: true, removed: true })
    expect(await api.sendAgentMessage('c1', 'deleted input', { queueId: 'removed-input' })).toEqual({ queued: false, duplicate: true, removed: true })
  })

  it.each([
    ['steer', api.steerQueuedAgentMessage, 'POST', '/steer'],
    ['remove', api.removeQueuedAgentMessage, 'DELETE', ''],
  ] as const)('%s targets one encoded queued message and preserves conflicts and failures', async (_label, action, method, suffix) => {
    const request = mockFetch({ ok: true })
    expect(await action('conversation/a', 'queue/id')).toBe('saved')
    expect(request).toHaveBeenCalledWith(expect.stringContaining(`/conversations/conversation%2Fa/queue/queue%2Fid${suffix}`), { method })
    mockFetch({ error: 'already_delivering' }, false, 409)
    expect(await action('c1', 'q1')).toBe('conflict')
    mockFetch({ error: 'offline' }, false, 503)
    await expect(action('c1', 'q1')).rejects.toThrow('offline')
  })

  it('throws on a non-ok response', async () => {
    mockFetch({ error: 'boom' }, false, 500)
    await expect(api.listAgentConversations()).rejects.toThrow('boom')
  })

  it.each([200, 404, 502])('reports an HTML API response (%s) without page contents or resending a message', async (status) => {
    const fetch = vi.fn(async () => new Response('<!DOCTYPE html><h1>Other app secret</h1>', { status, headers: { 'Content-Type': 'text/html' } }))
    vi.stubGlobal('fetch', fetch)
    await expect(api.sendAgentMessage('c1', 'keep this draft', { queueId: 'stable-input' })).rejects.toThrow(/web page instead of JSON.*draft is kept/)
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(fetch.mock.calls[0]).toEqual([expect.stringContaining('/c1/send'), expect.objectContaining({ body: JSON.stringify({ text: 'keep this draft', queueId: 'stable-input', language: 'en' }) })])
  })

  it.each([undefined, {}, { accepted: false, queued: false }, { accepted: true }, { accepted: true, queued: 'false' }])('requires an explicit valid admission acknowledgement: %j', async (body) => {
    const fetch = mockFetch(body)
    await expect(api.sendAgentMessage('c1', 'pending')).rejects.toThrow('delivery could not be confirmed')
    expect(fetch).toHaveBeenCalledTimes(1)
  })

  it.each([
    () => api.deleteAgentConversation('c1'),
    () => api.deleteAgentAttachment('c1', 'attachment-1'),
    () => api.abortAgentTurn('c1'),
    () => api.enableMcp(),
  ])('does not report a rejected mutation as successful', async (mutate) => {
    mockFetch({ error: 'mutation refused' }, false, 409)
    await expect(mutate()).rejects.toThrow('mutation refused')
  })

  it('saves a card decision on its message and reports a refusal instead of claiming it was saved', async () => {
    const stored = { kind: 'workspace-plan', proposalIndex: 0, status: 'accepted', at: '2026-12-19T10:00:00.000Z' }
    const respond = (ok: boolean, status: number, body: unknown) => {
      const fn = vi.fn(async () => ({ ok, status, json: async () => body, text: async () => JSON.stringify(body) }))
      vi.stubGlobal('fetch', fn)
      return fn
    }
    const saved = respond(true, 200, { message: { intents: [stored] } })
    expect(await api.patchAgentMessageIntent('c1', 'm1', { kind: 'workspace-plan', proposalIndex: 0, status: 'accepted' })).toEqual({ ok: true, intent: stored })
    const [url, init] = saved.mock.calls[0] as unknown as [string, RequestInit]
    expect(url).toContain('/c1/messages/m1/intent')
    expect(init.method).toBe('PATCH')
    expect(JSON.parse(String(init.body))).toEqual({ kind: 'workspace-plan', proposalIndex: 0, status: 'accepted' })
    // Decided elsewhere first: the refusal carries the decision that stands.
    respond(false, 409, { error: 'intent_already_set', message: { intents: [{ ...stored, status: 'dismissed' }] } })
    expect(await api.patchAgentMessageIntent('c1', 'm1', { kind: 'workspace-plan', proposalIndex: 0, status: 'accepted' })).toEqual({
      ok: false, status: 409, error: 'intent_already_set', intent: { ...stored, status: 'dismissed' },
    })
  })
})
