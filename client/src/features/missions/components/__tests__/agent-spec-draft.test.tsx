import { describe, it, expect, beforeEach, vi } from 'vitest'
import { render, screen, fireEvent, waitFor } from '@testing-library/react'

vi.mock('../../../browser/context/WebViewModalContext', () => ({
  useWebViewModal: () => ({ openWebView: vi.fn(), canOpenWebView: false }),
}))

import { extractAgentSpecDraft } from '../agent-spec-draft'
import { AgentSpecDraftCard } from '../AgentSpecDraftCard'
import { AgentMessage } from '../AgentMessage'
import { resetLocalIntents } from '../../../rails/lib/rail-launch-intents'
import { createAgentConversation, type AgentMessageIntent } from '../../lib/agent-api'

vi.mock('../../../providers/hooks/useProviderDetection', () => ({
  useProviderDetection: () => ({ detected: ['claude'], providers: {}, loading: false }),
}))

const draft = {
  title: 'Add dark-mode toggle',
  description: '## Problem Statement\nUsers cannot override the OS theme.\n\n## Proposed Solution\nA toggle in Settings.',
  labels: ['ui', 'settings'],
  priority: 'high',
  acceptanceCriteria: ['Toggle persists across restarts', 'Default follows the OS'],
}
const fence = (payload: string) => '```spec-draft\n' + payload + '\n```'
const withDraft = `Updated the draft with your answer.\n\n${fence(JSON.stringify(draft))}`

describe('extractAgentSpecDraft', () => {
  it('passes content through untouched when no fence exists', () => {
    const r = extractAgentSpecDraft('plain **markdown** reply')
    expect(r).toEqual({ body: 'plain **markdown** reply', draft: null, pending: false, rejected: 0 })
  })

  it('parses a complete block and strips it from the body', () => {
    const r = extractAgentSpecDraft(withDraft)
    expect(r.draft).toEqual(draft)
    expect(r.pending).toBe(false)
    expect(r.body).toBe('Updated the draft with your answer.')
    expect(r.body).not.toContain('spec-draft')
  })

  it('the LAST valid snapshot wins when a message carries two blocks', () => {
    const older = { ...draft, title: 'Old title' }
    const content = `${fence(JSON.stringify(older))}\n\nrevised:\n\n${fence(JSON.stringify(draft))}`
    const r = extractAgentSpecDraft(content)
    expect(r.draft?.title).toBe('Add dark-mode toggle')
    expect(r.body).toBe('revised:')
  })

  it('strips a complete-but-malformed block silently (server-parser precedent)', () => {
    const r = extractAgentSpecDraft(`prose\n\n${fence('not json at all')}`)
    expect(r.draft).toBeNull()
    expect(r.body).toBe('prose')
  })

  it('normalizes missing/invalid fields (priority falls back to medium, arrays coerced)', () => {
    const r = extractAgentSpecDraft(fence(JSON.stringify({ title: 'T', priority: 'urgent', labels: ['a', 2] })))
    expect(r.draft).toEqual({
      title: 'T', description: '', labels: ['a'], priority: 'medium', acceptanceCriteria: [],
    })
  })

  it('rejects an all-empty object as not-a-draft', () => {
    const r = extractAgentSpecDraft(fence(JSON.stringify({ labels: ['x'] })))
    expect(r.draft).toBeNull()
  })

  it('settled unclosed fence with a valid JSON tail is still parsed (lenient close)', () => {
    const r = extractAgentSpecDraft(`done!\n\n\`\`\`spec-draft\n${JSON.stringify(draft)}`)
    expect(r.draft?.title).toBe('Add dark-mode toggle')
    expect(r.body).toBe('done!')
  })

  it('streaming: an incomplete fence is cut from the body and flagged pending', () => {
    const partial = 'Let me update the draft.\n\n```spec-draft\n{ "title": "Add dark'
    const r = extractAgentSpecDraft(partial, true)
    expect(r.pending).toBe(true)
    expect(r.draft).toBeNull()
    expect(r.body).toBe('Let me update the draft.')
    expect(r.body).not.toContain('{ "title"')
  })

  it('settled incomplete fence with an invalid tail is left in place (content never lost)', () => {
    const partial = 'oops\n\n```spec-draft\n{ "title": "trunca'
    const r = extractAgentSpecDraft(partial, false)
    expect(r.pending).toBe(false)
    expect(r.draft).toBeNull()
    expect(r.body).toContain('spec-draft')
  })
})

