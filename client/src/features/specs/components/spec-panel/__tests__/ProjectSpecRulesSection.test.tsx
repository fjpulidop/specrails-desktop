import { beforeEach, describe, expect, it, vi } from 'vitest'
import { fireEvent, render, screen, waitFor } from '../../../../../test-utils'

vi.mock('../../../../../hooks/useDesktop', () => ({ useDesktop: () => ({ activeProjectId: 'p1' }) }))
const notifyError = vi.fn()
vi.mock('../../../../../lib/notify-error', () => ({ notifyError: (...args: unknown[]) => notifyError(...args) }))
const toastSuccess = vi.fn()
vi.mock('sonner', () => ({ toast: { success: (...args: unknown[]) => toastSuccess(...args) } }))

import type { SpecRules } from '../../../lib/spec-record'
import { ProjectSpecRulesSection } from '../ProjectSpecRulesSection'
import { fakeServer, RULES, specRecord, standingOf, type Call } from './spec-panel-fixtures'

beforeEach(() => { notifyError.mockReset(); toastSuccess.mockReset() })

/** A project whose rules are `held`; every PUT changes them as the server would. */
async function section(held: SpecRules, refuse?: (call: Call) => { status: number; body: unknown } | undefined) {
  const now = { rules: held }
  const answer = () => ({ rules: now.rules, changed: [], defaults: RULES })
  const server = fakeServer(() => standingOf(specRecord()), (call) => {
    if (!call.path.startsWith('/spec-rules')) return undefined
    if (call.method === 'GET') return { body: answer() }
    const refused = refuse?.(call)
    if (refused) return refused
    const rule = call.path.split('/').pop() as keyof SpecRules
    const value = (call.body as { value?: unknown }).value
    now.rules = { ...now.rules, [rule]: value === undefined ? RULES[rule] : value } as SpecRules
    return { body: answer() }
  })
  render(<ProjectSpecRulesSection />)
  await screen.findByTestId('spec-rules-editor')
  return server
}

describe('the rules of a rail in the project settings', () => {
  it('shows what the project holds and keeps Save off until something moves', async () => {
    await section(RULES)
    expect(screen.getByTestId('project-spec-rules-section')).toHaveTextContent('Rules of a rail')
    expect(screen.getByTestId('spec-rule-minutes')).toHaveValue(240)
    expect(screen.getByLabelText('Allowed in every Spec of this project')).toBeInTheDocument()
    expect(screen.getByTestId('project-spec-rules-save')).toBeDisabled()
    // Nothing differs from what Specrails starts with: nothing to go back to.
    expect(screen.queryByTestId('project-spec-rules-restore')).not.toBeInTheDocument()
  })

  it('writes only the rule that moved, and says so', async () => {
    const { calls } = await section(RULES)
    fireEvent.change(screen.getByTestId('spec-rule-minutes'), { target: { value: '90' } })
    fireEvent.click(screen.getByTestId('project-spec-rules-save'))
    await waitFor(() => expect(toastSuccess).toHaveBeenCalledWith('Rules saved.'))
    expect(calls).toEqual([{ method: 'PUT', path: '/spec-rules/budget', body: { value: { minutes: 90, spendUsd: null } } }])
    expect(screen.getByTestId('spec-rule-minutes')).toHaveValue(90)
    expect(screen.getByTestId('project-spec-rules-save')).toBeDisabled()
    expect(screen.getByTestId('project-spec-rules-restore')).toBeInTheDocument()
  })

  it('sends lists without blank or repeated lines', async () => {
    const { calls } = await section(RULES)
    fireEvent.change(screen.getByTestId('spec-rule-machine-allow'), { target: { value: 'brew install jq\n\n brew install jq \nnpm login' } })
    fireEvent.click(screen.getByTestId('project-spec-rules-save'))
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled())
    expect(calls).toEqual([{ method: 'PUT', path: '/spec-rules/machine', body: { value: { strict: true, allow: ['brew install jq', 'npm login'] } } }])
  })

  it('goes back to what Specrails starts with by dropping the project’s own value', async () => {
    const { calls } = await section({ ...RULES, budget: { minutes: 90, spendUsd: 5 }, keepTheBar: false })
    fireEvent.click(screen.getByTestId('project-spec-rules-restore'))
    expect(screen.getByTestId('spec-rule-minutes')).toHaveValue(240)
    fireEvent.click(screen.getByTestId('project-spec-rules-save'))
    await waitFor(() => expect(toastSuccess).toHaveBeenCalled())
    expect(calls).toEqual([{ method: 'PUT', path: '/spec-rules/budget', body: {} }, { method: 'PUT', path: '/spec-rules/keepTheBar', body: {} }])
    expect(screen.queryByTestId('project-spec-rules-restore')).not.toBeInTheDocument()
  })

  it('keeps Save off and says why while a figure is not one the rules take', async () => {
    await section(RULES)
    fireEvent.change(screen.getByTestId('spec-rule-minutes'), { target: { value: '0' } })
    expect(screen.getByTestId('project-spec-rules-invalid')).toHaveTextContent('A figure is missing or out of range.')
    expect(screen.getByTestId('project-spec-rules-save')).toBeDisabled()
  })

  it('tells a refusal with its reason and keeps what was typed', async () => {
    const { calls } = await section(RULES, () => ({ status: 409, body: { error: 'invalid-rule', detail: 'The limit must be a positive number.', details: [] } }))
    fireEvent.change(screen.getByTestId('spec-rule-minutes'), { target: { value: '90' } })
    fireEvent.click(screen.getByTestId('project-spec-rules-save'))
    await waitFor(() => expect(notifyError).toHaveBeenCalled())
    expect(notifyError.mock.calls[0][1]).toMatchObject({ detail: 'The limit must be a positive number.' })
    expect(calls).toHaveLength(1)
    expect(toastSuccess).not.toHaveBeenCalled()
    expect(screen.getByTestId('spec-rule-minutes')).toHaveValue(90)
    await waitFor(() => expect(screen.getByTestId('project-spec-rules-save')).not.toBeDisabled())
  })

  it('says when the rules cannot be read, and reads them again when asked', async () => {
    let fail = true
    fakeServer(() => standingOf(specRecord()), (call) => call.path === '/spec-rules' ? (fail ? { status: 502, body: { error: 'specrails_failure', detail: 'down' } } : { body: { rules: RULES, changed: [], defaults: RULES } }) : undefined)
    render(<ProjectSpecRulesSection />)
    expect(await screen.findByText('The rules of this project could not be read.')).toBeInTheDocument()
    fail = false
    fireEvent.click(screen.getByTestId('project-spec-rules-retry'))
    expect(await screen.findByTestId('spec-rules-editor')).toBeInTheDocument()
  })
})
