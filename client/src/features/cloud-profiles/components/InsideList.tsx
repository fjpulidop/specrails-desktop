import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Laptop, Smartphone } from 'lucide-react'
import { OverflowActions } from '../../../components/ui/overflow-actions'
import { useCloudAction } from '../hooks/useCloudAction'
import { cloudApi } from '../lib/cloud-api'
import { sinceWords } from '../lib/cloud-words'
import type { ComputerView, Named } from '../lib/types'
import { CompareLettersDialog } from './CompareLettersDialog'
import { NameDialog } from './NameDialog'
import { PhoneNotices } from './PhoneNotices'

/** The computers, or the phones, that are in, with what can be done with each, and whether this computer tells a phone things. */
export function InsideList({ all, onRemove }: { all: ComputerView[]; onRemove: (computer: Named) => void }) {
  const { t } = useTranslation('cloudProfiles')
  const listId = useId()
  const { busy, run } = useCloudAction()
  const [renaming, setRenaming] = useState<ComputerView | null>(null)
  const [comparing, setComparing] = useState<ComputerView | null>(null)
  return (
    <>
      <ul className="divide-y divide-border">
        {all.map((computer) => {
          const { id, name, here, phone, lastSeenAt, compared, compare, notices } = computer, Icon = phone ? Smartphone : Laptop, nameId = `${listId}-${id}`
          return (
            <li key={id} className="py-2" data-testid={`computer-${id}`}>
              <div className="flex items-center gap-2">
                <Icon className="h-4 w-4 shrink-0 text-muted-foreground" aria-hidden />
                <div className="min-w-0 flex-1">
                  <p id={nameId} className="truncate text-label text-foreground">{name}</p>
                  <p className="text-caption text-muted-foreground">{here ? t('computers.here') : [t('computers.lastSeen', { when: sinceWords(lastSeenAt) }), compared && t('compare.compared')].filter(Boolean).join(' · ')}</p>
                </div>
                {/* This one leaves by signing out. */}
                <OverflowActions label={t('computers.actions', { computer: name })} disabled={busy !== null} testId={`computer-more-${id}`} items={[
                  { id: 'rename', label: t('rename'), onSelect: () => setRenaming(computer), testId: `computer-rename-${id}` },
                  ...(compare ? [{ id: 'compare', label: t('compare.action'), onSelect: () => setComparing(computer), testId: `computer-compare-${id}` }] : []),
                  ...(here ? [] : [{ id: 'remove', label: t('computers.remove'), destructive: true, onSelect: () => onRemove(computer), testId: `computer-remove-${id}` }]),
                ]} />
              </div>
              {notices && <PhoneNotices phone={computer} nameId={nameId} notices={notices} />}
            </li>
          )
        })}
      </ul>
      {renaming && <NameDialog open onOpenChange={() => setRenaming(null)} title={t(renaming.phone ? 'phones.renameTitle' : 'computers.renameTitle')} label={t('computers.name')} initial={renaming.name} confirmLabel={t('common:actions.save')} busy={busy !== null}
        onSubmit={(name) => void run('rename', () => cloudApi.renameComputer(renaming.id, name)).then((done) => { if (done) setRenaming(null) })} />}
      {comparing && <CompareLettersDialog computer={comparing} onClose={() => setComparing(null)} />}
    </>
  )
}
