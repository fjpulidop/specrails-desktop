// A new mission that the person begins on another of their computers.
import { act, fireEvent, render, screen, waitFor } from '@testing-library/react'
import { afterEach, beforeEach, expect, it, vi } from 'vitest'

vi.mock('../../../../hooks/useSharedWebSocket', () => ({ useSharedWebSocket: () => ({ registerHandler: vi.fn(), unregisterHandler: vi.fn(), connectionStatus: 'connected' }) }))
const projects = [{ id: 'p1', name: 'acme-api', slug: 'acme-api', path: '/acme', provider: 'claude' }]
vi.mock('../../../../hooks/useDesktop', () => ({ useDesktop: () => ({ projects, activeProjectId: 'p1', setActiveProjectId: vi.fn() }) }))
vi.mock('../../../providers/hooks/useAvailableProviders', () => ({ useAvailableProviders: () => ({ available: { claude: true }, availableIds: ['claude'], issues: {}, launchDescriptors: {}, loading: false }) }))
const conversation = (id: string) => ({ id, title: null, provider: 'claude', model: null, session_id: null, pinned_project_id: 'p1', archivedAt: null, reasoning_effort: null, created_at: '', updated_at: '' })
vi.mock('../../lib/agent-api', async (orig) => ({
  ...await orig<object>(),
  listAgentConversations: vi.fn(async () => []), createAgentConversation: vi.fn(async () => conversation('here')), getAgentConversation: vi.fn(async (id: string) => ({ conversation: conversation(id), messages: [] })),
  sendAgentMessage: vi.fn(async () => ({ queued: false })), listAgentAttachments: vi.fn(async () => []), startAgentSessionHost: vi.fn(async () => {}), getMcpStatus: vi.fn(async () => ({ enabled: true, running: true })),
  getAgentModels: vi.fn(async () => ({ models: [{ value: 'sonnet', label: 'Sonnet', default: true }], supportsImageInput: true, customModelAliases: false, efforts: ['low', 'high'] })),
}))
vi.mock('../../../browser/context/WebViewModalContext', () => ({ useWebViewModal: () => ({ openWebView: vi.fn(), canOpenWebView: true }) }))
vi.mock('sonner', () => ({ toast: Object.assign(vi.fn(), { error: vi.fn(), info: vi.fn(), success: vi.fn() }) }))

import { UiModeProvider } from '../../../../context/UiModeContext'
import { askableView, fakeCloud, OFFICE, orderView } from '../../../cloud-profiles/lib/__tests__/cloud-fixtures'
import { cloudStore } from '../../../cloud-profiles/lib/cloud-store'
import { AgentChatProvider, useAgentChat } from '../../context/AgentChatContext'
import { AgentWorkspaceProvider } from '../../context/AgentWorkspaceContext'
import * as agentApi from '../../lib/agent-api'
import { __clearComposerDrafts } from '../../lib/agent-composer-drafts'
import { AgentModeSurface } from '../AgentModeSurface'
import { editorText, inputEditor } from './editor-harness'

let chat: ReturnType<typeof useAgentChat> | null = null
function Probe() { chat = useAgentChat(); return null }
let answer: Record<string, unknown>
const start = async () => {
  const server = fakeCloud(askableView({}, { there: { ...OFFICE.there!, calls: true } }), ({ path }) => path === '/missions/start' ? { body: answer } : path.endsWith('/subagents') ? { body: { subagents: [], session: null } } : undefined)
  render(<UiModeProvider initialMode="agent" persist={false}><AgentWorkspaceProvider><AgentChatProvider><AgentModeSurface /><Probe /></AgentChatProvider></AgentWorkspaceProvider></UiModeProvider>)
  await act(async () => { await chat!.setPinnedProject('p1') })
  inputEditor(await screen.findByRole('textbox'), 'Dark theme')
  fireEvent.click(await screen.findByTestId('mission-computer'))
  fireEvent.click(screen.getByTestId('mission-computer-office'))
  expect(screen.getByTestId('mission-computer')).toHaveTextContent('Office')
  await act(async () => { fireEvent.click(screen.getByRole('button', { name: 'Send', exact: true })) })
  return server
}
beforeEach(() => { vi.clearAllMocks(); __clearComposerDrafts() })
afterEach(() => { cloudStore.reset(); vi.unstubAllGlobals() })

it('begins there and is opened, with nothing made here', async () => {
  answer = { order: orderView({ state: 'done' }), mission: 'there-1' }
  const server = await start()
  expect(server.calls.find(({ path }) => path === '/missions/start')!.body).toMatchObject({ to: 'office', projectId: 'p1', text: 'Dark theme', provider: 'claude' })
  await waitFor(() => expect(chat!.active?.id).toBe('there-1'))
  expect(agentApi.createAgentConversation).not.toHaveBeenCalled()
  expect(agentApi.sendAgentMessage).not.toHaveBeenCalled()
})
it('gives back what was written when that computer does not begin it', async () => {
  answer = { order: orderView({ state: 'expired' }) }
  await start()
  await waitFor(() => expect(editorText(screen.getByRole('textbox'))).toBe('Dark theme'))
  expect(agentApi.sendAgentMessage).not.toHaveBeenCalled()
})
