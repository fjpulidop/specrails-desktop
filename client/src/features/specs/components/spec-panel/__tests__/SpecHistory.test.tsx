import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '../../../../../test-utils'

const handlers = new Map<string, (raw: unknown) => void>()
vi.mock('../../../../../hooks/useSharedWebSocket', () => {
  const socket = { registerHandler: (id: string, handler: (raw: unknown) => void) => { handlers.set(id, handler) }, unregisterHandler: (id: string) => { handlers.delete(id) }, connectionStatus: 'connected' }
  return { useSharedWebSocket: () => socket }
})
const notifyError = vi.fn(), toastSuccess = vi.fn()
vi.mock('../../../../../lib/notify-error', () => ({ notifyError: (...args: unknown[]) => notifyError(...args) }))
vi.mock('sonner', () => ({ toast: { success: (...args: unknown[]) => toastSuccess(...args) } }))

import type { BringBackPreview, HistoryLine, HistoryView } from '../../../lib/spec-history'
import { SpecHistory } from '../SpecHistory'

const line = (over: Partial<HistoryLine> = {}): HistoryLine => ({ id: 'one', at: '2026-12-20T10:00:00.000Z', actor: 'person', via: 'app', op: 'edited', changed: ['title', 'criteria'], computer: null, kept: true, current: false, ...over })
const view = (changes: HistoryLine[], over: Partial<HistoryView> = {}): HistoryView => ({ changes, total: changes.length, older: 0, unexplained: false, next: null, ...over })
const preview = (over: Partial<BringBackPreview> = {}): BringBackPreview => ({
  way: 'intent', line: line(), version: { title: 'Export customers', criteria: [{ id: 'C1', text: 'There is a button.', kind: 'checkable' }] }, now: { title: 'Export', criteria: [{ id: 'C1', text: 'There is a button.', kind: 'judgement' }] },
  after: { title: 'Export customers' }, differs: ['title', 'criteria'], changes: ['title', 'criteria'], stays: [], expect: 'mark-1', jira: [], ...over,
})

interface Asked { method: string; path: string; body?: unknown }
let asked: Asked[]
/** Answers every call to the history; `answer` decides, by its path without the project. */
function server(answer: (call: Asked) => unknown | { refused: string; status?: number }): void {
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL, init?: RequestInit) => {
    const call = { method: init?.method ?? 'GET', path: String(input).replace(/^.*\/api\/projects\/[^/]+/, ''), ...(init?.body ? { body: JSON.parse(String(init.body)) as unknown } : {}) }
    asked.push(call)
    const given = answer(call) as { refused?: string; status?: number } | undefined
    return new Response(JSON.stringify(given?.refused && typeof given.refused === 'string' ? { error: given.refused, detail: 'as the server says it' } : given ?? {}), { status: typeof given?.refused === 'string' ? given.status ?? 409 : 200, headers: { 'content-type': 'application/json' } })
  }))
}
const changed = vi.fn()
const show = (readOnly = false): void => { render(<SpecHistory projectId="p1" specId={7} readOnly={readOnly} onChanged={changed} />) }
const open = async (): Promise<void> => { fireEvent.click(screen.getByTestId('spec-history-toggle')); await screen.findAllByTestId('spec-history-line') }
const writes = (): Asked[] => asked.filter(({ method }) => method !== 'GET')

beforeEach(() => { asked = []; handlers.clear(); notifyError.mockReset(); toastSuccess.mockReset(); changed.mockReset() })

