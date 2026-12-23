import { afterEach, describe, expect, it, vi } from 'vitest'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '../../../../test-utils'

const handlers = new Map<string, (msg: unknown) => void>()
vi.mock('../../../../hooks/useSharedWebSocket', () => ({
  useSharedWebSocket: () => ({
    registerHandler: (key: string, fn: (msg: unknown) => void) => { handlers.set(key, fn) },
    unregisterHandler: (key: string) => { handlers.delete(key) },
    connectionStatus: 'connected',
  }),
}))

import { AgentWorkspacePlanCard } from '../AgentWorkspacePlanCard'
import type { AgentMessageIntent } from '../../lib/agent-api'

afterEach(() => { vi.unstubAllGlobals(); handlers.clear() })

const plan = { project: { mode: 'create', name: 'Checkout' }, repositories: [{ url: 'acme/checkout-web' }, { url: 'other/lib' }] }

const preview = (overrides: Record<string, unknown> = {}) => ({
  reason: 'Apple Pay touches the checkout UI.',
  decided: false,
  preview: {
    project: { mode: 'create', name: 'Checkout' },
    specId: null,
    cloneRoot: '/home/me/repos',
    canApply: true,
    repositories: [
      { index: 0, name: 'checkout-web', url: 'acme/checkout-web', path: null, create: false, why: 'Checkout UI', destination: '/home/me/repos/checkout-web', action: { kind: 'clone', destination: '/home/me/repos/checkout-web' }, selected: true },
      { index: 1, name: 'lib', url: 'other/lib', path: null, create: false, why: null, destination: '/home/me/repos/lib', action: { kind: 'blocked', reason: 'public_repository_blocked', message: 'blocked' }, selected: false },
    ],
    ...overrides,
  },
})

function stub(routes: Record<string, (body: Record<string, unknown>) => { status: number; body: unknown }>) {
  const calls: Array<{ url: string; body: Record<string, unknown> }> = []
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const body = init?.body ? JSON.parse(String(init.body)) as Record<string, unknown> : {}
    calls.push({ url, body })
    const key = Object.keys(routes).find((suffix) => url.endsWith(suffix))
    const res = key ? routes[key](body) : { status: 200, body: {} }
    return new Response(JSON.stringify(res.body), { status: res.status })
  }))
  return calls
}

// Card decisions are remembered per message for the session: each test uses its own message.
let messageCounter = 0
function renderCard(props: { intents?: AgentMessageIntent[]; onSend?: (text: string) => void; payload?: unknown; elsewhere?: boolean } = {}) {
  const messageId = `m${++messageCounter}`
  return render(
    <AgentWorkspacePlanCard
      tag="workspace-plan"
      payload={props.payload ?? plan}
      index={0}
      messageId={messageId}
      conversationId="c1"
      projectId={null}
      intents={props.intents ?? []}
      isLatest
      isStreaming={false}
      elsewhere={props.elsewhere}
      onSend={props.onSend}
    />,
  )
}

