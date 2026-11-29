import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor } from '../../../../test-utils'
import { MissionFlowsPill } from '../MissionFlowsPill'
import { emitMobileFlowsChanged } from '../../lib/mobile-flows-api'

const ws = vi.hoisted(() => ({ handlers: new Map<string, (msg: unknown) => void>() }))
vi.mock('../../lib/mobile-flows-api', async (importActual) => importActual())
vi.mock('../../../../hooks/useSharedWebSocket', () => ({ useSharedWebSocket: () => ({ registerHandler: (id: string, fn: (msg: unknown) => void) => ws.handlers.set(id, fn), unregisterHandler: (id: string) => ws.handlers.delete(id) }) }))

const flow = (over: Record<string, unknown> = {}) => ({ file: 'add-task.yaml', name: 'Add task', description: 'Adds a task and sees it', tags: ['smoke'], steps: ['launchApp', 'tapOn “Add task”'], error: null, lastResult: null, ...over })
let listed: unknown[] = []
const calls: Array<{ url: string; method: string; body: unknown }> = []
beforeEach(() => {
  listed = []; calls.length = 0
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    calls.push({ url: url.replace(/^.*\/api/, '/api'), method: init?.method ?? 'GET', body: init?.body ? JSON.parse(String(init.body)) : null })
    if (init?.method === 'POST') return new Response(JSON.stringify({ error: 'No app is installed on a device yet: run Test in Mobile Device first, then run the flows.' }), { status: 409 })
    return new Response(JSON.stringify({ flows: listed }), { status: 200 })
  }))
})
afterEach(() => vi.unstubAllGlobals())

describe('MissionFlowsPill', () => {
  it('[spec:mobile-flows/pill] is hidden without flows and appears when the agent saves one', async () => {
    const { container } = render(<MissionFlowsPill projectId="p1" conversationId="c1" />)
    await waitFor(() => expect(calls[0]?.url).toBe('/api/projects/p1/mobile-test/flows?conversationId=c1'))
    expect(container).toBeEmptyDOMElement()
    listed = [flow()]
    act(() => emitMobileFlowsChanged({ projectId: 'p2' }))
    act(() => emitMobileFlowsChanged({ projectId: 'p1' }))
    expect(await screen.findByTestId('agent-composer-flows')).toHaveTextContent('1')
  })

  it('lists what each flow checks with its last result, shows the steps on click, and runs only when asked', async () => {
    listed = [flow({ lastResult: { status: 'failed', detail: 'Not visible: “Milk”', at: 't' } }), flow({ file: 'login.yaml', name: 'Login', description: null, lastResult: { status: 'passed', detail: null, at: 't' } })]
    render(<MissionFlowsPill projectId="p1" conversationId="c1" />)
    fireEvent.focus(await screen.findByTestId('agent-composer-flows'))
    const panel = await screen.findByTestId('mission-flows')
    expect(panel).toHaveTextContent('Adds a task and sees it')
    expect(panel).toHaveTextContent('No description.')
    expect([...panel.querySelectorAll('li[data-flow]')].map((li) => li.getAttribute('data-result'))).toEqual(['failed', 'passed'])
    fireEvent.click(panel.querySelector('li[data-flow="add-task.yaml"] button[aria-expanded]')!)
    expect(panel).toHaveTextContent('tapOn “Add task”')
    expect(panel).toHaveTextContent('Not visible: “Milk”')
    expect(calls.filter((call) => call.method === 'POST')).toEqual([])
    fireEvent.click(screen.getByRole('button', { name: 'Run Login' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('run Test in Mobile Device first')
    expect(calls.find((call) => call.method === 'POST')).toEqual({ url: '/api/projects/p1/mobile-test/flows/run', method: 'POST', body: { conversationId: 'c1', files: ['login.yaml'] } })
  })

  it('[spec:mobile-flows/pill] reads the flows again when the mission\'s Intent comes back (after a restart)', async () => {
    const { rerender, container } = render(<MissionFlowsPill projectId="p1" conversationId="c1" workingCopy="" />)
    await waitFor(() => expect(calls).toHaveLength(1))
    expect(container).toBeEmptyDOMElement()
    listed = [flow()]
    rerender(<MissionFlowsPill projectId="p1" conversationId="c1" workingCopy="active" />)
    expect(await screen.findByTestId('agent-composer-flows')).toHaveTextContent('1')
  })
})