describe('the history of a Spec', () => {
  it('is closed and asks for nothing until somebody opens it', async () => {
    server(() => view([line()]))
    show()
    expect(screen.getByRole('button', { name: 'History' })).toHaveAttribute('aria-expanded', 'false')
    expect(asked).toEqual([])
    await open()
    expect(asked).toEqual([{ method: 'GET', path: '/tickets/7/history?limit=50' }])
    expect(screen.getByRole('button', { name: 'History' })).toHaveAttribute('aria-expanded', 'true')
  })

  it('says what changed, who did it, from where and on which computer, the newest first', async () => {
    server(() => view([
      line({ id: 'a', op: 'amended', ref: 'A3', changed: ['criteria'], actor: 'person', via: 'companion', current: true }),
      line({ id: 'b', op: 'rules', changed: ['budget', 'aRuleOfTomorrow'], actor: 'specrails', kept: false, computer: { id: 'c2', name: 'Tower' } }),
      line({ id: 'c', op: 'stopped', ref: 'noProgress', changed: [], actor: 'agent', kept: false }),
      line({ id: 'd', op: 'somethingNew', changed: ['title', 'aFieldOfTomorrow', 'outOfScope', 'nonGoals'], actor: 'unknown', computer: { id: 'c2', name: 'Tower' } }),
      line({ id: 'e', op: 'edited', changed: ['title'], kept: false, forgotten: true, via: 'mcp' }),
    ]))
    show()
    await open()
    const said = screen.getAllByTestId('spec-history-line').map((item) => [...item.querySelectorAll('span > span')].map((span) => span.textContent))
    expect(said).toEqual([
      ['Criteria changed: A3', 'You · from your phone · on this computer · As it is now'],
      ['Rules changed: Limit', 'Specrails · Tower'],
      ['Stopped: No progress', 'The agent · on this computer'],
      // What this version has no words for is never shown as a code.
      ['Edited: Title, Out of scope', 'Tower'],
      ['Edited: Title', 'You · through MCP · on this computer · What it said was forgotten'],
    ])
    // Only what is still kept can be looked at.
    expect(screen.getAllByTestId('spec-history-look')).toHaveLength(2)
  })

  it('says that nobody explains how the Spec is, and that there were more changes', async () => {
    server(() => view([line({ op: 'baseline', changed: [] })], { unexplained: true, older: 3 }))
    show()
    await open()
    expect(screen.getByTestId('spec-history-unexplained')).toHaveTextContent('on a computer whose history has not arrived here')
    expect(screen.getByText('3 older changes are not kept any more.')).toBeInTheDocument()
    // One computer only: which one says nothing.
    expect(screen.queryByText(/this computer/)).not.toBeInTheDocument()
  })

  it('goes on from the last line, and reads it all again when the Spec changes', async () => {
    server(({ path }) => path.includes('after=one') ? view([line({ id: 'two', op: 'created' })]) : view([line()], { next: 'one', total: 2 }))
    show()
    await open()
    fireEvent.click(screen.getByTestId('spec-history-more'))
    await waitFor(() => expect(screen.getAllByTestId('spec-history-line')).toHaveLength(2))
    const hear = (frame: unknown): void => { act(() => { for (const handler of handlers.values()) handler(frame) }) }
    const before = asked.length
    hear({ type: 'spec_history_changed', projectId: 'p1', ticketId: 8 }); hear({ type: 'spec_history_changed', projectId: 'p2', ticketId: 7 }); hear({ type: 'ticket_updated', projectId: 'p1', ticket: { id: 9 } })
    expect(asked).toHaveLength(before)
    for (const frame of [{ type: 'spec_history_changed', projectId: 'p1', ticketId: 7 }, { type: 'spec_record_updated', projectId: 'p1', ticketId: 7 }, { type: 'ticket_updated', projectId: 'p1', ticket: { id: 7 } }]) hear(frame)
    await waitFor(() => expect(asked).toHaveLength(before + 3))
  })

  it('says that it could not be read, and tries again', async () => {
    let up = false
    server(() => up ? view([line()]) : { refused: 'internal', status: 500 })
    show()
    fireEvent.click(screen.getByTestId('spec-history-toggle'))
    await screen.findByText('The history could not be read.')
    up = true
    fireEvent.click(screen.getByRole('button', { name: /retry|again/i }))
    await screen.findByTestId('spec-history-line')
  })

  it('clears it only after the person has read what that does and does not do', async () => {
    server(() => view([line()]))
    show()
    await open()
    fireEvent.click(screen.getByTestId('spec-history-clear'))
    expect(screen.getByTestId('spec-history-clear-confirm')).toHaveTextContent('cannot reach copies they have already downloaded')
    expect(writes()).toEqual([])
    fireEvent.click(screen.getByTestId('spec-history-clear-yes'))
    await waitFor(() => expect(writes()).toEqual([{ method: 'DELETE', path: '/tickets/7/history', body: {} }]))
  })
})

