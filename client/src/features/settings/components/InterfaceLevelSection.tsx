import { useContext, useEffect, useId, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { SquareTerminal } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import { HelpHint } from '../../../components/HelpHint'
import { SharedWebSocketContext } from '../../../hooks/useSharedWebSocket'
import { fetchInterfaceState, patchInterfaceState, readInterfaceState, type InterfaceLevel, type InterfacePatch, type InterfaceState } from '../../../lib/interface-level'
import { ChoiceGroup } from './AccessibilitySection'
import { SettingsCard } from './SettingsCard'

/**
 * Settings ▸ Appearance ▸ Interface: adapt to what I use (`auto`, concepts
 * appear when useful) or show everything (`full`), and "Show the tips again"
 * for the "coming from Claude Code / Codex" hints. App-wide, on the server
 * (`/api/interface`), so it applies in every window and MCP sees the same
 * value (`specrails_settings` section `interface`). Self-contained: the
 * settings window has no interface provider of its own.
 */
export function InterfaceLevelSection() {
  const { t } = useTranslation('settings')
  const [state, setState] = useState<InterfaceState | null>(null)
  const [error, setError] = useState<'load' | 'save' | null>(null)
  const [busy, setBusy] = useState(false)
  const [tipsReset, setTipsReset] = useState(false)

  useEffect(() => {
    let alive = true
    fetchInterfaceState()
      .then((next) => { if (alive) setState(next) })
      .catch(() => { if (alive) setError('load') })
    return () => { alive = false }
  }, [])

  // A change elsewhere (the sidebar's "Show everything", MCP) shows here at once.
  const ws = useContext(SharedWebSocketContext)
  const handlerId = `interface-level-settings:${useId()}`
  const registerHandler = ws?.registerHandler
  const unregisterHandler = ws?.unregisterHandler
  useEffect(() => {
    if (!registerHandler || !unregisterHandler) return
    registerHandler(handlerId, (message) => {
      const msg = message as { type?: unknown; state?: unknown } | null
      if (msg?.type !== 'desktop.interface') return
      const next = readInterfaceState(msg.state)
      if (next) setState(next)
    })
    return () => unregisterHandler(handlerId)
  }, [registerHandler, unregisterHandler, handlerId])

  const save = async (patch: InterfacePatch): Promise<boolean> => {
    setBusy(true)
    setError(null)
    try {
      const next = await patchInterfaceState(patch)
      if (next) setState(next)
      return true
    } catch {
      setError('save')
      return false
    } finally {
      setBusy(false)
    }
  }

  const level: InterfaceLevel = state?.level ?? 'auto'
  return (
    <SettingsCard
      title={t('interfaceLevel.title')}
      description={t('interfaceLevel.description')}
      action={<HelpHint topic="interfaceLevel" />}
      data-testid="interface-level-section"
    >
      <ChoiceGroup<InterfaceLevel>
        name="app-interface-level"
        legend={t('interfaceLevel.title')}
        value={level}
        onChange={(next) => { if (next !== level && !busy) void save({ level: next }) }}
        testId="interface-level-choice"
        options={[
          { value: 'auto', label: t('interfaceLevel.auto'), hint: t('interfaceLevel.autoHint') },
          { value: 'full', label: t('interfaceLevel.full'), hint: t('interfaceLevel.fullHint') },
        ]}
      />
      {state?.baseline === 'existing' && level === 'auto' && (
        <p className="mt-2 text-xs text-muted-foreground" data-testid="interface-level-existing">{t('interfaceLevel.existing')}</p>
      )}
      <div className="mt-3 flex items-center justify-between gap-3">
        <p className="flex min-w-0 items-center gap-1.5 text-label">
          <SquareTerminal className="size-3.5 shrink-0 text-muted-foreground" aria-hidden />
          {t('interfaceLevel.tipsTitle')}
        </p>
        <Button
          size="sm"
          variant="secondary"
          className="h-7 shrink-0 text-xs"
          disabled={busy || !state}
          onClick={() => { void save({ hintsSeen: [] }).then((ok) => setTipsReset(ok)) }}
          data-testid="interface-level-reset-hints"
        >
          {t('interfaceLevel.resetHints')}
        </Button>
      </div>
      {tipsReset && <p className="mt-2 text-xs text-muted-foreground" role="status" data-testid="interface-level-reset-hints-done">{t('interfaceLevel.resetHintsDone')}</p>}
      {error && <p className="mt-2 text-xs text-destructive" role="alert" data-testid="interface-level-error">{t(error === 'load' ? 'interfaceLevel.loadFailed' : 'interfaceLevel.failed')}</p>}
    </SettingsCard>
  )
}
