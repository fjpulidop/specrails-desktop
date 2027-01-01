import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, screen, waitFor, within } from '../../../../../test-utils'

vi.mock('../../../../../hooks/useSharedWebSocket', async () => ({ useSharedWebSocket: (await import('./fake-socket')).useFakeSocket }))
const notifyError = vi.fn()
vi.mock('../../../../../lib/notify-error', () => ({ notifyError: (...args: unknown[]) => notifyError(...args) }))
const toastInfo = vi.fn()
vi.mock('sonner', () => ({ toast: { info: (...args: unknown[]) => toastInfo(...args), success: vi.fn() } }))
let projects: unknown[] = []
vi.mock('../../../../../hooks/useDesktop', () => ({ useDesktop: () => ({ activeProjectId: 'p1', projects }) }))

import { appAttention } from '../../../../../lib/attention/app-attention'
import type { AttentionEvent } from '../../../../../lib/attention/attention-center'
import { OPEN_MISSION_EVENT } from '../../../../../lib/mission-events'
import { agreementStore } from '../../../lib/agreement-store'
import { specSummariesStore } from '../../../lib/spec-summaries-store'
import type { SpecRecord } from '../../../lib/spec-record'
import { SpecPanel } from '../../spec-panel/SpecPanel'
import { specRecord, summaryOf } from '../../spec-panel/__tests__/spec-panel-fixtures'
import { KeptAgreements } from '../KeptAgreements'
import { accepts, agreed, asked, becomes, begin, beingRead, card, end, goesOn, leave, mark, note, person, press, presses, read, reading, saved, settled, state, takenBack, typeIn, windowWith, type Answers } from './card-harness'
import { fakeSocket } from './fake-socket'
import { archived, intentHost, intentRecord, intentStanding, separator } from './intent-fixtures'

let opened: string[], told: AttentionEvent[]
const hearOpen = ((event: CustomEvent<{ conversationId: string }>) => { opened.push(event.detail.conversationId) }) as EventListener
beforeEach(() => {
  begin()
  notifyError.mockReset(); toastInfo.mockReset(); projects = []; opened = []; told = []
  window.addEventListener(OPEN_MISSION_EVENT, hearOpen)
  vi.spyOn(appAttention, 'dispatch').mockImplementation(async (event) => { told.push(event); return 'none' })
})
afterEach(() => { end(); window.removeEventListener(OPEN_MISSION_EVENT, hearOpen) })

const repository = (id: string, name: string, kind = 'git'): object => ({ id, projectId: 'p1', name, path: `/shop/${name}`, isPrimary: id === 'r1', kind, integrationBranch: null, addedAt: '' })
const withoutCommits = (hasFiles: boolean) => ({ ...read(), noCommits: [{ id: 'r1', name: 'web', hasFiles }] })
const shop = (...repositories: object[]): object => ({ id: 'p1', name: 'Shop', slug: 'shop', path: '/shop', added_at: '', repositories })

