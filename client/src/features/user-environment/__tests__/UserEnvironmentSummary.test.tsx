import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '../../../test-utils'
import { UserEnvironmentSummary } from '../components/UserEnvironmentSummary'
import { toUserEnvironment } from '../lib/user-environment-api'

const notifyError = vi.hoisted(() => vi.fn())
vi.mock('../../../lib/notify-error', () => ({ notifyError }))

const scope = (counts: Record<string, string[]>, hooks: string[] = [], instructions = true) => ({
  instructions,
  ...Object.fromEntries(['mcpServers', 'skills', 'commands', 'agents', 'plugins'].map((kind) => [kind, { count: (counts[kind] ?? []).length, names: counts[kind] ?? [] }])),
  hooks: { count: hooks.length, events: hooks },
})

const skills = Array.from({ length: 12 }, (_, index) => `skill-${index + 1}`)

const view = (carry: boolean, extra: Record<string, unknown> = {}) => ({
  detectedAt: '2026-12-12T10:00:00.000Z',
  carry,
  providers: [
    {
      provider: 'claude', displayName: 'Claude Code', format: 'claude-code', detected: true, home: '~/.claude', sessions: carry ? 'carried' : 'off',
      user: scope({ mcpServers: ['docs', 'tracker', 'db', 'search'], skills }, ['PreToolUse', 'SessionStart', 'Stop']),
      project: null,
      conflicts: [{ code: 'model', yours: 'opus' }, ...(carry ? [] : [{ code: 'carry_off', yours: null }])],
      ...extra,
    },
    {
      provider: 'codex', displayName: 'Codex CLI', format: 'codex', detected: true, home: '~/.codex', sessions: 'native',
      user: scope({ mcpServers: ['search'] }, ['SessionStart'], false), project: null, conflicts: [],
    },
    // Not installed: never mentioned.
    { provider: 'gemini', displayName: 'Gemini', format: 'codex', detected: false, home: '~/.gemini', sessions: 'native', user: scope({}), project: null, conflicts: [] },
  ],
})

let calls: Array<{ url: string; init?: RequestInit }>
function respond(body: (carry: boolean) => unknown, options: { failPatch?: boolean; failGet?: boolean } = {}) {
  calls = []
  let carry = true
  global.fetch = vi.fn(async (url: RequestInfo | URL, init?: RequestInit) => {
    calls.push({ url: String(url), init })
    if (init?.method === 'PATCH') {
      if (options.failPatch) return { ok: false, status: 500, json: async () => ({ error: 'disk full' }) } as Response
      carry = JSON.parse(String(init.body)).carry
    } else if (options.failGet) {
      return { ok: false, status: 500, json: async () => ({}) } as Response
    }
    return { ok: true, json: async () => body(carry) } as Response
  }) as typeof fetch
}

beforeEach(() => vi.clearAllMocks())

