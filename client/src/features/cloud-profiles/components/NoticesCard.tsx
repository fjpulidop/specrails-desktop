import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { X } from 'lucide-react'
import { useDesktop } from '../../../hooks/useDesktop'
import { SettingsCard } from '../../settings/components/SettingsCard'
import { useCloud } from '../hooks/useCloud'
import { noticeWords, sinceWords } from '../lib/cloud-words'
import type { CloudNotice } from '../lib/types'

const SEEN_KEY = 'specrails-desktop:cloudNoticesSeen'
/** One each, whatever it says. The part of the first two is how they have always been remembered. */
const partOf = (notice: CloudNotice): string => { switch (notice.code) { case 'taken': return JSON.stringify(notice.item); case 'renumbered': return notice.from; case 'unchained': return String(notice.spec); case 'settings': return notice.kind; case 'not_opened': case 'missions_out': case 'unopened': return notice.name; case 'unusable': return notice.computer; case 'order': return `${notice.kind}|${notice.about}`; case 'not_cloned': case 'removed': case 'travels_more': return '' } }
const idOf = (notice: CloudNotice): string => `${notice.at}|${notice.projectId}|${notice.code}|${partOf(notice)}`

function readSeen(): string[] {
  try { const seen = JSON.parse(localStorage.getItem(SEEN_KEY) ?? '[]') as unknown; return Array.isArray(seen) ? seen.filter((id): id is string => typeof id === 'string') : [] } catch { return [] }
}

/** What happened by itself and the person should know, one line each, until they dismiss it on this computer. */
export function NoticesCard() {
  const { t } = useTranslation('cloudProfiles')
  const recent = useCloud((cloud) => cloud.recent)
  // Also of one that is no longer in the cloud.
  const { projects } = useDesktop()
  const [seen, setSeen] = useState(readSeen)
  const notices = recent.filter((notice) => !seen.includes(idOf(notice)))
  if (!notices.length) return null
  const dismiss = (notice: CloudNotice): void => {
    // Only what the server still tells is worth remembering.
    const next = [...seen, idOf(notice)].filter((id) => recent.some((item) => idOf(item) === id))
    setSeen(next)
    try { localStorage.setItem(SEEN_KEY, JSON.stringify(next)) } catch { /* it comes back next time */ }
  }
  return (
    <SettingsCard title={t('notices.title')} data-testid="cloud-notices">
      <ul className="divide-y divide-border">
        {notices.map((notice) => (
          <li key={idOf(notice)} className="flex items-start gap-2 py-1.5" data-testid="cloud-notice">
            <div className="min-w-0 flex-1">
              <p className="break-words text-body text-foreground">{noticeWords(t, notice)}</p>
              <p className="text-caption text-muted-foreground">{[projects.find(({ id }) => id === notice.projectId)?.name, sinceWords(notice.at)].filter(Boolean).join(' · ')}</p>
            </div>
            <button type="button" onClick={() => dismiss(notice)} aria-label={t('notices.dismiss')} title={t('notices.dismiss')} data-testid="cloud-notice-dismiss"
              className="flex h-6 w-6 shrink-0 items-center justify-center rounded-control text-muted-foreground transition-colors hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring"><X className="h-3.5 w-3.5" aria-hidden /></button>
          </li>
        ))}
      </ul>
    </SettingsCard>
  )
}