describe('the one gesture', () => {
  it('accepts what they have in front and builds it there, with them', async () => {
    const host = await card(read({}, 'v1'), accepts())
    press('spec-intent-build')
    await waitFor(() => expect(state()).toBe('building'))
    expect(host.calls).toEqual([{ method: 'POST', path: '/tickets/7/record/agree', body: { then: 'live', seen: 'v1', press: expect.any(String) } }])
    expect(opened).toEqual([])
  })

  it('takes them to its mission when it was pressed somewhere else', async () => {
    await card(read(), accepts(), null)
    press('spec-intent-build')
    await waitFor(() => expect(opened).toEqual(['conv-1']))
  })

  it('leaves it to build alone, and leaves them where they were', async () => {
    const host = await card(read(), accepts('conv-9'), null)
    press('spec-intent-alone')
    await waitFor(() => expect(state()).toBe('building'))
    expect(agreed(host)).toEqual([{ then: 'alone', seen: 'v2' }])
    expect(opened).toEqual([])
  })

  it('only saves it, ready to be built whenever they want', async () => {
    const host = await card(read(), accepts())
    press('spec-intent-save')
    await waitFor(() => expect(state()).toBe('saved'))
    expect(agreed(host)).toEqual([{ then: 'save', seen: 'v2' }])
    expect(screen.getByTestId('spec-panel-build')).toBeInTheDocument()
  })

  it('leaves them at the beginning of what comes in its place, and so does undoing it', async () => {
    const brought = vi.mocked(HTMLElement.prototype.scrollIntoView), beginning = (testId: string): void => {
      const header = screen.getByTestId(testId).closest('header')
      expect(document.activeElement).toBe(header)
      expect(brought.mock.contexts.at(-1)).toBe(header)
    }
    await card(intentStanding(intentRecord()), (call, host) => {
      if (call.path.endsWith('/agree')) host.now = saved({}, { undoable: true })
      if (call.path.endsWith('/undo')) host.now = intentStanding(intentRecord())
      return undefined
    })
    screen.getByTestId('spec-intent-save').focus()
    press('spec-intent-save')
    await waitFor(() => expect(state()).toBe('saved'))
    beginning('spec-panel-title')
    screen.getByTestId('spec-undo-agree').focus()
    press('spec-undo-agree')
    await waitFor(() => expect(state()).toBe('intent'))
    beginning('spec-intent-title')
  })

  it('has the limits right before what they are the limits of', async () => {
    await card(read(), accepts())
    expect([...screen.getByTestId('spec-intent-gesture').querySelectorAll('button')].map((button) => button.textContent)).toEqual(['Just save it', 'When and limits…', 'Leave it to build alone', 'Build it now'])
  })

  it('counts the questions that go with their recommended answer', async () => {
    const host = await card(read({ openQuestions: [separator(), separator({ question: 'What is the file called?' })] }), accepts())
    expect(note()).toHaveTextContent('With 2 recommended answers')
    press('spec-intent-build')
    await waitFor(() => expect(agreed(host)).toHaveLength(1))
  })

  it('waits for the answer nobody can recommend, and takes them to it', async () => {
    const host = await card(intentStanding(intentRecord({ openQuestions: [separator(), archived()] }), { stage: 'asks' }), accepts())
    const build = screen.getByTestId('spec-intent-build')
    expect(build).toHaveAttribute('aria-disabled', 'true')
    expect(build).toHaveAccessibleDescription('It waits for your answer to one question')
    press('spec-intent-build')
    await settled()
    expect(agreed(host)).toEqual([])
    expect(within(screen.getAllByTestId('spec-intent-question')[1]!).getAllByTestId('spec-intent-option')[0]).toHaveFocus()
  })

  it('says what is missing, and takes them to where it is written', async () => {
    const host = await card(intentStanding(intentRecord({ outcome: '' }), { stage: 'incomplete' }), accepts())
    expect(screen.getByTestId('spec-intent-save')).toHaveAccessibleDescription('It does not say what will be true when it is done.')
    press('spec-intent-save')
    await settled()
    expect(agreed(host)).toEqual([])
    expect(screen.getByTestId('spec-intent-outcome')).toHaveFocus()
  })

  it('is off while Auto Check goes on with all of it by itself', async () => {
    const host = await card(intentStanding(intentRecord({ autoCheck: { state: 'running', pass: 1, maxPasses: 2, startedAt: '', changes: [] } })), accepts())
    for (const button of ['spec-intent-build', 'spec-intent-alone', 'spec-intent-save']) press(button)
    await settled()
    expect(agreed(host)).toEqual([])
    expect(note()).toHaveTextContent('Auto Check is on it, and saves it when it ends')
    press('spec-auto-check-stop')
    await waitFor(() => expect(host.calls.map((call) => call.path)).toEqual(['/tickets/7/record/auto-check/stop']))
  })

  it('only saves in a project with nothing in Git', async () => {
    projects = [shop(repository('r1', 'web', 'folder'))]
    const host = await card(read(), accepts())
    expect(note()).toHaveTextContent('To build it, this project needs a Git repository. Add one in the project’s settings')
    press('spec-intent-build'); press('spec-intent-alone')
    await settled()
    expect(agreed(host)).toEqual([])
    press('spec-intent-save')
    await waitFor(() => expect(agreed(host)).toEqual([{ then: 'save', seen: 'v2' }]))
  })

  it('says before they press that nobody has committed yet, and makes the first commit there', async () => {
    projects = [shop(repository('r1', 'web'))]
    const fix = () => screen.getByTestId('spec-cannot-build-fix')
    const host = await card(withoutCommits(false), (call, host) => {
      if (!call.path.endsWith('/git/initial-commit')) return accepts()(call, host)
      host.now = read()
      return { status: 201, body: { sha: 'a'.repeat(40) } }
    })
    expect(note()).toHaveTextContent('There is no commit yet in web, and a build starts from one.')
    press('spec-intent-build'); press('spec-intent-alone')
    await settled()
    expect(agreed(host)).toEqual([])
    expect(fix()).toHaveTextContent('Make the first commit')
    fireEvent.click(fix())
    await waitFor(() => expect(screen.getByTestId('spec-intent-build')).not.toHaveAttribute('aria-disabled'))
    expect(host.calls.map(({ method, path }) => `${method} ${path}`)).toEqual(['POST /repositories/r1/git/initial-commit'])
    expect(screen.queryByTestId('spec-cannot-build-fix')).not.toBeInTheDocument()
    press('spec-intent-build')
    await waitFor(() => expect(agreed(host)).toEqual([{ then: 'live', seen: 'v2' }]))
  })

  it('says what a first commit made from here leaves out, and why it could not be made', async () => {
    projects = [shop(repository('r1', 'web'))]
    await card(withoutCommits(true), (call) => call.path.endsWith('/git/initial-commit') ? { status: 409, body: { error: 'git_identity_missing', detail: 'Git has no author identity.' } } : undefined)
    expect(note()).toHaveTextContent('An empty one leaves out the files in its folder: if the agent needs them, commit them yourself. Make an empty one')
    fireEvent.click(screen.getByTestId('spec-cannot-build-fix'))
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith('That could not be done', expect.objectContaining({ detail: 'Git does not know yet who you are on this computer. Set your name and email in it (user.name and user.email), and try again.' })))
  })

  it('looks again when they come back: they may have committed somewhere else', async () => {
    projects = [shop(repository('r1', 'web'))]
    const host = await card(withoutCommits(false), accepts())
    host.now = read()
    act(() => { window.dispatchEvent(new Event('focus')) })
    await waitFor(() => expect(screen.queryByTestId('spec-cannot-build-fix')).not.toBeInTheDocument())
  })

  it('does not build a second one with them in the mission that is building another: it can go alone', async () => {
    const host = await card(read(), (call, host) => call.path === '/spec-records' ? undefined : accepts('conv-9')(call, host))
    act(() => { specSummariesStore.apply('p1', summaryOf(specRecord({ id: 5, state: 'building', mode: 'live' }))) })
    await waitFor(() => expect(note()).toHaveTextContent('This mission is building #5: deliver it first, or let this one build alone'))
    press('spec-intent-build')
    await settled()
    expect(agreed(host)).toEqual([])
    press('spec-intent-alone')
    await waitFor(() => expect(agreed(host)).toEqual([{ then: 'alone', seen: 'v2' }]))
  })
})

describe('a step of a chain, on its card', () => {
  const member = (id: number, state: string) => ({ id, title: `Spec ${id}`, state, criteria: { total: 1, proven: 0 }, finished: false })
  const inChain = (state: 'draft' | 'running', ...members: Array<ReturnType<typeof member>>): Answers => (call, host) => call.path === '/spec-chains'
    ? { body: { chains: [{ id: 'K3', name: 'Customers', state, standing: state === 'running' ? 'asks' : 'plan', current: members[0]!.id, total: members.length, done: 0, createdAt: '', updatedAt: '', members }] } } : accepts()(call, host)
  const others = (): string[] => ['spec-intent-build', 'spec-intent-alone', 'spec-intent-limits'].filter((id) => screen.queryByTestId(id))

  it.each([
    ['of one that runs', inChain('running', member(7, 'intent')), 'The chain “Customers” starts it when its turn comes.'],
    ['of a plan with another one before it', inChain('draft', member(6, 'saved'), member(7, 'intent')), 'It comes after #6 in its chain “Customers”: its Specs are built in order.'],
  ])('%s is agreed to for its turn, and there is nothing else to press', async (_which, answer, says) => {
    const host = await card(read(), answer)
    await waitFor(() => expect(screen.getByTestId('spec-intent-save')).toHaveTextContent('Build it in its turn'))
    expect([others(), note().textContent]).toEqual([[], says])
    press('spec-intent-save')
    await waitFor(() => expect(agreed(host)).toEqual([{ then: 'save', seen: 'v2' }]))
  })

  it('keeps every way of the gesture when it is the one the plan starts with', async () => {
    await card(read(), inChain('draft', member(7, 'intent'), member(8, 'intent')))
    await screen.findByText('Customers')
    expect(others()).toHaveLength(3)
    expect(screen.getByTestId('spec-intent-save')).toHaveTextContent('Just save it')
  })

  it('says that the yes they gave to the whole plan waits for this answer, and lets go of it with the same press', async () => {
    const asks = intentStanding(intentRecord({ openQuestions: [archived()] }), { stage: 'asks', version: 'v2' })
    const host = await card({ ...asks, kept: { then: 'save', asks: true } }, inChain('running', member(7, 'intent')))
    await waitFor(() => expect(screen.getByTestId('spec-intent-save')).toHaveTextContent('As soon as you answer'))
    expect(screen.getByTestId('spec-intent-save')).toHaveAttribute('aria-pressed', 'true')
    expect(note()).toHaveTextContent('You have said yes already: answer this and it goes on. Press again if you think better of it')
    press(within(note()).getByRole('button'))
    await waitFor(() => expect(screen.getAllByTestId('spec-intent-option')[0]).toHaveFocus())
    press('spec-intent-save')
    await waitFor(() => expect(takenBack(host)).toEqual([{ waiting: true }]))
    await waitFor(() => expect(note()).toHaveTextContent('It waits for your answer to one question'))
  })
})

