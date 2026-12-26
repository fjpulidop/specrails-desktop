// What the person changes in a chain, or in a plan before it is one: its name, the order of what has not started, taking
// a Spec out of it, and dissolving it.

import { useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, Unlink } from 'lucide-react'
import { ConfirmDialog } from '../../../../components/ui/confirm-dialog'
import type { OverflowActionItem } from '../../../../components/ui/overflow-actions'
import { agreementStore } from '../../lib/agreement-store'
import { withOrder } from '../../lib/intent-card'
import { specChainsStore } from '../../lib/spec-chains-store'
import { specApi } from '../../lib/spec-record-api'
import type { ChainMember, SpecChain } from '../../lib/spec-record'
import type { useSpecAction } from '../spec-panel/spec-actions'

/** Work on it began at some point: it keeps its place in the chain. */
const started = (member: ChainMember): boolean => member.state === 'building' || member.state === 'stopped' || member.state === 'delivered' || member.state === 'closed'

/** `onOrder`: they have put its Specs in another order, or taken one out. */
export function useChainChanges(projectId: string, chain: SpecChain, run: ReturnType<typeof useSpecAction>['run'], onOrder?: (specs: readonly number[]) => void): { more: OverflowActionItem[]; ofMember: (index: number) => OverflowActionItem[]; dialogs: ReactNode } {
  const { t } = useTranslation('specPanel')
  const [confirm, setConfirm] = useState<'dissolve' | 'rename' | null>(null)
  const [name, setName] = useState(chain.name)
  const order = chain.members.map((member) => member.id)
  const reorder = (specs: number[]): void => {
    const end = agreementStore.beginChange(projectId, chain.id)
    // In its turn: a yes that Specrails holds has come back before the plan is another one.
    void run('order', () => agreementStore.inTurn(projectId, chain.id, async () => {
      try { specChainsStore.apply(projectId, chain.id, await specApi.changeChain(projectId, chain.id, { specs })) }
      catch (error) { agreementStore.notWritten(projectId, chain.id); throw error }
      onOrder?.(specs)
      // They may have pressed already: the plan as they have just put it is what they agree to.
      agreementStore.theyWrote(projectId, chain.id, (seen) => withOrder(seen, specs))
    })).finally(end)
  }
  const move = (index: number, by: -1 | 1): void => {
    const next = [...order]
    const [moved] = next.splice(index, 1)
    next.splice(index + by, 0, moved!)
    reorder(next)
  }
  return {
    more: [
      { id: 'rename', label: t('chain.rename'), onSelect: () => { setName(chain.name); setConfirm('rename') }, testId: 'chain-action-rename' },
      { id: 'dissolve', label: t('chain.dissolve'), hint: chain.state === 'running' ? t('chain.dissolveRunningHint') : t('chain.dissolveHint'), destructive: true, disabled: chain.state === 'running', onSelect: () => setConfirm('dissolve'), testId: 'chain-action-dissolve' },
    ],
    ofMember: (index) => {
      const member = chain.members[index]!
      if (started(member) || chain.state === 'done') return []
      // Only what has not started moves, and never above what has.
      return [
        { id: 'up', label: t('chain.moveUp'), icon: <ArrowUp className="h-3.5 w-3.5" aria-hidden />, disabled: index === 0 || started(chain.members[index - 1]!), onSelect: () => move(index, -1), testId: `chain-member-up-${member.id}` },
        { id: 'down', label: t('chain.moveDown'), icon: <ArrowDown className="h-3.5 w-3.5" aria-hidden />, disabled: index === order.length - 1, onSelect: () => move(index, 1), testId: `chain-member-down-${member.id}` },
        { id: 'out', label: t('chain.takeOut'), icon: <Unlink className="h-3.5 w-3.5" aria-hidden />, onSelect: () => reorder(order.filter((id) => id !== member.id)), testId: `chain-member-out-${member.id}` },
      ]
    },
    dialogs: (
      <>
        <ConfirmDialog open={confirm === 'dissolve'} onOpenChange={(next) => { if (!next) setConfirm(null) }} title={t('chain.dissolveDialog.title')} description={t('chain.dissolveDialog.body')} confirmLabel={t('chain.dissolve')}
          onConfirm={() => { setConfirm(null); void run('dissolve', () => specApi.dissolveChain(projectId, chain.id)) }} testId="chain-dissolve-dialog" confirmTestId="chain-dissolve-confirm" />
        <ConfirmDialog open={confirm === 'rename'} onOpenChange={(next) => { if (!next) setConfirm(null) }} title={t('chain.renameDialog.title')} confirmLabel={t('chain.renameDialog.confirm')} tone="default"
          confirmDisabled={!name.trim() || name.trim() === chain.name} onConfirm={() => { setConfirm(null); void run('rename', () => specApi.changeChain(projectId, chain.id, { name: name.trim() })) }} testId="chain-rename-dialog" confirmTestId="chain-rename-confirm">
          <input value={name} onChange={(event) => setName(event.target.value)} aria-label={t('chain.renameDialog.label')} maxLength={120} data-testid="chain-rename-name"
            className="h-8 w-full rounded-control border border-input bg-background px-2 text-body text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50" />
        </ConfirmDialog>
      </>
    ),
  }
}
