import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Input } from '../../../components/ui/input'
import { API_ORIGIN } from '../../../lib/origin'
import { notifyError } from '../../../lib/notify-error'

/** Highest threshold the server accepts (MAX_CONFIRM_ABOVE_USD). */
const MAX_USD = 1000

/**
 * "Ask before spending": the USD threshold above which a costly MCP call needs
 * the person's confirmation. It goes through `PATCH /api/mcp-admin/preferences`.
 */
export function McpPreferencesCard({ confirmAboveUsd, onChange }: { confirmAboveUsd: number; onChange: (confirmAboveUsd: number) => void }) {
  const { t } = useTranslation('mcp')
  const [draft, setDraft] = useState(String(confirmAboveUsd))
  const [busy, setBusy] = useState(false)

  useEffect(() => { setDraft(String(confirmAboveUsd)) }, [confirmAboveUsd])

  const save = async (amount: number) => {
    setBusy(true)
    try {
      const r = await fetch(`${API_ORIGIN}/api/mcp-admin/preferences`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ confirmAboveUsd: amount }),
      })
      const body = (await r.json().catch(() => ({}))) as { confirmAboveUsd?: number; error?: string }
      if (!r.ok) throw new Error(body.error ?? `HTTP ${r.status}`)
      onChange(body.confirmAboveUsd ?? amount)
    } catch (e) {
      setDraft(String(confirmAboveUsd))
      notifyError(t('preferences.saveFailed'), { detail: (e as Error).message, retry: () => void save(amount) })
    } finally {
      setBusy(false)
    }
  }

  const commit = () => {
    const parsed = Number(draft.replace(',', '.'))
    if (draft.trim() === '' || !Number.isFinite(parsed) || parsed < 0 || parsed > MAX_USD) {
      setDraft(String(confirmAboveUsd))
      notifyError(t('preferences.thresholdInvalid', { max: MAX_USD }))
      return
    }
    if (parsed !== confirmAboveUsd) void save(parsed)
  }

  return (
    <div className="flex items-start justify-between gap-3 rounded-lg border border-border p-3" data-testid="mcp-preferences">
      <label htmlFor="mcp-confirm-above" className="min-w-0">
        <span className="block text-sm font-medium">{t('preferences.threshold')}</span>
        <span className="block text-xs text-muted-foreground">{t('preferences.thresholdHelp')}</span>
      </label>
      <div className="flex shrink-0 items-center gap-1">
        <span className="text-xs text-muted-foreground" aria-hidden>$</span>
        <Input
          id="mcp-confirm-above"
          type="number"
          inputMode="decimal"
          min={0}
          max={MAX_USD}
          step={0.1}
          value={draft}
          disabled={busy}
          onChange={(e) => setDraft(e.target.value)}
          onBlur={commit}
          onKeyDown={(e) => { if (e.key === 'Enter') commit() }}
          className="h-7 w-20 tabular-nums"
        />
      </div>
    </div>
  )
}