describe('the difference between building it with them and leaving it alone', () => {
  const ways = (): string[] => screen.queryByTestId('spec-intent-ways') ? within(screen.getByTestId('spec-intent-ways')).getAllByRole('listitem').map((item) => item.textContent!.replace(/\s+/g, ' ')) : []

  it('is told beside the gesture to whoever has never built anything: who answers, and what happens at the end', async () => {
    await card(read(), accepts())
    await waitFor(() => expect(ways()).toEqual([
      'Build it now With you: the agent asks you whatever comes up, and delivers when you say so.',
      'Leave it to build alone On a rail: the agent decides whatever comes up, writes down why, and delivers on its own.',
    ]))
  })

  it('goes on being told after they only save one, and not once they have built one', async () => {
    const host = await card(read(), accepts())
    await waitFor(() => expect(ways()).toHaveLength(2))
    press('spec-intent-save')
    await waitFor(() => expect(state()).toBe('saved'))
    await becomes(host, read())
    expect(ways()).toHaveLength(2)
    press('spec-intent-build')
    await waitFor(() => expect(state()).toBe('building'))
    await becomes(host, read())
    expect(ways()).toEqual([])
  })

  it('is not told where a Spec of the project has been built', async () => {
    await card(read(), accepts())
    await waitFor(() => expect(ways()).toHaveLength(2))
    act(() => { specSummariesStore.apply('p1', summaryOf(specRecord({ id: 5, state: 'closed', mode: 'alone' }))) })
    expect(ways()).toEqual([])
  })
})

