import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { API_ORIGIN } from '../../../lib/origin'
import { notifyError } from '../../../lib/notify-error'
import { SettingsCard } from './SettingsCard'
import { SettingsSelect } from './SettingsSelect'

const URL = `${API_ORIGIN}/api/settings`
const CHOICES = ['1', '2', '3', '4'].map((places) => ({ value: places, label: places }))

/** App settings ▸ Advanced: how many Specs are built alone at the same time on this computer. Fewer stop none of those at work. */
export function RailsAtOnceSection() {
  const { t } = useTranslation('settings')
  /** Empty until the server says it. */
  const [places, setPlaces] = useState('')

  useEffect(() => {
    let alive = true
    Promise.resolve()
      .then(() => fetch(URL))
      .then((res) => (res?.ok ? res.json() : null))
      .then((settings: { railCapacity?: number } | null) => { if (alive && settings?.railCapacity) setPlaces(String(settings.railCapacity)) })
      .catch(() => {})
    return () => { alive = false }
  }, [])

  async function choose(next: string): Promise<void> {
    setPlaces(next)
    try {
      const res = await fetch(URL, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ railCapacity: Number(next) }) })
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
    } catch (error) {
      setPlaces(places)
      notifyError(t('errors.saveFailed'), { detail: (error as Error).message, retry: () => void choose(next) })
    }
  }

  return (
    <SettingsCard
      title={t('desktop.railsLabel')}
      description={t('desktop.railsHelper')}
      data-testid="rails-at-once"
      action={<SettingsSelect aria-label={t('desktop.railsLabel')} value={places} onChange={(next) => void choose(next)} options={CHOICES} disabled={!places} className="h-8 w-16 shrink-0 text-xs" />}
    />
  )
}
