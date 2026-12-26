import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor, within } from '../../../../../test-utils'

vi.mock('../../../../../hooks/useSharedWebSocket', () => ({ useSharedWebSocket: () => ({ registerHandler: vi.fn(), unregisterHandler: vi.fn(), connectionStatus: 'connected' }) }))
const notifyError = vi.fn()
vi.mock('../../../../../lib/notify-error', () => ({ notifyError: (...args: unknown[]) => notifyError(...args) }))
vi.mock('sonner', () => ({ toast: { success: vi.fn() } }))

import { specChainsStore } from '../../../lib/spec-chains-store'
import { specStandingStore } from '../../../lib/spec-standing-store'
import type { CommandElsewhere, SpecChain, SpecStanding } from '../../../lib/spec-record'
import { clock } from '../../intent-card/__tests__/intent-fixtures'
import { ChainCard } from '../../spec-chain/ChainCard'
import { chainOf } from '../../spec-chain/__tests__/chain-fixtures'
import { SpecPanel } from '../SpecPanel'
import { fakeServer, specRecord, standingOf, type Call } from './spec-panel-fixtures'

const CHECK: CommandElsewhere = { hash: 'h1', kind: 'verification', line: 'cd web && npm test', from: { computer: 'Studio' } }
const PROOF: CommandElsewhere = { hash: 'h2', kind: 'proof', spec: 7, criterionId: 'C1', line: 'node check.js "a\\u{202e}b"' }

let time: ReturnType<typeof clock>
beforeEach(() => { specStandingStore.reset(); specChainsStore.reset(); notifyError.mockReset(); time = clock() })
afterEach(() => time.reset())

/** `waiting`: what the server says would run here and is not accepted; accepting leaves none. */
function server(standing: SpecStanding, waiting: CommandElsewhere[], refuse = false): { calls: Call[] } {
  let left = waiting
  return fakeServer(() => standing, (call) => {
    if (call.path === '/spec-rules') return { body: { rules: standing.rules, changed: [], defaults: {} } }
    if (call.path.endsWith('/commands')) return { body: { commands: left } }
    if (!call.path.endsWith('/commands/accept')) return undefined
    if (refuse) return { status: 500, body: { error: 'x', detail: 'The disk is full.' } }
    left = []
    return { body: { commands: left } }
  })
}
async function panel(standing: SpecStanding, waiting: CommandElsewhere[], refuse = false) {
  const { calls } = server(standing, waiting, refuse)
  render(<SpecPanel projectId="p1" specId={7} conversationId="conv-1" />)
  await screen.findByTestId('spec-panel')
  return calls
}
const paths = (calls: Call[]): string[] => calls.map((call) => call.path)