describe('pressed while it is being read', () => {
  it('waits in Specrails, says so, and is done when it has been read', async () => {
    const host = await card(beingRead(), accepts())
    const build = screen.getByTestId('spec-intent-build')
    press('spec-intent-build')
    await settled()
    expect(agreed(host)).toEqual([{ then: 'live', seen: 'v1' }])
    expect(build).toHaveTextContent('As soon as it is read')
    expect(build).toHaveAttribute('aria-pressed', 'true')
    expect(note()).toHaveTextContent('Press again if you think better of it')
    // The agent settles what came up without changing what they agreed to.
    await becomes(host, { ...intentStanding(intentRecord({ reading: { ...reading, state: 'settling' }, marks: [mark] }), { stage: 'checking' }), kept: { then: 'live' } })
    expect(build).toHaveTextContent('As soon as it is read')
    await goesOn(host)
    expect(state()).toBe('building')
    expect([agreed(host), agreementStore.read('p1', 7), told]).toEqual([[{ then: 'live', seen: 'v1' }], null, []])
  })

  it('waits the same when nobody has read it yet', async () => {
    const host = await card(intentStanding(intentRecord({ reading: undefined }), { stage: 'unread' }), accepts())
    press('spec-intent-alone')
    await waitFor(() => expect(screen.getByTestId('spec-intent-alone')).toHaveTextContent('As soon as it is read'))
    await goesOn(host)
    expect([state(), agreed(host)]).toEqual(['building', [{ then: 'alone', seen: 'v1' }]])
  })

  it('stays given while what reads it is away: says why and when it is tried again, and goes on then', async () => {
    const host = await card(beingRead(), accepts())
    press('spec-intent-alone'); await settled()
    const at = new Date(2026, 11, 22, 23, 14).toISOString()
    await becomes(host, { ...intentStanding(intentRecord({ reading: { ...reading, state: 'failed', why: 'network', detail: "API Error: Can't reach the API server" } }), { stage: 'failed' }), kept: { then: 'alone', why: 'network', again: at } })
    expect(screen.getByTestId('spec-intent-failed-why')).toHaveTextContent(/^Nothing you did caused it\. There is no connection to the provider\. Your yes stays\. Next try at 23:14: once it is read, it goes on by itself\.$/)
    const alone = screen.getByTestId('spec-intent-alone')
    expect([alone.getAttribute('aria-pressed'), alone.textContent, note().textContent]).toEqual(['true', 'As soon as it is read', 'Press again if you think better of it'])
    expect(told).toEqual([])
    // They can have it tried now.
    press('spec-intent-check'); await settled()
    expect(asked(host)).toContain('check')
    await goesOn(host)
    expect([state(), agreed(host), told]).toEqual(['building', [{ then: 'alone', seen: 'v1' }], []])
  })

  it('is over, and they are told, when it could not be read for something that does not pass', async () => {
    const host = await card(beingRead(), accepts())
    press('spec-intent-build'); await settled()
    await becomes(host, { ...intentStanding(intentRecord({ reading: { ...reading, state: 'failed', detail: 'The model did not answer.' } }), { stage: 'failed' }), kept: null })
    await waitFor(() => expect(screen.getByTestId('spec-intent-build')).toHaveTextContent('Build it now'))
    expect(told).toEqual([expect.objectContaining({ title: 'An Intent needs you before it goes on' })])
  })

  it('is taken back with the same button, and changed for another of the three', async () => {
    const host = await card(beingRead(), accepts())
    press('spec-intent-build'); await settled()
    press('spec-intent-build'); await settled()
    expect(takenBack(host)).toEqual([{ waiting: true }])
    expect(screen.getByTestId('spec-intent-build')).not.toHaveAttribute('aria-pressed')
    expect(screen.getByTestId('spec-intent-build')).toHaveTextContent('Build it now')
    press('spec-intent-build'); await settled()
    press('spec-intent-save'); await settled()
    expect(screen.getByTestId('spec-intent-build')).toHaveAttribute('aria-pressed', 'false')
    expect(screen.getByTestId('spec-intent-save')).toHaveAttribute('aria-pressed', 'true')
    // Given again it is another one, and Specrails is told which.
    expect(agreed(host)).toEqual([{ then: 'live', seen: 'v1' }, { then: 'live', seen: 'v1' }, { then: 'save', seen: 'v1' }])
    expect(new Set(presses(host)).size).toBe(3)
    await goesOn(host)
    expect(state()).toBe('saved')
  })

  it('is one press when it comes twice at once: the second does not take back the first', async () => {
    const host = await card(beingRead(), accepts())
    press('spec-intent-build'); fireEvent.click(screen.getByTestId('spec-intent-build')); await settled()
    expect(screen.getByTestId('spec-intent-build')).toHaveTextContent('As soon as it is read')
    expect([agreed(host).length, takenBack(host)]).toEqual([1, []])
  })

  it('on the phone, or said in words, is shown here too, and taken back or changed for another', async () => {
    const host = await card({ ...beingRead(), kept: { then: 'live' } }, accepts())
    expect(screen.getByTestId('spec-intent-build')).toHaveTextContent('As soon as it is read')
    expect(note()).toHaveTextContent('Press again if you think better of it')
    press('spec-intent-build')
    await waitFor(() => expect(screen.getByTestId('spec-intent-build')).toHaveTextContent('Build it now'))
    expect(takenBack(host)).toEqual([{ waiting: true }])
    await becomes(host, { ...beingRead(), kept: { then: 'live' } })
    press('spec-intent-save')
    await waitFor(() => expect(screen.getByTestId('spec-intent-save')).toHaveAttribute('aria-pressed', 'true'))
    expect(agreed(host)).toEqual([{ then: 'save', seen: 'v1' }])
    await goesOn(host)
    expect(state()).toBe('saved')
  })

  it('taken back somewhere else, or given there for another of the three, is not shown as it was', async () => {
    const host = await card(beingRead(), accepts())
    press('spec-intent-build'); await settled()
    await becomes(host, { ...beingRead(), kept: { then: 'save' } })
    expect(screen.getByTestId('spec-intent-save')).toHaveAttribute('aria-pressed', 'true')
    expect(screen.getByTestId('spec-intent-build')).toHaveAttribute('aria-pressed', 'false')
    press('spec-intent-build'); await settled()
    await becomes(host, { ...beingRead(), kept: null })
    // It may be about to be saved, so it is looked at once more before it is let go of.
    await waitFor(() => { person.passes(1_000); expect(screen.getByTestId('spec-intent-build')).toHaveTextContent('Build it now') }, { timeout: 3_000 })
    expect(told).toEqual([])
  })

  it('is not done with words they did not have in front: it says so, shows them, and waits for another press', async () => {
    const host = await card(beingRead(), accepts())
    press('spec-intent-build'); await settled()
    const criteria = intentRecord().criteria.map((criterion) => criterion.id === 'C3' ? { ...criterion, text: 'With no customer in the list, Export is off and says “There is nothing to export”.' } : criterion)
    await becomes(host, read({ criteria }))
    expect(state()).toBe('intent')
    expect(note()).toHaveTextContent('It has just changed. Read it again before you go on')
    const changed = screen.getAllByTestId('spec-intent-criterion')[2]!
    expect(changed).toHaveAttribute('data-fresh', 'changed')
    expect(within(changed).getByRole('button')).toHaveFocus()
    press('spec-intent-build')
    await waitFor(() => expect(state()).toBe('building'))
    expect(agreed(host)).toEqual([{ then: 'live', seen: 'v1' }, { then: 'live', seen: 'v2' }])
  })

  const reworded = (id: string, over: object): Partial<SpecRecord> => ({ criteria: intentRecord().criteria.map((criterion) => criterion.id === id ? { ...criterion, ...over } : criterion) })
  it.each<[what: string, had: Partial<SpecRecord>, says: Partial<SpecRecord>, where: string, marked: string]>([
    ['what it is called', {}, { title: 'Download the customers' }, '[data-part="title"]', 'Changed It used to be called: Export the customers'],
    ['what it will do', {}, { outcome: 'Another thing.' }, '[data-part="outcome"]', `Changed It used to say: ${intentRecord().outcome}`],
    ['the answer that stands', { openQuestions: [separator()] }, { openQuestions: [separator({ options: [{ text: 'Semicolon' }, { text: 'Comma', recommended: true }] })] }, '[data-testid="spec-intent-question"]', 'It used to say: Semicolon'],
    ['how a criterion is shown', {}, reworded('C2', { shown: 'Look at it.' }), '[data-criterion-id="C2"]', 'Changed'],
    ['who judges a criterion', {}, reworded('C3', { kind: 'judgement' }), '[data-criterion-id="C3"]', 'Changed'],
    ['what its last criteria wait for', {}, { completes: 'which columns the file has' }, '[data-part="completes"]', 'New'],
    ['how they will see it', {}, { seeing: 'Open the file.' }, '[data-part="seeing"]', `Changed It used to say: ${intentRecord().seeing}`],
    ['how it looks', { sketch: { hash: 'h1', at: '' } }, { sketch: { hash: 'h2', at: '' } }, '[data-testid="spec-intent-sketch"]', 'Changed'],
    ['where it is built', { repositoryIds: ['r1'] }, { repositoryIds: ['r2'] }, '[data-testid="spec-repositories"] [data-part]', 'Changed It used to say: web'],
    ['something folded', {}, { outOfScope: ['The Excel format (.xlsx).'] }, '[data-testid="spec-intent-fold-outOfScope"]', 'Changed'],
    ['a danger nobody had said', {}, { careful: ['They asked to be forgotten.'] }, '[data-testid="spec-intent-careful"] li', 'New'],
  ])('is not done either when what changed is %s, and it is marked where it is', async (_what, over, says, where, marked) => {
    projects = [shop(repository('r1', 'web'), repository('r2', 'api'))]
    const had = { repositoryIds: ['r1'], ...over }
    const host = await card(beingRead(had), (call, host) => call.path.endsWith('/sketch') ? { body: { html: '<h1>Customers</h1>', hash: 'h1' } } : accepts()(call, host))
    await settled()
    press('spec-intent-build'); await settled()
    expect(screen.getByTestId('spec-intent-card').querySelector('[data-fresh]')).toBeNull()
    await becomes(host, read({ ...had, ...says }))
    expect(state()).toBe('intent')
    expect(note()).toHaveTextContent('It has just changed. Read it again before you go on')
    const place = screen.getByTestId('spec-intent-card').querySelector(where)
    expect(place).toHaveAttribute('data-fresh')
    expect(place).toHaveTextContent(marked)
    expect(place!.contains(document.activeElement)).toBe(true)
  })

  it('says that something was taken out of it when nothing that is left can say it, and takes them to its beginning', async () => {
    const host = await card(beingRead(), accepts())
    press('spec-intent-build'); await settled()
    await becomes(host, read({ criteria: intentRecord().criteria.slice(1) }))
    expect(state()).toBe('intent')
    expect(note()).toHaveTextContent('Something was taken out of it. Read it again before you go on')
    expect(screen.getByTestId('spec-intent-card').querySelector('header')).toHaveFocus()
  })

  it('is done with the repositories they choose while it waits: that change is theirs', async () => {
    projects = [shop(repository('r1', 'web'), repository('r2', 'api'))]
    const host = await card(beingRead({ repositoryIds: ['r1'] }), (call, host) => {
      if (call.path.endsWith('/record/repositories')) host.now = { ...beingRead({ repositoryIds: ['r1', 'r2'] }), kept: null }
      return accepts()(call, host)
    })
    press('spec-intent-build'); await settled()
    press(screen.getByRole('button', { name: 'api' }))
    await waitFor(() => expect(screen.getByRole('button', { name: 'api' })).toHaveAttribute('aria-pressed', 'true'))
    expect(screen.getByTestId('spec-intent-card').querySelector('[data-fresh]')).toBeNull()
    // It comes back before the change gets there, and goes again with it.
    await waitFor(() => expect(asked(host)).toEqual(['agree', 'undo', 'repositories', 'agree']))
    expect(takenBack(host)).toEqual([{ waiting: true }])
    await goesOn(host, { repositoryIds: ['r1', 'r2'] })
    expect(state()).toBe('building')
  })

  it('is not done with a decision they did not have in front either: folded as it is in a small change, it opens', async () => {
    const host = await card(beingRead({}, true), accepts())
    press('spec-intent-build'); await settled()
    await becomes(host, read({ decisions: intentRecord().decisions.map((decision) => decision.id === 'D2' ? { ...decision, text: 'The file is always named customers.csv.' } : decision) }, 'v2', true))
    expect(note()).toHaveTextContent('It has just changed. Read it again before you go on')
    const changed = screen.getAllByTestId('spec-intent-decision').filter((row) => row.dataset.fresh === 'changed')
    expect(changed.map((row) => row.textContent)).toEqual([expect.stringContaining('The file is always named customers.csv.')])
    expect(within(changed[0]!).getAllByRole('button')[0]).toHaveFocus()
    expect(state()).toBe('intent')
  })

  it('gives way to a question that came up, and only that one', async () => {
    const host = await card(beingRead(), accepts())
    press('spec-intent-build'); await settled()
    await becomes(host, intentStanding(intentRecord({ openQuestions: [archived()] }), { stage: 'asks', version: 'v2' }))
    expect([state(), told.length]).toEqual(['intent', 1])
    expect(screen.getByTestId('spec-intent-state-words')).toHaveTextContent('One question waits for you')
  })

  it('tells them where they are when it could not go on, and not when they have it in front', async () => {
    const host = await card(beingRead(), accepts())
    press('spec-intent-build'); await settled()
    person.see(false)
    await becomes(host, read({ outcome: 'Another thing.' }))
    expect(told).toHaveLength(1)
    expect(told[0]).toMatchObject({ category: 'question', projectId: 'p1', title: 'An Intent changed while it was being read', body: 'Export the customers' })
    const looking = { appFocused: true } as Parameters<NonNullable<AttentionEvent['isOnScreen']>>[0]
    expect(told[0]!.isOnScreen!(looking)).toBe(false)
    told[0]!.open!()
    expect(opened).toEqual(['conv-1'])
    person.see(true)
    expect(told[0]!.isOnScreen!(looking)).toBe(true)
  })

  it('goes on in a window where its card is not there any more, and one that comes later says how it stands', async () => {
    const host = intentHost(beingRead(), accepts())
    const { rerender } = render(windowWith('conv-1'))
    await screen.findByTestId('spec-intent-card')
    press('spec-intent-alone'); await settled()
    rerender(<><KeptAgreements /></>)
    rerender(windowWith('conv-1'))
    expect(await screen.findByTestId('spec-intent-alone')).toHaveTextContent('As soon as it is read')
    rerender(<><KeptAgreements /></>)
    await goesOn(host)
    await waitFor(() => expect(agreementStore.read('p1', 7)).toBeNull())
    expect([agreed(host), told]).toEqual([[{ then: 'alone', seen: 'v1' }], []])
  })

  it('is looked at again when the connection is back: what came of it may have been missed', async () => {
    const host = await card(beingRead(), accepts())
    press('spec-intent-build'); await settled()
    fakeSocket.status('disconnected')
    host.now = read({ outcome: 'Another thing.' })
    await settled()
    expect(screen.getByTestId('spec-intent-build')).toHaveTextContent('As soon as it is read')
    fakeSocket.status('connected')
    await waitFor(() => expect(note()).toHaveTextContent('It has just changed. Read it again before you go on'))
    expect(told).toHaveLength(1)
  })
})

