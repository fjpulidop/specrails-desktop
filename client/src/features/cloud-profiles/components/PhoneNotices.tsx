import { useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import { Switch } from '../../../components/ui/switch'
import { notifyError } from '../../../lib/notify-error'
import { useCloudAction } from '../hooks/useCloudAction'
import { cloudApi } from '../lib/cloud-api'
import { lastNoticeWords } from '../lib/cloud-words'
import type { ComputerView, NoticesView } from '../lib/types'

/**
 * Whether this computer tells a phone things while its app is closed. It takes both: the phone, where they are turned on in its app, and
 * this switch, which stops the ones of this computer. `nameId`: what is on screen with the name of the phone, which the switch is read with.
 */
export function PhoneNotices({ phone, nameId, notices: { on, sends, last } }: { phone: Pick<ComputerView, 'id'>; nameId: string; notices: NoticesView }) {
  const { t } = useTranslation('cloudProfiles')
  const { busy, run } = useCloudAction()
  const id = useId()
  /** How the test that was asked for here went. What the computer sends by itself changes the same words and is not read aloud. */
  const [tried, setTried] = useState('')
  const words = [!sends && t('phones.notices.off'), !on && t('phones.notices.phoneOff'), on && sends && t('phones.notices.on')].filter(Boolean).join(' ')
  const test = async (): Promise<void> => {
    setTried('')
    // It is this computer that does not send one right after another. The words of the rest would say that the cloud was asked too much.
    const went = await run('test', () => cloudApi.testNotice(phone.id), ({ code }) => {
      if (code !== 'slow_down') return false
      notifyError(t('account.failed.slow_down'), { id: 'cloud:test', duration: 10_000 })
      return true
    })
    if (went) setTried(lastNoticeWords(t, { at: new Date().toISOString(), how: went.how, test: true }))
  }
  return (
    <div className="mt-2 flex items-start gap-2 pl-6" data-testid={`notices-of-${phone.id}`}>
      <div className="min-w-0 flex-1 space-y-1">
        <div>
          <p id={`${id}-send`} className="text-label text-foreground">{t('phones.notices.send')}</p>
          <p id={`${id}-means`} className="text-caption text-muted-foreground">{words}</p>
        </div>
        {on && sends && last && <p className="text-caption text-muted-foreground" data-testid={`notice-last-${phone.id}`}>{lastNoticeWords(t, last)}</p>}
        <span role="status" className="sr-only">{tried}</span>
        {on && sends && <Button type="button" variant="outline" size="sm" disabled={busy !== null} onClick={() => void test()} aria-describedby={nameId} data-testid={`notice-test-${phone.id}`}>
          {busy === 'test' && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden />}{t('phones.notices.test')}
        </Button>}
      </div>
      <Switch checked={sends} disabled={busy !== null} onCheckedChange={(next) => void run('notices', () => cloudApi.sendNotices(phone.id, next))} aria-labelledby={`${id}-send ${nameId}`} aria-describedby={`${id}-means`} data-testid={`notices-${phone.id}`} />
    </div>
  )
}