describe('AgentWorkspacePlanCard', () => {
  it('[spec:mission-workspace-plan] shows what approving does with each repository', async () => {
    stub({ '/workspace-plan/preview': () => ({ status: 200, body: preview() }) })
    renderCard()
    expect(await screen.findByText('Apple Pay touches the checkout UI.')).toBeInTheDocument()
    expect(screen.getByDisplayValue('Checkout')).toBeInTheDocument()
    expect(screen.getByText('Will be cloned here:')).toBeInTheDocument()
    expect(screen.getByDisplayValue('/home/me/repos/checkout-web')).toBeInTheDocument()
    expect(screen.getByText(/Public repository of another owner/)).toBeInTheDocument()
    const boxes = screen.getAllByRole('checkbox')
    expect(boxes[0]).toBeChecked()
    expect(boxes[1]).not.toBeChecked()
    expect(screen.getByRole('button', { name: 'Create project' })).toBeEnabled()
  })

  it('[spec:mission-workspace-plan] sets the workspace up and tells the agent', async () => {
    const onSend = vi.fn()
    const calls = stub({
      '/workspace-plan/preview': () => ({ status: 200, body: preview() }),
      '/workspace-plan/apply': () => ({ status: 200, body: { applied: { projectId: 'p1', projectName: 'Shop', created: true, specId: null, repositories: [{ index: 0, name: 'checkout-web', path: '/home/me/repos/checkout-web', repositoryId: 'r1', action: 'clone' }] } } }),
    })
    renderCard({ onSend })
    const name = await screen.findByDisplayValue('Checkout')
    await userEvent.clear(name)
    await userEvent.type(name, 'Shop')
    await userEvent.click(screen.getByRole('button', { name: 'Create project' }))
    await waitFor(() => expect(onSend).toHaveBeenCalled())
    const apply = calls.find((call) => call.url.endsWith('/apply'))!
    expect(apply.body).toMatchObject({ proposalIndex: 0, include: [0], projectName: 'Shop' })
    expect(Object.keys(apply.body.cloneIds as object)).toEqual(['0'])
    expect(calls.some((call) => call.url.endsWith('/conversations/c1') && call.body.pinnedProjectId === 'p1')).toBe(true)
    expect(onSend.mock.calls[0][0]).toContain('projectId p1')
    expect(onSend.mock.calls[0][0]).toContain('checkout-web (repositoryId r1')
    expect(await screen.findByText(/Workspace ready: created project “Shop”/)).toBeInTheDocument()
  })

  it('shows a failed setup in the person\'s words and stays approvable', async () => {
    stub({
      '/workspace-plan/preview': () => ({ status: 200, body: preview() }),
      '/workspace-plan/apply': () => ({ status: 502, body: { error: 'clone_failed', message: 'checkout-web: Clone failed' } }),
    })
    renderCard()
    await userEvent.click(await screen.findByRole('button', { name: 'Create project' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not clone checkout-web.')
    await waitFor(() => expect(screen.getByRole('button', { name: 'Create project' })).toBeEnabled())
  })

  it('dismisses without setting anything up', async () => {
    const calls = stub({
      '/workspace-plan/preview': () => ({ status: 200, body: preview() }),
      '/intent': (body) => ({ status: 200, body: { message: { intents: [{ ...body, at: 'now' }] } } }),
    })
    renderCard()
    await userEvent.click(await screen.findByRole('button', { name: 'Not now' }))
    expect(await screen.findByText('Workspace plan dismissed.')).toBeInTheDocument()
    expect(calls.find((call) => call.url.endsWith('/intent'))!.body).toEqual({ kind: 'workspace-plan', proposalIndex: 0, status: 'dismissed' })
    expect(calls.some((call) => call.url.endsWith('/apply'))).toBe(false)
  })

  it('renders a decided plan frozen and an unreadable one as a note', () => {
    stub({})
    const { unmount } = renderCard({ intents: [{ kind: 'workspace-plan', proposalIndex: 0, status: 'accepted', at: 'x', config: { projectName: 'Checkout', created: false, repositories: [{ name: 'payments-api' }] } }] })
    expect(screen.getByText('Workspace ready: added payments-api to “Checkout”.')).toBeInTheDocument()
    unmount()
    renderCard({ payload: { nope: true } })
    expect(screen.getByTestId('workspace-plan-unreadable')).toBeInTheDocument()
  })

  it('shows clone progress while applying', async () => {
    let release!: () => void
    vi.stubGlobal('fetch', vi.fn(async (url: string) => {
      if (url.endsWith('/preview')) return new Response(JSON.stringify(preview()), { status: 200 })
      await new Promise<void>((resolve) => { release = resolve })
      return new Response(JSON.stringify({ error: 'clone_failed', message: 'x' }), { status: 502 })
    }))
    renderCard()
    await userEvent.click(await screen.findByRole('button', { name: 'Create project' }))
    await waitFor(() => expect(handlers.size).toBe(1))
    const [handler] = handlers.values()
    expect(screen.getByText('Cloning… 0%')).toBeInTheDocument()
    // The clone id the card generated is the one the server echoes back.
    const apply = (fetch as unknown as ReturnType<typeof vi.fn>).mock.calls.find(([u]) => String(u).endsWith('/apply'))!
    const cloneId = (JSON.parse(String(apply[1].body)) as { cloneIds: Record<string, string> }).cloneIds['0']
    handler({ type: 'repository.clone_progress', cloneId, phase: 'receiving', percent: 50 })
    expect(await screen.findByText('Cloning… 35%')).toBeInTheDocument()
    release()
  })

  it('is not decided here while another computer has the mission', async () => {
    const calls = stub({})
    renderCard({ elsewhere: true })
    expect(screen.getByTestId('workspace-plan-elsewhere')).toHaveTextContent('This plan is decided on the computer that has the mission.')
    expect(screen.queryByRole('button')).toBeNull()
    expect(calls).toEqual([])
  })
})