describe('what stands in the way of the gesture', () => {
  const refuses = (code: string, more: object = {}, times = 1): Answers => {
    let left = times
    return (call, host) => call.path !== '/tickets/7/record/agree' || left-- <= 0 ? accepts()(call, host) : { status: 409, body: { error: code, detail: '', ...more } }
  }

  it('is what the reading left when nobody had read it: it opens, and the same press again goes on without it', async () => {
    const host = await card(intentStanding(intentRecord({ reading: undefined }), { stage: 'unread', version: 'v1' }), (call, host) => {
      const answer = refuses('not-sufficient', { details: ['M1'] }, agreed(host).length === 1 ? 1 : 0)(call, host)
      if (answer?.status === 409) host.now = read({ marks: [mark], readerSeen: {} })
      return answer
    })
    press('spec-intent-build')
    await waitFor(() => expect(note()).toHaveTextContent('Auto Check would still change one thing. Press again to go on with it as it is'))
    expect(screen.getByTestId('spec-mark')).toHaveTextContent('Nothing says what “says why” is.')
    expect(state()).toBe('intent')
    press('spec-intent-build')
    await waitFor(() => expect(state()).toBe('building'))
    expect(agreed(host)).toEqual([{ then: 'live', seen: 'v1' }, { then: 'live', seen: 'v2' }])
  })

  it('is what the reading left while the press waited for it, and nothing is sent until they have seen it', async () => {
    const host = await card(beingRead({ marks: [mark] }), accepts())
    expect(screen.queryByTestId('spec-mark')).toBeNull()
    press('spec-intent-alone')
    await becomes(host, read({ marks: [mark], readerSeen: {} }))
    expect(note()).toHaveTextContent('Auto Check would still change one thing. Press again to go on with it as it is')
    expect([screen.getByTestId('spec-mark').textContent?.includes('Nothing says what “says why” is.'), agreed(host)]).toEqual([true, []])
    press('spec-intent-alone')
    await waitFor(() => expect(state()).toBe('building'))
    expect(agreed(host)).toEqual([{ then: 'alone', seen: 'v2' }])
  })

  it('is that in a small change too, where the rest is folded: it opens for it', async () => {
    const host = await card(beingRead({ marks: [mark] }, true), accepts())
    press('spec-intent-build')
    await becomes(host, read({ marks: [mark], readerSeen: {} }, 'v2', true))
    expect(screen.getByTestId('spec-intent-details')).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByTestId('spec-mark')).toHaveTextContent('Nothing says what “says why” is.')
    expect(screen.getByTestId('spec-intent-fold-check')).toHaveFocus()
  })

  it('is that it had changed a moment before, somewhere else', async () => {
    const host = await card(read({}, 'v1'), (call, host) => {
      const answer = refuses('changed-since', {}, agreed(host).length === 1 ? 1 : 0)(call, host)
      if (answer?.status === 409) host.now = read({ outcome: 'One press downloads the customers.' })
      return answer
    })
    press('spec-intent-save')
    await waitFor(() => expect(note()).toHaveTextContent('It has just changed. Read it again before you go on'))
    expect(screen.getByTestId('spec-intent-outcome')).toHaveValue('One press downloads the customers.')
    press('spec-intent-save')
    await waitFor(() => expect(state()).toBe('saved'))
    expect(agreed(host)).toEqual([{ then: 'save', seen: 'v1' }, { then: 'save', seen: 'v2' }])
  })

  it('is Auto Check, that somebody had set to do all of it: it waits for it here', async () => {
    let busy = true
    const host = await card(read({}, 'v1'), (call, host) => {
      if (call.path !== '/tickets/7/record/agree' || !busy) return accepts()(call, host)
      busy = false
      host.now = beingRead({ autoCheck: { state: 'running', pass: 1, maxPasses: 2, startedAt: '', changes: [] } })
      return { status: 409, body: { error: 'auto-checking', detail: '' } }
    })
    press('spec-intent-build')
    await waitFor(() => expect(agreementStore.read('p1', 7)?.state).toBe('kept'))
    expect(note()).toHaveTextContent('Auto Check is on it, and saves it when it ends')
    await becomes(host, read())
    await waitFor(() => expect(state()).toBe('building'))
    expect(agreed(host)).toEqual([{ then: 'live', seen: 'v1' }, { then: 'live', seen: 'v2' }])
  })

  it('is told when Specrails itself fails, and it stays as it was', async () => {
    const host = await card(read(), (call) => call.path === '/tickets/7/record/agree' ? { status: 502, body: { error: 'specrails_failure', detail: 'The Intent could not be read.' } } : undefined)
    press('spec-intent-build')
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith('Specrails itself failed. Nothing you did caused it.', expect.objectContaining({ detail: 'The Intent could not be read.' })))
    await settled()
    expect(agreed(host)).toHaveLength(1)
    expect(screen.getByTestId('spec-intent-build')).not.toHaveAttribute('aria-disabled')
  })

  const COMMANDS = [{ hash: 'c1', kind: 'proof' as const, spec: 7, criterionId: 'C1', line: 'npm test -- export', from: { computer: 'Studio' } }]
  /** The host asks what has to be decided until it is told that it was. */
  const asks = (needs: object, commands: object[] = []): Answers => (call, host) => {
    if (call.method === 'GET' && call.path === '/tickets/7/build/commands') return { body: { commands } }
    if (call.path === '/tickets/7/build/commands/accept') return { body: { commands: [] } }
    if (call.path === '/tickets/7/record/agree' && !(call.body as { decided?: true }).decided) return { status: 409, body: { error: 'to-decide', detail: '', needs } }
    return accepts()(call, host)
  }

  it.each([
    ['accepted', 'commands-accept', ['/tickets/7/record/agree', '/tickets/7/build/commands/accept', '/tickets/7/record/agree']],
    ['left out', 'commands-without', ['/tickets/7/record/agree', '/tickets/7/record/agree']],
  ])('is commands written elsewhere: they read them, and it starts with them %s', async (_how, button, paths) => {
    const host = await card(read(), asks({ commands: COMMANDS }, COMMANDS))
    press('spec-intent-build')
    const dialog = await screen.findByTestId('commands-dialog')
    expect(within(dialog).getByText('npm test -- export')).toBeInTheDocument()
    fireEvent.click(within(dialog).getByTestId(button))
    await waitFor(() => expect(state()).toBe('building'))
    expect(host.calls.map((call) => call.path)).toEqual(paths)
    expect(agreed(host).at(-1)).toEqual({ then: 'live', seen: 'v2', decided: true })
  })

  it('is that no rail is free: the dialog that launches it says how many work, and launching waits for one', async () => {
    const host = await card(read(), asks({ place: { running: 2, most: 2 } }))
    press('spec-intent-alone')
    const dialog = await screen.findByTestId('spec-launch-dialog')
    expect(within(dialog).getByTestId('spec-launch-place')).toHaveTextContent('Every rail is busy (2 of 2). It will start when one is free')
    await waitFor(() => expect(within(dialog).getByTestId('spec-launch-confirm')).toBeEnabled())
    fireEvent.click(within(dialog).getByTestId('spec-launch-confirm'))
    await waitFor(() => expect(state()).toBe('building'))
    expect(agreed(host)).toEqual([{ then: 'alone', seen: 'v2' }, { then: 'alone', seen: 'v2', decided: true }])
  })

  it.each([
    [{ limit: 'The project has spent its limit of today.' }, 'A spending limit is used up'],
    [{ repositories: ['app', 'site'] }, 'That could not be done'],
  ])('is something settled outside of the card, and it is told where', async (needs, words) => {
    const host = await card(read(), asks(needs))
    press('spec-intent-build')
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith(words, expect.anything()))
    await settled()
    expect(agreed(host)).toHaveLength(1)
    expect(state()).toBe('intent')
    expect(screen.queryByTestId('spec-launch-dialog')).not.toBeInTheDocument()
  })
})