describe('AgentSpecDraftCard', () => {
  it('[spec:agent-spec-framing/draft-card-header-reflects-draft-or-created-state] shows the created state in the header (not the footer) once created', () => {
    const { rerender } = render(<AgentSpecDraftCard draft={draft as never} onCreate={async () => {}} />)
    expect(screen.getByRole('heading', { name: /Spec draft/ })).toBeInTheDocument()
    rerender(<AgentSpecDraftCard draft={draft as never} onCreate={async () => {}} createdTicketId={42} />)
    expect(screen.getByRole('heading', { name: /Spec #42 created/ })).toBeInTheDocument()
    expect(screen.queryByText('Spec draft')).toBeNull()
    expect(screen.getAllByText('Spec #42 created')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Create' })).toBeNull()
  })

  it('renders title, priority pill, labels and the acceptance-criteria checklist', () => {
    render(<AgentSpecDraftCard draft={draft as never} />)
    expect(screen.getByTestId('agent-spec-draft-card')).toBeInTheDocument()
    expect(screen.getByText('Spec draft')).toBeInTheDocument()
    expect(screen.getByText('Add dark-mode toggle')).toBeInTheDocument()
    expect(screen.getByText('high')).toBeInTheDocument()
    expect(screen.getByText('ui')).toBeInTheDocument()
    expect(screen.getByText('settings')).toBeInTheDocument()
    expect(screen.getByText(/Acceptance criteria/).textContent).toMatch(/Acceptance criteria · 2/)
    expect(screen.getByText('Toggle persists across restarts')).toBeInTheDocument()
  })

  it('description starts collapsed and expands on toggle', () => {
    // jsdom has no layout: simulate a description taller than the clamp.
    const sh = vi.spyOn(HTMLElement.prototype, 'scrollHeight', 'get').mockReturnValue(400)
    render(<AgentSpecDraftCard draft={draft as never} />)
    const toggle = screen.getByRole('button', { name: /Show full description/ })
    fireEvent.click(toggle)
    expect(screen.getByRole('button', { name: /Collapse description/ })).toBeInTheDocument()
    sh.mockRestore()
  })

  it('falls back to the untitled label when the title is blank', () => {
    render(<AgentSpecDraftCard draft={{ ...draft, title: ' ' } as never} />)
    expect(screen.getByText('Untitled spec')).toBeInTheDocument()
  })
})

describe('AgentMessage spec-draft integration', () => {
  it('renders the draft card and strips the raw JSON from the bubble', () => {
    const { container } = render(<AgentMessage role="assistant" content={withDraft} />)
    expect(screen.getByTestId('agent-spec-draft-card')).toBeInTheDocument()
    expect(screen.getByText('Updated the draft with your answer.')).toBeInTheDocument()
    expect(container.textContent).not.toContain('"acceptanceCriteria"')
  })

  it('[spec:agent-spec-framing/create-a-mission-spec-from-its-draft-card] shows the pending chip while a spec-draft block is streaming in', () => {
    render(
      <AgentMessage
        role="assistant"
        content={'Drafting…\n\n```spec-draft\n{ "title": "par'}
        streaming
      />,
    )
    expect(screen.getByTestId('agent-spec-draft-pending')).toBeInTheDocument()
    expect(screen.queryByTestId('agent-spec-draft-card')).not.toBeInTheDocument()
  })

  it('composes with a trailing options block: card + chips, both protocols stripped', () => {
    const content = `${withDraft}\n\n\`\`\`options\n["Looks good — create it", "Change priority"]\n\`\`\``
    render(<AgentMessage role="assistant" content={content} isLast onPickOption={vi.fn()} />)
    expect(screen.getByTestId('agent-spec-draft-card')).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Looks good — create it' })).toBeInTheDocument()
  })
})

describe('one-click creation in the mission chat', () => {
  const repositoryIds = ['repo-api', 'repo-app']
  const content = fence(JSON.stringify({ ...draft, repositoryIds }))
  const props = { role: 'assistant' as const, content, conversationId: 'c1', messageId: 'm-spec', refsProjectId: 'p1', isLatestSpecDraft: true }
  const created: AgentMessageIntent = { kind: 'spec-draft-created', proposalIndex: 0, status: 'created', ticketId: 42, projectId: 'p1', at: 'now' }
  const dismissed: AgentMessageIntent = { kind: 'spec-created-followup', proposalIndex: 0, status: 'dismissed', decision: 'dismissed', at: 'now' }
  const response = (data: unknown, status = 200) => Response.json(data, { status })

  beforeEach(() => resetLocalIntents())

  it('[spec:agent-spec-framing/create-a-mission-spec-from-its-draft-card] [spec:agent-spec-framing/decide-whether-to-assign-a-created-mission-spec] applies the right-aligned draft and compact follow-up layout', () => {
    const { rerender } = render(<AgentMessage {...props} />)
    const create = screen.getByRole('button', { name: 'Create' })
    expect(screen.getByTestId('agent-spec-draft-card')).toContainElement(create.closest('footer'))
    expect(create).toHaveClass('self-end')

    rerender(<AgentMessage {...props} intents={[created]} />)
    const question = screen.getByRole('heading', { name: 'Assign spec #42 to a rail?' })
    const row = question.parentElement
    const followup = row?.parentElement
    const assign = screen.getByRole('button', { name: 'Assign' })
    const discard = screen.getByRole('button', { name: 'Discard' })

    expect(screen.getByTestId('agent-spec-draft-card')).not.toContainElement(question)
    expect(followup).toHaveClass('ms-auto', 'w-fit', 'max-w-full', 'border', 'border-accent-primary/25')
    expect(question.firstElementChild).toHaveClass('bg-accent-primary/10', 'text-accent-primary')
    expect(row).toHaveClass('flex', 'flex-wrap', 'justify-end')
    expect(row).toContainElement(assign)
    expect(assign.parentElement).toHaveClass('flex', 'flex-wrap', 'justify-end')
    expect(assign.parentElement).toContainElement(discard)
  })

  it.each(['', '\n```options\n["Review","Continue"]\n```'])('[spec:agent-spec-framing/create-a-mission-spec-from-its-draft-card] offers Create for inline closing backticks with options %j', (options) => {
    render(<AgentMessage {...props} content={'```spec-draft\n' + JSON.stringify(draft) + '```' + options} />)
    expect(screen.getByText(draft.title)).toBeInTheDocument()
    expect(screen.getByRole('button', { name: 'Create' })).toBeEnabled()
  })

  it('[spec:agent-spec-framing/decide-whether-to-assign-a-created-mission-spec] [spec:agent-spec-framing/create-a-mission-spec-from-its-draft-card] keeps Create usable and hides rail actions when the server disables mission rail cards', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(response({ conversation: { id: 'c1', pinned_project_id: 'p1', missionRailCardsEnabled: false } }, 201))
      .mockResolvedValueOnce(response({ ticket: { id: 42 } }, 201))
    const mission = await createAgentConversation({ pinnedProjectId: 'p1' })
    const { unmount } = render(<AgentMessage {...props} conversationId={mission.id} missionRailCardsEnabled={mission.missionRailCardsEnabled} />)
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await screen.findByText('Spec #42 created')
    expect(screen.queryByRole('button', { name: 'Assign' })).not.toBeInTheDocument()
    unmount()
    resetLocalIntents()

    const assigned: AgentMessageIntent = { ...dismissed, status: 'assigned', decision: 'assigned' }
    render(<AgentMessage {...props} conversationId={mission.id} missionRailCardsEnabled={mission.missionRailCardsEnabled} intents={[created, assigned]} />)
    expect(screen.getByText('Spec #42 created')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: /Play/ })).not.toBeInTheDocument()
    expect(fetch).toHaveBeenCalledTimes(2)
  })

  it('[spec:agent-spec-framing/create-a-mission-spec-from-its-draft-card] only offers Create on the latest settled draft', () => {
    const { rerender } = render(<AgentMessage {...props} />)
    expect(screen.getByRole('button', { name: 'Create' })).toBeEnabled()
    rerender(<AgentMessage {...props} isLatestSpecDraft={false} />)
    expect(screen.getByTestId('agent-spec-draft-card')).toHaveAttribute('data-superseded', 'true')
    expect(screen.queryByRole('button', { name: 'Create' })).not.toBeInTheDocument()
    rerender(<AgentMessage {...props} streaming content={content + '\n```spec-draft\n{"title":'} />)
    expect(screen.getByTestId('agent-spec-draft-pending')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Create' })).not.toBeInTheDocument()
    rerender(<AgentMessage {...props} isStreaming />)
    expect(screen.queryByRole('button', { name: 'Create' })).not.toBeInTheDocument()
  })

  it('[spec:agent-spec-framing/create-a-mission-spec-from-its-draft-card] [spec:explore-spec/commit-endpoint-for-structured-draft] [spec:agent-spec-framing/decide-whether-to-assign-a-created-mission-spec] posts the pinned draft once while busy and freezes when reloaded', async () => {
    let finish!: (value: Response) => void
    vi.mocked(fetch).mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
    const { unmount } = render(<AgentMessage {...props} />)
    const create = screen.getByRole('button', { name: 'Create' })
    fireEvent.click(create)
    expect(screen.getByRole('button', { name: 'Creating…' })).toBeDisabled()
    fireEvent.click(create)
    expect(fetch).toHaveBeenCalledTimes(1)
    const [url, options] = vi.mocked(fetch).mock.calls[0]
    expect(String(url)).toMatch(/\/api\/projects\/p1\/tickets\/from-draft$/)
    const payload = JSON.parse(String(options?.body))
    expect(payload).toMatchObject({ title: draft.title, repositoryIds, agentDraft: { missionId: 'c1', messageId: 'm-spec' } })
    expect(payload).not.toHaveProperty('conversationId')

    finish(response({ ticket: { id: 42 } }, 201))
    await screen.findByText('Spec #42 created')
    expect(screen.getByRole('button', { name: 'Assign' })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Create' })).not.toBeInTheDocument()
    unmount()
    resetLocalIntents()
    render(<AgentMessage {...props} intents={[created]} />)
    expect(screen.getByText('Spec #42 created')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Create' })).not.toBeInTheDocument()
  })

  it('[spec:agent-spec-framing/decide-whether-to-assign-a-created-mission-spec] keeps follow-up actions bound to the project that created the spec', () => {
    const { rerender } = render(<AgentMessage {...props} intents={[created]} />)
    expect(screen.getByRole('button', { name: 'Assign' })).toBeEnabled()
    rerender(<AgentMessage {...props} refsProjectId="p2" intents={[created]} />)
    expect(screen.getByText('Spec #42 created')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Assign' })).not.toBeInTheDocument()
    expect(fetch).not.toHaveBeenCalled()
  })

  it('[spec:agent-spec-framing/create-a-mission-spec-from-its-draft-card] shows the framing warning and keeps network failures retryable', async () => {
    vi.mocked(fetch)
      .mockResolvedValueOnce(response({ code: 'intent_incomplete' }, 409))
      .mockRejectedValueOnce(new Error('offline'))
      .mockResolvedValueOnce(response({ ticket: { id: 42 } }, 201))
    render(<AgentMessage {...props} />)
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('The Intent is incomplete')
    expect(screen.queryByRole('button', { name: 'Assign' })).not.toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not create the spec')
    expect(screen.getByText(draft.title)).toBeInTheDocument()
    fireEvent.click(screen.getByRole('button', { name: 'Create' }))
    await screen.findByText('Spec #42 created')
  })

  it('[spec:agent-spec-framing/decide-whether-to-assign-a-created-mission-spec] discards the follow-up, including on a conflicting retry and after reload', async () => {
    vi.mocked(fetch).mockResolvedValueOnce(response({ message: { intents: [created, dismissed] } }, 409))
    const { unmount } = render(<AgentMessage {...props} intents={[created]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Discard' }))
    await waitFor(() => expect(screen.queryByRole('button', { name: 'Assign' })).not.toBeInTheDocument())
    expect(fetch).toHaveBeenCalledTimes(1)
    expect(screen.getByText('Spec #42 created')).toBeInTheDocument()
    unmount()
    resetLocalIntents()
    render(<AgentMessage {...props} intents={[created, dismissed]} />)
    expect(screen.queryByRole('button', { name: 'Assign' })).not.toBeInTheDocument()
  })

  it('[spec:agent-spec-framing/decide-whether-to-assign-a-created-mission-spec] disables both decisions while saving and retries a failed discard', async () => {
    let finish!: (value: Response) => void
    vi.mocked(fetch)
      .mockImplementationOnce(() => new Promise(resolve => { finish = resolve }))
      .mockResolvedValueOnce(response({ message: { intents: [created, dismissed] } }))
    render(<AgentMessage {...props} intents={[created]} />)

    const assign = screen.getByRole('button', { name: 'Assign' })
    const discard = screen.getByRole('button', { name: 'Discard' })
    fireEvent.click(discard)
    expect(assign).toBeDisabled()
    expect(discard).toBeDisabled()
    fireEvent.click(assign)
    expect(fetch).toHaveBeenCalledTimes(1)

    finish(response({ error: 'unavailable' }, 503))
    expect(await screen.findByRole('alert')).toHaveTextContent('Could not save your choice')
    expect(assign).toBeEnabled()
    expect(discard).toBeEnabled()
    fireEvent.click(discard)
    await waitFor(() => expect(discard).not.toBeInTheDocument())
    expect(fetch).toHaveBeenCalledTimes(2)
    expect(screen.getByText('Spec #42 created')).toBeInTheDocument()
  })

  it('[spec:agent-spec-framing/decide-whether-to-assign-a-created-mission-spec] opens the rail card with the new spec and explicit draft scope selected and waits for Play', async () => {
    const assigned = { ...dismissed, status: 'assigned', decision: 'assigned' }
    vi.mocked(fetch).mockImplementation(async (url) => {
      const endpoint = String(url)
      if (endpoint.endsWith('/intent')) return response({ message: { intents: [created, assigned] } })
      if (endpoint.endsWith('/rails')) return response({ rails: [{ railIndex: 0, ticketIds: [], mode: 'implement' }] })
      // The ticket alone requires only App. API must come from the draft proposal.
      if (endpoint.endsWith('/tickets')) return response({ tickets: [{ id: 42, title: 'Saved spec', status: 'todo', repositoryIds: ['repo-app'] }] })
      if (endpoint.endsWith('/repositories')) return response({ repositories: [
        { id: 'repo-app', name: 'App repo', path: '/app', projectId: 'p1', isPrimary: true, kind: 'git' },
        { id: 'repo-api', name: 'API repo', path: '/api', projectId: 'p1', isPrimary: false, kind: 'git' },
      ] })
      return response({})
    })
    render(<AgentMessage {...props} intents={[created]} />)
    fireEvent.click(screen.getByRole('button', { name: 'Assign' }))
    expect(await screen.findByText(/Saved spec/)).toBeInTheDocument()
    expect(screen.getByRole('checkbox', { name: /API repo/ })).toBeChecked()
    expect(screen.getByRole('button', { name: /Play/ })).toBeEnabled()
    expect(screen.queryByRole('button', { name: 'Assign' })).not.toBeInTheDocument()
    expect(vi.mocked(fetch).mock.calls.filter(([, options]) => options?.method === 'POST' || options?.method === 'PUT')).toEqual([])
  })
})