describe('UserEnvironmentSummary', () => {
  it('says in one line which setup Specrails sessions use, collapsed', async () => {
    respond((carry) => view(carry))
    render(<UserEnvironmentSummary />)
    const line = await screen.findByTestId('user-environment-line', {}, { timeout: 10_000 })
    expect(line).toHaveTextContent('Using your Claude Code setup: CLAUDE.md, 4 MCP servers, 12 skills, 3 hooks · your Codex CLI setup: 1 MCP server, 1 hook')
    expect(screen.getByTestId('user-environment-toggle')).toHaveAttribute('aria-expanded', 'false')
    expect(screen.queryByTestId('user-environment-details')).toBeNull()
    expect(calls[0]!.url).toMatch(/\/api\/user-environment$/)
  })

  it('expands into names, how each provider gets it and what Specrails sets on purpose', async () => {
    respond((carry) => view(carry))
    render(<UserEnvironmentSummary />)
    fireEvent.click(await screen.findByTestId('user-environment-toggle', {}, { timeout: 10_000 }))
    const details = screen.getByTestId('user-environment-details')
    expect(screen.getByTestId('user-environment-toggle')).toHaveAttribute('aria-expanded', 'true')
    expect(details).toHaveTextContent('Carried into missions and Intent sessions.')
    expect(details).toHaveTextContent('Read natively by every Specrails session.')
    expect(details).toHaveTextContent('skill-1, skill-2, skill-3, skill-4, skill-5, skill-6, skill-7, skill-8 +4 more')
    expect(details).toHaveTextContent('PreToolUse, SessionStart, Stop')
    expect(screen.getByTestId('user-environment-claude-conflicts')).toHaveTextContent('Model opus: sessions use the model picked in Specrails.')
    expect(screen.queryByTestId('user-environment-gemini')).toBeNull()
  })

  it('turns carrying off and says so', async () => {
    respond((carry) => view(carry))
    render(<UserEnvironmentSummary />)
    fireEvent.click(await screen.findByTestId('user-environment-toggle', {}, { timeout: 10_000 }))
    const toggle = screen.getByRole('switch', { name: 'Carry my Claude Code setup into Specrails sessions' })
    expect(toggle).toHaveAttribute('aria-checked', 'true')
    fireEvent.click(toggle)
    await waitFor(() => expect(screen.getByTestId('user-environment-line')).toHaveTextContent('your Claude Code setup is not carried'), { timeout: 10_000 })
    expect(calls.find((call) => call.init?.method === 'PATCH')!.init!.body).toBe(JSON.stringify({ carry: false }))
    expect(screen.getByRole('switch', { name: 'Carry my Claude Code setup into Specrails sessions' })).toHaveAttribute('aria-checked', 'false')
  })

  it('reports a failed save and keeps the switch as it was', async () => {
    respond((carry) => view(carry), { failPatch: true })
    render(<UserEnvironmentSummary />)
    fireEvent.click(await screen.findByTestId('user-environment-toggle', {}, { timeout: 10_000 }))
    fireEvent.click(screen.getByRole('switch'))
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith('Could not save the setting', { detail: 'disk full' }), { timeout: 10_000 })
    expect(screen.getByRole('switch')).toHaveAttribute('aria-checked', 'true')
  })

  it('asks for a project\'s own scope and shows it in the details', async () => {
    respond((carry) => view(carry, { project: scope({ skills: ['proj-skill'] }, ['PostToolUse']) }))
    render(<UserEnvironmentSummary projectId="p1" />)
    fireEvent.click(await screen.findByTestId('user-environment-toggle', {}, { timeout: 10_000 }))
    expect(calls[0]!.url).toMatch(/\/api\/user-environment\?projectId=p1$/)
    expect(screen.getByTestId('user-environment-claude-project')).toHaveTextContent("This project's own: CLAUDE.md, 1 skill, 1 hook")
  })

  it('shows nothing when no setup is found or the read fails', async () => {
    respond(() => ({ carry: true, providers: [{ provider: 'claude', displayName: 'Claude Code', detected: true, user: scope({}, [], false) }] }))
    const { container, unmount } = render(<UserEnvironmentSummary />)
    await waitFor(() => expect(calls.length).toBe(1))
    expect(container).toBeEmptyDOMElement()
    unmount()
    respond(() => ({}), { failGet: true })
    const failed = render(<UserEnvironmentSummary />)
    await waitFor(() => expect(calls.length).toBe(1))
    expect(failed.container).toBeEmptyDOMElement()
  })

  it('parses older or partial answers without breaking', () => {
    expect(toUserEnvironment(null)).toEqual({ carry: true, providers: [] })
    const parsed = toUserEnvironment({ carry: false, providers: [{ provider: 'x', user: { skills: { names: ['a', 3] } } }, { nope: true }] })
    expect(parsed.carry).toBe(false)
    expect(parsed.providers).toHaveLength(1)
    expect(parsed.providers[0]!.user.skills).toEqual({ count: 1, names: ['a'] })
    expect(parsed.providers[0]!.sessions).toBe('carried')
  })
})