describe('the limits, before it goes', () => {
  it('are set in the dialog that launches it, which agrees to what they had in front', async () => {
    const host = await card(read(), (call, host) => call.method === 'GET' && call.path === '/spec-rules' ? { body: { rules: host.now.rules, changed: [], defaults: {} } } : accepts('conv-9')(call, host))
    press('spec-intent-limits')
    const dialog = await screen.findByTestId('spec-launch-dialog')
    fireEvent.change(within(dialog).getByTestId('spec-rule-minutes'), { target: { value: '30' } })
    await waitFor(() => expect(within(dialog).getByTestId('spec-launch-confirm')).toBeEnabled())
    fireEvent.click(within(dialog).getByTestId('spec-launch-confirm'))
    await waitFor(() => expect(state()).toBe('building'))
    expect(host.calls).toEqual([
      { method: 'PUT', path: '/tickets/7/record/rules/budget', body: { value: { minutes: 30, spendUsd: null } } },
      { method: 'POST', path: '/tickets/7/record/agree', body: { then: 'alone', seen: 'v2', decided: true, press: expect.any(String) } },
    ])
  })

  it('do not launch an Intent that changed under the dialog', async () => {
    const host = await card(read(), accepts())
    press('spec-intent-limits')
    const dialog = await screen.findByTestId('spec-launch-dialog')
    await becomes(host, read({ outcome: 'Another thing.' }, 'v3'))
    await waitFor(() => expect(within(dialog).getByTestId('spec-launch-confirm')).toBeEnabled())
    fireEvent.click(within(dialog).getByTestId('spec-launch-confirm'))
    await waitFor(() => expect(screen.queryByTestId('spec-launch-dialog')).not.toBeInTheDocument())
    expect(agreed(host)).toEqual([])
    expect(note()).toHaveTextContent('It has just changed. Read it again before you go on')
  })
})