describe('a version of the Spec', () => {
  const look = async (first: BringBackPreview, more: (call: Asked) => unknown = () => ({})): Promise<void> => {
    server((call) => call.method !== 'GET' ? more(call) : call.path.includes('/history/one') ? (more(call) as BringBackPreview | undefined)?.way ? more(call) : first : view([line()]))
    show()
    await open()
    fireEvent.click(screen.getByTestId('spec-history-look'))
    await screen.findByTestId('spec-version-dialog')
  }

  it('is compared with what the Spec says now, field by field', async () => {
    await look(preview())
    const fields = await screen.findAllByTestId('spec-version-field')
    expect(fields.map((field) => field.dataset.field)).toEqual(['title', 'criteria'])
    expect(within(fields[0]!).getByTestId('spec-version-then')).toHaveTextContent('Export customers')
    expect(within(fields[0]!).getByTestId('spec-version-now')).toHaveTextContent('Export')
    // The same words, but told by somebody else: it is a difference too.
    expect(within(fields[1]!).getByTestId('spec-version-now')).toHaveTextContent('C1. There is a button. (For you to judge)')
  })

  it('shows how each criterion is shown, what was decided and why, how it will be seen and what to be careful with, by their names', async () => {
    const version = { title: 'Export', criteria: [{ id: 'C1', text: 'There is a button.', kind: 'checkable' as const, shown: 'A test presses it' }], decisions: [{ text: 'With a header', reason: 'They open it in a sheet' }, { text: 'At once' }], seeing: 'Press Export', careful: ['It has names'] }
    await look(preview({ version, now: { title: 'Export' }, differs: ['criteria', 'decisions', 'seeing', 'careful'] }))
    const fields = await screen.findAllByTestId('spec-version-field'), then = fields.map((field) => within(field).getByTestId('spec-version-then').textContent)
    expect(then).toEqual(['C1. There is a button.\nHow it is shown: A test presses it', 'With a header\nThey open it in a sheet\nAt once', 'Press Export', 'It has names'])
    for (const [at, name] of ['Criteria', 'Decisions', 'How it will be seen', 'What to be careful with'].entries()) expect(fields[at]).toHaveTextContent(name)
  })

  it('comes back with the mark of what was shown', async () => {
    await look(preview(), ({ method }) => method === 'POST' ? { way: 'intent', id: 7 } : undefined)
    expect(await screen.findByTestId('spec-version-way')).toHaveTextContent('The whole Intent goes back to this version, as a change of yours.')
    fireEvent.click(screen.getByTestId('spec-version-bring-back'))
    await waitFor(() => expect(screen.queryByTestId('spec-version-dialog')).not.toBeInTheDocument())
    expect(writes()).toEqual([{ method: 'POST', path: '/tickets/7/history/one/bring-back', body: { expect: 'mark-1' } }])
    expect(toastSuccess).toHaveBeenCalledWith('The Spec is back to that version.')
    expect(changed).toHaveBeenCalled()
  })

  it('says of a saved Spec what stays as it is, and what changes in Jira', async () => {
    await look(preview({ way: 'amendments', stays: ['title', 'repositories'], jira: ['priority'] }))
    const way = await screen.findByTestId('spec-version-way')
    expect(way).toHaveTextContent('Only the criteria go back')
    expect(way).toHaveTextContent('What does not go back: Title, Repositories.')
    expect(way).toHaveTextContent('Its Jira issue changes too: Priority.')
  })

  it('stays open and is compared again when the Spec changed meanwhile', async () => {
    await look(preview(), ({ method }) => method === 'POST' ? { refused: 'changed-since' } : undefined)
    fireEvent.click(await screen.findByTestId('spec-version-bring-back'))
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith(expect.any(String), expect.objectContaining({ detail: 'The Spec has changed since you opened this. Look at it again before bringing anything back.' })))
    expect(screen.getByTestId('spec-version-dialog')).toBeInTheDocument()
    await waitFor(() => expect(asked.filter(({ method, path }) => method === 'GET' && path === '/tickets/7/history/one')).toHaveLength(2))
  })

  it('is not brought back while the Spec is built, and says why', async () => {
    await look(preview({ way: 'amendments', refused: { code: 'being-built', detail: 'as the server says it' } }))
    expect(await screen.findByTestId('spec-version-refused')).toHaveTextContent('Stop the build first.')
    expect(screen.getByTestId('spec-version-bring-back')).toBeDisabled()
    expect(screen.queryByTestId('spec-version-way')).not.toBeInTheDocument()
  })

  it('makes a new Intent instead, after its own look', async () => {
    await look(preview({ way: 'amendments', refused: { code: 'being-built', detail: '' } }), ({ method, path }) => method === 'POST' ? { way: 'new', id: 12 } : path.endsWith('?asNew=1') ? preview({ way: 'new', expect: 'mark-new' }) : undefined)
    fireEvent.click(await screen.findByTestId('spec-version-new'))
    await waitFor(() => expect(screen.getByTestId('spec-version-way')).toHaveTextContent('This version becomes a new Intent, and this Spec stays as it is.'))
    fireEvent.click(screen.getByRole('button', { name: 'Make a new Intent' }))
    await waitFor(() => expect(writes()).toEqual([{ method: 'POST', path: '/tickets/7/history/one/bring-back', body: { expect: 'mark-new', asNew: true } }]))
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Intent #12 was made with that version.'))
  })

  it('is forgotten only after the person has read what that does not reach', async () => {
    await look(preview())
    fireEvent.click(await screen.findByTestId('spec-version-forget'))
    expect(screen.getByTestId('spec-version-forget-confirm')).toHaveTextContent('If it was a password, change it.')
    expect(writes()).toEqual([])
    fireEvent.click(screen.getByTestId('spec-version-forget-yes'))
    await waitFor(() => expect(writes()).toEqual([{ method: 'POST', path: '/tickets/7/history/one/forget', body: {} }]))
    await waitFor(() => expect(screen.queryByTestId('spec-version-dialog')).not.toBeInTheDocument())
  })

  it('is only read where another computer has the Spec', async () => {
    server(({ path }) => path.includes('/history/one') ? preview() : view([line()]))
    show(true)
    await open()
    expect(screen.queryByTestId('spec-history-clear')).not.toBeInTheDocument()
    fireEvent.click(screen.getByTestId('spec-history-look'))
    expect(await screen.findAllByTestId('spec-version-field')).toHaveLength(2)
    for (const id of ['spec-version-bring-back', 'spec-version-new', 'spec-version-forget', 'spec-version-way']) expect(screen.queryByTestId(id)).not.toBeInTheDocument()
  })
})
