import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../components/ui/button'
import { ConfirmDialog } from '../../../components/ui/confirm-dialog'
import { useCloud } from '../hooks/useCloud'
import { useCloudAction } from '../hooks/useCloudAction'
import { cloudApi } from '../lib/cloud-api'
import { profileName } from '../lib/cloud-words'
import { comparableComputers } from '../lib/profile-projects'
import type { ComputerView, ProfileView } from '../lib/types'
import { ChangeKeysDialog } from './ChangeKeys'
import { CompareLettersDialog } from './CompareLettersDialog'

/** What the person can do about a profile that waits for keys, or for something written with earlier ones, and about what does not open in it. */
export function ProfileWays({ profile }: { profile: ProfileView }) {
  const { t } = useTranslation('cloudProfiles')
  const cloud = useCloud()
  const { busy, run } = useCloudAction()
  const [asking, setAsking] = useState<'keys' | 'goOn' | 'putBack' | null>(null)
  const [comparing, setComparing] = useState<ComputerView | null>(null)
  const { problem, unopened } = profile.sync, name = profileName(t, profile), close = (): void => setAsking(null)
  const noKeys = problem?.code === 'waiting_key' || problem?.code === 'no_key', waits = problem?.code === 'waiting_seal'
  // Who has them is not known: any of the ones whose letters were not compared here.
  const others = noKeys ? comparableComputers(cloud) : []
  const changes = problem?.code === 'waiting_key' && profile.name !== null && cloud.keys !== undefined
  return (
    <>
      {(others.length > 0 || changes || waits) && (
        <div className="flex flex-wrap gap-2">
          {others.map((computer) => <Button key={computer.id} type="button" variant="outline" size="sm" onClick={() => setComparing(computer)} data-testid={`profile-compare-${computer.id}`}>{t('compare.with', { computer: computer.name })}</Button>)}
          {changes && <Button type="button" variant="outline" size="sm" onClick={() => setAsking('keys')} data-testid={`profile-keys-${profile.id}`}>{t('keys.action')}</Button>}
          {waits && <Button type="button" variant="outline" size="sm" onClick={() => setAsking('goOn')} data-testid={`profile-go-on-${profile.id}`}>{t('goOn.action')}</Button>}
        </div>
      )}
      {unopened && (
        <div className="flex flex-col items-start gap-2" data-testid={`profile-unopened-${profile.id}`}>
          <p className="text-body text-accent-warning">{[t('unopened.body', { count: unopened.count }), t(unopened.known ? 'unopened.known' : 'unopened.new', { count: unopened.known })].join(' ')}</p>
          {unopened.known > 0 && <Button type="button" variant="outline" size="sm" onClick={() => setAsking('putBack')} data-testid={`profile-put-back-${profile.id}`}>{t('unopened.action')}</Button>}
        </div>
      )}
      {comparing && <CompareLettersDialog computer={comparing} onClose={() => setComparing(null)} />}
      {asking === 'keys' && <ChangeKeysDialog profile={profile} onClose={close} />}
      <ConfirmDialog open={asking === 'goOn'} onOpenChange={close} busy={busy !== null} tone="default" title={t('goOn.title')} description={t('goOn.body', { profile: name })} confirmLabel={t('goOn.confirm')}
        onConfirm={async () => { await run('go-on', () => cloudApi.goOnWithout(profile.id)); close() }} testId="go-on-dialog" confirmTestId="go-on-confirm" />
      <ConfirmDialog open={asking === 'putBack'} onOpenChange={close} busy={busy !== null} tone="default" title={t('unopened.title')} description={t('unopened.confirmBody')} confirmLabel={t('unopened.confirm')}
        onConfirm={async () => { await run('put-back', () => cloudApi.writeOver(profile.id)); close() }} testId="put-back-dialog" confirmTestId="put-back-confirm" />
    </>
  )
}