describe('what they were writing when they pressed', () => {
  const open = [archived({ question: 'Who can export?', options: undefined })]
  /** The host writes the answer, and `meanwhile` somebody else writes something too. */
  const writes = (meanwhile: Partial<SpecRecord> = {}): Answers => (call, host) => {
    if (!call.path.endsWith('/intent/item')) return accepts()(call, host)
    host.now = read({ criteria: [...intentRecord().criteria, { id: 'C5', text: 'Only the owner sees Export.', kind: 'checkable', accepted: true, proposedBy: 'agent' }], openQuestions: [{ ...separator(), answer: (call.body as { answer: string }).answer, settledBy: 'person', wrote: [{ id: 'C5', text: 'Only the owner sees Export.' }] }], ...meanwhile })
    return undefined
  }
  const pressWhileWriting = (): void => {
    fireEvent.click(screen.getByTestId('spec-intent-other'))
    leave(typeIn('spec-intent-answer', 'Tabs'))
    press('spec-intent-build')
  }

  it('is part of what they agree to: it is written first, and then it goes', async () => {
    const host = await card(read({ openQuestions: [separator()] }, 'v1'), writes())
    pressWhileWriting()
    await waitFor(() => expect(state()).toBe('building'))
    expect(host.calls.map((call) => call.body)).toEqual([{ question: 0, asked: 'What separates the columns?', answer: 'Tabs' }, { then: 'live', seen: 'v2', press: expect.any(String) }])
  })

  it('does not take with it what somebody else wrote meanwhile', async () => {
    const host = await card(read({ openQuestions: [separator()] }, 'v1'), writes({ outcome: 'Another thing.' }))
    pressWhileWriting()
    await waitFor(() => expect(note()).toHaveTextContent('It has just changed. Read it again before you go on'))
    expect(agreed(host)).toEqual([])
  })

  it('is written where its question is now', async () => {
    const host = await card(intentStanding(intentRecord({ openQuestions: open }), { stage: 'asks' }), (call, host) => {
      if (!call.path.endsWith('/intent/item') || (call.body as { question: number }).question === 1) return undefined
      host.now = intentStanding(intentRecord({ openQuestions: [archived(), ...open] }), { stage: 'asks', version: 'v2' })
      return { status: 409, body: { error: 'changed-since', detail: '' } }
    })
    leave(typeIn('spec-intent-answer', 'The owner'))
    await waitFor(() => expect(host.calls.map((call) => call.body)).toEqual([{ question: 0, asked: 'Who can export?', answer: 'The owner' }, { question: 1, asked: 'Who can export?', answer: 'The owner' }]))
    expect(screen.queryByTestId('spec-intent-unplaced')).not.toBeInTheDocument()
  })

  it.each([
    ['sent to the agent', 'spec-intent-unplaced-send', [{ text: 'Who can export?\nThe owner' }]],
    ['thrown away', 'spec-intent-unplaced-drop', []],
  ])('is still theirs when its question has gone, to be %s', async (_how, button, asked) => {
    const host = await card(intentStanding(intentRecord({ openQuestions: open }), { stage: 'asks' }), (call, host) => {
      if (!call.path.endsWith('/intent/item')) return undefined
      host.now = read()
      return { status: 409, body: { error: 'changed-since', detail: '' } }
    })
    leave(typeIn('spec-intent-answer', 'The owner'))
    const words = await screen.findByTestId('spec-intent-unplaced')
    expect(words).toHaveTextContent('You wrote this, and what it was about has goneWho can export?The owner')
    fireEvent.click(within(words).getByTestId(button))
    await waitFor(() => expect(screen.queryByTestId('spec-intent-unplaced')).not.toBeInTheDocument())
    expect(host.calls.filter((call) => call.path.endsWith('/ask-agent')).map((call) => call.body)).toEqual(asked)
  })
})

