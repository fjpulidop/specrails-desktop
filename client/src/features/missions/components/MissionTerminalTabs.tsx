import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, X } from 'lucide-react'
import { cn } from '../../../lib/utils'
import { useTerminals, useProjectTerminals } from '../../terminals/context/TerminalsContext'
import { TerminalViewport } from '../../terminals/components/terminal/TerminalViewport'
import { FEATURE_TERMINAL_PANEL } from '../../../lib/feature-flags'
import {
  activateMissionTerminalTab, addMissionTerminalTab, nextMissionTerminalName, pruneMissionTerminalTabs,
  removeMissionTerminalTab, renameMissionTerminalTab, useMissionTerminalTabs,
} from '../lib/mission-terminal-tabs'

/**
 * Opens a terminal as a tab of one mission. The shell starts in the mission's own
 * worktree (the server resolves `conversationId`); the tab is named by the mission's counter.
 */
export function useMissionTerminalActions(conversationId: string | null | undefined, projectId: string | null | undefined) {
  const terminals = useTerminals()
  const tabs = useMissionTerminalTabs(conversationId)
  const addTab = useCallback(async () => {
    if (!conversationId || !projectId) return
    const name = nextMissionTerminalName(conversationId)
    const session = await terminals.create(projectId, { conversationId, name })
    if (session) addMissionTerminalTab(conversationId, session.id)
  }, [conversationId, projectId, terminals])
  /** The header's button: the first press creates terminal "1"; later ones show the terminal tabs again. */
  const openTerminal = useCallback(async () => {
    if (!conversationId) return
    if (tabs.tabs.length === 0) await addTab()
    else if (tabs.active === null) activateMissionTerminalTab(conversationId, tabs.tabs[tabs.tabs.length - 1].sessionId)
  }, [addTab, conversationId, tabs])
  const closeTab = useCallback((sessionId: string) => {
    if (!conversationId || !projectId) return
    removeMissionTerminalTab(conversationId, sessionId)
    void terminals.kill(projectId, sessionId)
  }, [conversationId, projectId, terminals])
  return { enabled: FEATURE_TERMINAL_PANEL && !!conversationId && !!projectId, openTerminal, addTab, closeTab }
}

function TabName({ conversationId, projectId, sessionId, name }: { conversationId: string; projectId: string; sessionId: string; name: string }) {
  const { t } = useTranslation('agent')
  const terminals = useTerminals()
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(name)
  const done = useRef(false)
  const commit = (save: boolean) => {
    if (done.current) return
    done.current = true
    setEditing(false)
    const next = draft.trim()
    if (save && next && next !== name) {
      renameMissionTerminalTab(conversationId, sessionId, next)
      void terminals.rename(projectId, sessionId, next)
    }
  }
  if (editing) return (
    <input
      autoFocus
      value={draft}
      maxLength={60}
      aria-label={t('terminalTabs.rename')}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => commit(true)}
      onKeyDown={(e) => {
        if (e.key === 'Enter') { e.preventDefault(); commit(true) }
        else if (e.key === 'Escape') { e.preventDefault(); commit(false) }
      }}
      className="w-20 rounded-sm border border-accent-primary/40 bg-surface/60 px-1 text-xs text-foreground outline-none"
    />
  )
  return (
    <span
      title={t('terminalTabs.renameHint')}
      aria-label={`${name} — ${t('terminalTabs.renameHint')}`}
      onDoubleClick={() => { done.current = false; setDraft(name); setEditing(true) }}
      className="max-w-[10rem] truncate"
    >{name}</span>
  )
}

/**
 * A mission's column: while it has terminal tabs, a tab bar (Mission + one tab per
 * terminal) sits above its content. The conversation stays mounted when a terminal
 * tab shows, so going back loses nothing; a terminal's xterm lives on in the
 * terminals host and is only reparented into the viewport.
 */
export function MissionTerminalTabs({ conversationId, projectId, children }: { conversationId: string | null; projectId: string | null; children: ReactNode }) {
  const { t } = useTranslation('agent')
  const state = useMissionTerminalTabs(conversationId)
  const { sessions } = useProjectTerminals(projectId)
  const { addTab, closeTab } = useMissionTerminalActions(conversationId, projectId)

  // A session that ended on its own (shell exit, killed elsewhere) drops its tab.
  useEffect(() => {
    if (!conversationId || state.tabs.length === 0) return
    pruneMissionTerminalTabs(conversationId, new Set(sessions.map(s => s.id)))
  }, [conversationId, sessions, state.tabs.length])

  // One structure whether or not terminal tabs exist, so opening the first or closing the last never remounts the conversation.
  const hasTabs = !!conversationId && !!projectId && state.tabs.length > 0
  const missionShown = state.active === null || !hasTabs
  return (
    <div className="flex h-full min-h-0 flex-col" data-testid="mission-terminal-tabs-root">
      {hasTabs && <div role="tablist" aria-label={t('terminalTabs.label')} className="flex shrink-0 items-center gap-1 border-b border-border/50 bg-surface/30 px-2 pt-1">
        <button
          type="button" role="tab" aria-selected={missionShown}
          onClick={() => activateMissionTerminalTab(conversationId!, null)}
          className={cn('rounded-t-md px-3 py-1 text-xs', missionShown ? 'bg-background text-foreground' : 'text-muted-foreground hover:text-foreground')}
        >{t('terminalTabs.mission')}</button>
        {state.tabs.map(tab => {
          const selected = state.active === tab.sessionId
          return (
            <div key={tab.sessionId} className={cn('flex items-center gap-1 rounded-t-md pl-3 pr-1 text-xs', selected ? 'bg-background text-foreground' : 'text-muted-foreground hover:text-foreground')}>
              <button type="button" role="tab" aria-selected={selected} onClick={() => activateMissionTerminalTab(conversationId, tab.sessionId)} className="py-1">
                <TabName conversationId={conversationId} projectId={projectId} sessionId={tab.sessionId} name={tab.name} />
              </button>
              <button type="button" aria-label={t('terminalTabs.close', { name: tab.name })} onClick={() => closeTab(tab.sessionId)} className="rounded p-0.5 hover:bg-muted">
                <X className="h-3 w-3" />
              </button>
            </div>
          )
        })}
        <button type="button" aria-label={t('terminalTabs.add')} title={t('terminalTabs.add')} onClick={() => void addTab()} className="ml-1 rounded p-1 text-muted-foreground hover:bg-muted hover:text-foreground">
          <Plus className="h-3.5 w-3.5" />
        </button>
      </div>}
      <div className={cn('min-h-0 flex-1', !missionShown && 'hidden')} data-testid="mission-tab-panel">{children}</div>
      {!missionShown && <div className="flex min-h-0 flex-1" data-testid="mission-terminal-panel"><TerminalViewport activeId={state.active} /></div>}
    </div>
  )
}
