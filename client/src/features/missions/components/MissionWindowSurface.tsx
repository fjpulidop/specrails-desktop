import { getCurrentWindow } from '@tauri-apps/api/window'
import { isTauri } from '../../../lib/tauri-shell'
import { useEffect } from 'react'
import { useTranslation } from 'react-i18next'
import { useMissionWindows } from '../context/MissionWindowsContext'
import { useAgentChat } from '../context/AgentChatContext'
import { AgentModeSurface } from './AgentModeSurface'

/** A native mission window reuses the conversation and tools, without sidebars,
 * main navigation, global notifications or updater/sidecar lifecycle hooks. */
export function MissionWindowSurface() {
  const { t } = useTranslation('agent')
  const { current, initialized } = useMissionWindows()
  const { active } = useAgentChat()
  useEffect(() => {
    if (!isTauri() || !current || active?.id !== current.conversationId) return
    void getCurrentWindow().setTitle(`${active.title?.trim() || t('header.untitled')} — Specrails`).catch(() => {})
  }, [current?.conversationId, active?.id, active?.title, t])
  if (!initialized || !current || active?.id !== current.conversationId) return (
    <div role="status" className="flex flex-1 items-center justify-center text-sm text-muted-foreground">{t('window.loading')}</div>
  )
  return <div className="flex min-h-0 flex-1 overflow-hidden" data-mission-window>
    <div className="flex min-w-0 flex-1 flex-col overflow-hidden">
      <div className="min-h-0 flex-1"><AgentModeSurface /></div>
    </div>
  </div>
}