describe('once they have agreed', () => {
  it('says that it is saved and why it could not start, with the way to start it', async () => {
    await card(read(), (call, host) => {
      if (call.path !== '/tickets/7/record/agree') return undefined
      const notStarted = { mode: 'live' as const, reason: 'The branch main could not be read.', at: '' }
      host.now = saved({ notStarted }, { undoable: true })
      return { body: { record: host.now.record, summary: host.now.summary, agreed: { at: '', via: 'app', then: 'live' }, notStarted } }
    })
    press('spec-intent-build')
    expect(await screen.findByTestId('spec-not-started')).toHaveTextContent('It is saved, but it could not start: The branch main could not be read.')
    expect(screen.getByTestId('spec-build-live')).toBeInTheDocument()
  })

  it('says why it could not start in their words, when the app has them', async () => {
    intentHost(saved({ notStarted: { mode: 'live', reason: 'It has no commits.', code: 'repository_has_no_commits', at: '' } }))
    render(<SpecPanel projectId="p1" specId={7} conversationId="conv-1" />)
    // It has one by now: that stands in the way no more.
    await screen.findByTestId('spec-panel-build')
    expect(screen.queryByTestId('spec-not-started')).not.toBeInTheDocument()
  })

  it('has the first commit beside the buttons that build it, once it is saved, and why it did not start', async () => {
    projects = [shop(repository('r1', 'web'))]
    intentHost(saved({ notStarted: { mode: 'live', reason: 'It has no commits.', code: 'repository_has_no_commits', at: '' } }, { noCommits: [{ id: 'r1', name: 'web', hasFiles: false }] }), (call, host) => {
      if (!call.path.endsWith('/git/initial-commit')) return undefined
      host.now = saved({ notStarted: { mode: 'live', reason: 'It has no commits.', code: 'repository_has_no_commits', at: '' } })
      return { status: 201, body: { sha: 'a'.repeat(40) } }
    })
    render(<SpecPanel projectId="p1" specId={7} conversationId="conv-1" />)
    expect(await screen.findByTestId('spec-not-started')).toHaveTextContent('could not start: This project’s repository has no commits yet. Make the first one, and build it again.')
    expect(screen.getByTestId('spec-build-note')).toHaveTextContent('There is no commit yet in web, and a build starts from one.')
    expect([screen.getByTestId('spec-build-live'), screen.getByTestId('spec-build-alone')].map((button) => (button as HTMLButtonElement).disabled)).toEqual([true, true])
    fireEvent.click(screen.getByTestId('spec-cannot-build-fix'))
    await waitFor(() => expect(screen.getByTestId('spec-build-live')).toBeEnabled())
    expect(screen.queryByTestId('spec-not-started')).not.toBeInTheDocument()
  })

  it('says where it is, when something had been written while it was starting', async () => {
    intentHost(saved({}, { undoable: true }), (call, host) => {
      if (call.path !== '/tickets/7/record/undo') return undefined
      host.now = read()
      return { body: { record: host.now.record, summary: host.now.summary, keptIn: ['spec/7-export-set-aside'] } }
    })
    render(<SpecPanel projectId="p1" specId={7} conversationId="conv-1" />)
    fireEvent.click(await screen.findByTestId('spec-undo-agree'))
    await waitFor(() => expect(toastInfo).toHaveBeenCalledWith('Something had already been written while it was starting', expect.objectContaining({ description: 'It is kept in spec/7-export-set-aside.' })))
    expect(notifyError).not.toHaveBeenCalled()
  })

  it('can be undone while nothing is built, and it is an Intent again', async () => {
    const host = intentHost(saved({}, { undoable: true }), (call, host) => { if (call.path === '/tickets/7/record/undo') host.now = read() })
    render(<SpecPanel projectId="p1" specId={7} conversationId="conv-1" />)
    fireEvent.click(await screen.findByTestId('spec-undo-agree'))
    await waitFor(() => expect(state()).toBe('intent'))
    expect(host.calls).toEqual([{ method: 'POST', path: '/tickets/7/record/undo', body: {} }])
    expect(opened).toEqual([])
  })

  it('takes them to the mission where it is again, when the conversation that built it is put away', async () => {
    intentHost(saved({ state: 'building', mode: 'alone', conversationId: 'conv-build' }, { undoable: true }), (call, host) => { if (call.path === '/tickets/7/record/undo') host.now = read() })
    render(<SpecPanel projectId="p1" specId={7} conversationId="conv-build" />)
    fireEvent.click(await screen.findByTestId('spec-undo-agree'))
    await waitFor(() => expect(state()).toBe('intent'))
    expect(opened).toEqual(['conv-1'])
  })

  it('says it is late once the agent has begun, and what they can do', async () => {
    intentHost(saved({ state: 'building', mode: 'live' }, { undoable: true }), (call, host) => {
      if (call.path !== '/tickets/7/record/undo') return undefined
      host.now = saved({ state: 'building', mode: 'live' })
      return { status: 409, body: { error: 'being-built', detail: 'It is being built.' } }
    })
    render(<SpecPanel projectId="p1" specId={7} conversationId="conv-1" />)
    fireEvent.click(await screen.findByTestId('spec-undo-agree'))
    await waitFor(() => expect(notifyError).toHaveBeenCalledWith('That could not be done', expect.objectContaining({ detail: 'It is already being built. Stop the build, or ask for the change in the conversation.' })))
    await waitFor(() => expect(screen.queryByTestId('spec-undo-agree')).not.toBeInTheDocument())
  })

  it('says in which words they agreed, when it was talking', async () => {
    intentHost(saved({ agreed: { at: '', via: 'words', then: 'save', said: { text: 'yes, save it', at: '' } } }))
    render(<SpecPanel projectId="p1" specId={7} conversationId="conv-1" />)
    expect(await screen.findByTestId('spec-agreed-words')).toHaveTextContent('You said: “yes, save it”')
  })

  it.each([['save', 'later, please', false], ['live', 'here, with me', true]] as const)('once it is built, tells the words that had it built, and not the ones that only saved it: %s', async (then, text, isTold) => {
    intentHost(saved({ state: 'building', mode: 'live', agreed: { at: '', via: 'words', then, said: { text, at: '' } } }))
    render(<SpecPanel projectId="p1" specId={7} conversationId="conv-1" />)
    await screen.findByTestId('spec-panel-more')
    expect(screen.queryByText(`You said: “${text}”`) !== null).toBe(isTold)
  })
})
