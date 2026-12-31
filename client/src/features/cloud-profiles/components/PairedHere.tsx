import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { notifyError } from '../../../lib/notify-error'
import { pairedPhones, unpairPhone, type PairedPhone } from '../../settings/lib/paired-phones'
import { useCloud } from '../hooks/useCloud'
import { sinceWords } from '../lib/cloud-words'

/**
 * The phones paired directly with this computer, while `id`, which is about to be removed from the account, is a phone. Nobody knows
 * which of them is the same one, so the person marks it, for that `id` only. `waiting`: the list is not here yet, and nothing is
 * confirmed before the person can see it. `cut` ends the marked pairings, and says which one is still there.
 */
export function usePairedHere(id: string | null) {
  const { t } = useTranslation('cloudProfiles')
  const inAccount = useCloud((cloud) => cloud.computers.some((computer) => computer.id === id && computer.phone))
  // Another computer may take it out meanwhile: what the person is marking stays.
  const [phone, setPhone] = useState<string | null>(null)
  if (inAccount && phone !== id) setPhone(id)
  const isPhone = id !== null && phone === id
  const [read, setRead] = useState<{ of: string; phones: PairedPhone[] | 'unknown'; marked: readonly string[] } | null>(null)
  useEffect(() => {
    if (!isPhone) return
    let gone = false
    void pairedPhones().catch(() => 'unknown' as const).then((phones) => { if (!gone) setRead({ of: id, phones, marked: [] }) })
    return () => { gone = true; setRead(null) }
  }, [id, isPhone])
  const here = isPhone && read?.of === id ? read : null, marked = here?.marked ?? []
  const end = (one: PairedPhone): Promise<void> => unpairPhone(one.id).catch(() => { notifyError(t('phones.stillPaired', { phone: one.name }), { id: `unpair:${one.id}`, duration: 10_000, retry: () => void end(one) }) })
  const cut = async (): Promise<void> => {
    if (Array.isArray(here?.phones)) await Promise.all(here.phones.filter((one) => marked.includes(one.id)).map(end))
  }
  const mark = (one: string, on: boolean): void => setRead((before) => before && { ...before, marked: on ? [...before.marked, one] : before.marked.filter((other) => other !== one) })
  return { isPhone, waiting: isPhone && !here, phones: here?.phones ?? null, marked, mark, cut }
}

/** The other way in of a phone that goes: what is paired with this computer, to be cut with it, and that the other computers have their own. It arrives after the question, so it is read aloud. */
export function PairedHere({ paired: { isPhone, phones, marked, mark }, disabled }: { paired: ReturnType<typeof usePairedHere>; disabled: boolean }) {
  const { t } = useTranslation('cloudProfiles')
  if (!isPhone) return null
  const some = Array.isArray(phones) && phones.length > 0
  return <>
    <div role="status">
      {phones === null || some
        ? <span className="sr-only">{some ? `${t('phones.paired')}: ${phones.map(({ name }) => name).join(', ')}` : t('common:states.loading')}</span>
        : <p data-testid="paired-none">{t(phones === 'unknown' ? 'phones.pairedUnknown' : 'phones.pairedNone')}</p>}
    </div>
    {some && <fieldset disabled={disabled} aria-label={t('phones.paired')} className="space-y-1.5 border-t border-border pt-3" data-testid="paired-here">
      <p className="text-label text-foreground">{t('phones.paired')}</p>
      <p>{t('phones.pairedBody')}</p>
      {phones.map(({ id, name, createdAt, lastSeenAt }) => (
        <label key={id} className="flex items-start gap-2 text-body text-foreground">
          <input type="checkbox" className="mt-0.5" checked={marked.includes(id)} onChange={(event) => mark(id, event.target.checked)} data-testid={`paired-${id}`} />
          <span className="min-w-0 break-words">{name} <span className="text-caption text-muted-foreground">· {t('computers.lastSeen', { when: sinceWords(lastSeenAt ?? createdAt) })}</span></span>
        </label>
      ))}
      <p>{t('phones.pairedElsewhere')}</p>
    </fieldset>}
  </>
}
