import { describe, expect, it, vi } from 'vitest'
import { render, screen, within } from '../../../../test-utils'
import userEvent from '@testing-library/user-event'
import { AgentRuntimeSelector } from '../AgentRuntimeSelector'
import { modelsForProvider } from '../../../providers/lib/provider-models'

function open(provider: string, onModel = vi.fn()) {
  render(<AgentRuntimeSelector provider={provider} providers={[{ value: provider, label: provider }]} models={modelsForProvider(provider)}
    model={modelsForProvider(provider)[0].value} efforts={[]} effort="" defaultEffort="" status="ready" customModelAliases={false}
    onProvider={vi.fn()} onModel={onModel} onEffort={vi.fn()} />)
  return onModel
}

describe('AgentRuntimeSelector', () => {
  it.each([
    ['claude', ['Claude Sonnet 5.6', 'Claude Fable 5.2', 'Claude Opus 5.6', 'Claude Haiku 5.5'], ['Claude Sonnet 5.5', 'Claude Opus 5.5']],
    ['codex', ['GPT-6.2 Sol', 'GPT-6.1 Terra', 'GPT-6.3 Astra', 'GPT-6 Luna'], ['GPT-6.1 Sol', 'GPT-6 Sol', 'GPT-5.6 Sol', 'GPT-5.6 Terra', 'GPT-6.2 Astra', 'GPT-6 Astra', 'GPT-5.6 Luna']],
  ])('lists the %s models as main and archived', async (provider, main, archived) => {
    open(provider)
    await userEvent.click(screen.getByTestId('agent-runtime-selector'))
    const names = (group: string) => within(screen.getByRole('group', { name: group })).getAllByRole('button').map((row) => row.textContent)
    expect(names('Main')).toEqual(main)
    expect(names('Archived')).toEqual(archived)
  })

  it('picks an archived model', async () => {
    const onModel = open('claude')
    await userEvent.click(screen.getByTestId('agent-runtime-selector'))
    await userEvent.click(screen.getByRole('button', { name: 'Claude Opus 5.5' }))
    expect(onModel).toHaveBeenCalledWith('claude-opus-5-5')
  })

  it('shows no headings when nothing is archived', async () => {
    open('kimi')
    await userEvent.click(screen.getByTestId('agent-runtime-selector'))
    expect(screen.queryByText('Main')).toBeNull()
    expect(screen.queryByText('Archived')).toBeNull()
  })
})