describe('commands written elsewhere, before a Spec is built here', () => {
  it('the launch dialog shows each one with where it came from, and launching accepts the ones it showed and no other', async () => {
    const calls = await panel(standingOf(specRecord()), [CHECK, PROOF])
    fireEvent.click(screen.getByTestId('spec-build-alone'))
    const dialog = await screen.findByTestId('spec-launch-dialog')
    const rows = (await within(dialog).findAllByRole('listitem')).map((row) => row.textContent)
    expect(rows).toEqual(['cd web && npm testVerification command · Studio', 'node check.js "a\\u{202e}b"Proof of C1 in #7'])
    expect(dialog).toHaveTextContent('Launching accepts them.')
    fireEvent.click(within(dialog).getByTestId('spec-launch-confirm'))
    await waitFor(() => expect(paths(calls)).toEqual(['/tickets/7/build/commands/accept', '/tickets/7/build/start']))
    expect(calls[0]!.body).toEqual({ commands: ['h1', 'h2'] })
  })

  it('does not launch when they could not be accepted', async () => {
    const calls = await panel(standingOf(specRecord()), [CHECK], true)
    fireEvent.click(screen.getByTestId('spec-build-alone'))
    await screen.findByTestId('launch-commands')
    fireEvent.click(screen.getByTestId('spec-launch-confirm'))
    await waitFor(() => expect(notifyError).toHaveBeenCalled())
    expect(paths(calls)).toEqual(['/tickets/7/build/commands/accept'])
  })

  it('says nothing when there is nothing to accept', async () => {
    const calls = await panel(standingOf(specRecord()), [])
    fireEvent.click(screen.getByTestId('spec-build-live'))
    await waitFor(() => expect(paths(calls)).toEqual(['/tickets/7/build/start']))
    expect(screen.queryByTestId('commands-dialog')).toBeNull()
  })

  it('building live asks first: accepting them, going on without them or leaving it', async () => {
    const calls = await panel(standingOf(specRecord()), [CHECK])
    fireEvent.click(screen.getByTestId('spec-build-live'))
    fireEvent.keyDown(await screen.findByTestId('commands-dialog'), { key: 'Escape' })
    await waitFor(() => expect(screen.queryByTestId('commands-dialog')).toBeNull())
    expect(calls).toEqual([])
    time.pass(1_000)
    fireEvent.click(screen.getByTestId('spec-build-live'))
    fireEvent.click(await screen.findByTestId('commands-without'))
    await waitFor(() => expect(paths(calls)).toEqual(['/tickets/7/build/start']))
    await waitFor(() => expect(screen.getByTestId('spec-build-live')).toBeEnabled())
    time.pass(1_000)
    fireEvent.click(screen.getByTestId('spec-build-live'))
    fireEvent.click(await screen.findByTestId('commands-accept'))
    await waitFor(() => expect(paths(calls)).toEqual(['/tickets/7/build/start', '/tickets/7/build/commands/accept', '/tickets/7/build/start']))
  })

  it('a proof that waits for its command says so apart from the ones that are missing, and shows it to accept it', async () => {
    const standing = standingOf(specRecord({ state: 'building', mode: 'live', proofs: [{ criterionId: 'C1', kind: 'test', registeredAt: '', passedOn: 'hash-1' }] }), { candidateHash: 'hash-1', gaps: [{ kind: 'proof', text: '', refs: ['C2'] }, { kind: 'proof', text: '', refs: ['C1'], notAccepted: true }] })
    const calls = await panel(standing, [PROOF])
    expect(screen.getAllByTestId('spec-criterion').find((row) => row.dataset.criterionId === 'C1')).toHaveAttribute('data-standing', 'unproven')
    const gaps = screen.getByTestId('spec-gaps')
    expect(gaps).toHaveTextContent('C2 has no proof yet.')
    expect(gaps).toHaveTextContent('The proof of C1 runs a command written elsewhere that has not been accepted on this computer.')
    fireEvent.click(screen.getByTestId('spec-gap-commands'))
    expect(await screen.findByTestId('commands-dialog')).toHaveTextContent('node check.js')
    expect(screen.queryByTestId('commands-without')).toBeNull()
    fireEvent.click(screen.getByTestId('commands-accept'))
    await waitFor(() => expect(paths(calls)).toEqual(['/tickets/7/build/commands/accept']))
  })
})

describe('commands written elsewhere, before a chain is built here', () => {
  const card = (chain: SpecChain, waiting: CommandElsewhere[]) => {
    const { calls } = server(standingOf(specRecord()), waiting)
    render(<ChainCard projectId="p1" chain={chain} />)
    return calls
  }
  it('launching accepts the ones its dialog showed', async () => {
    const calls = card(chainOf(), [CHECK])
    fireEvent.click(screen.getByTestId('chain-launch'))
    await screen.findByTestId('launch-commands')
    await waitFor(() => expect(screen.getByTestId('chain-launch-confirm')).toBeEnabled())
    fireEvent.click(screen.getByTestId('chain-launch-confirm'))
    await waitFor(() => expect(paths(calls)).toEqual(['/spec-chains/K1/commands/accept', '/spec-chains/K1/launch']))
  })
  it('launching it again, without a dialog, asks', async () => {
    const calls = card(chainOf({ state: 'held', standing: 'held' }), [CHECK])
    fireEvent.click(screen.getByTestId('chain-launch-again'))
    fireEvent.click(await screen.findByTestId('commands-accept'))
    await waitFor(() => expect(paths(calls)).toEqual(['/spec-chains/K1/commands/accept', '/spec-chains/K1/launch']))
  })
})
