import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Plus, X } from 'lucide-react'
import { cn } from '../../../lib/utils'
import { useTerminals, useProjectTerminals } from '../../terminals/context/TerminalsContext'
import { TerminalViewport } from '../../terminals/components/terminal/TerminalViewport'
import { FEATURE_TERMINAL_PANEL } from '../../../lib/feature-flags'
import {
  activateMissionTerminalTab, MissionTerminalHostContext, pruneMissionTerminalTabs,
  removeMissionTerminalTab, renameMissionTerminalTab, useMissionTerminalTabs,
} from '../lib/mission-terminal-tabs'
import { addMissionTerminal, openMissionTerminal } from '../lib/mission-terminal-actions'

/**
 * Opens a terminal as a tab of one mission. The shell starts in the mission's own
 * worktree (the server resolves `conversationId`); the tab is named by the mission's counter.
 */
export function useMissionTerminalActions(conversationId: string | null | undefined, projectId: string | null | undefined) {
  const terminals = useTerminals()
  const addTab = useCallback(async () => {
    if (conversationId && projectId) await addMissionTerminal(terminals, conversationId, projectId)
  }, [conversationId, projectId, terminals])
  /** The header's button: the first press creates terminal "1"; later ones show the terminal tabs again. */
  const openTerminal = useCallback(async () => {
    if (conversationId && projectId) await openMissionTerminal(terminals, conversationId, projectId)
  }, [conversationId, projectId, terminals])
  const closeTab = useCallback((sessionId: string) => {
    if (!conversationId || !projectId) return
    removeMissionTerminalTab(conversationId, sessionId)
    void terminals.kill(projectId, sessionId)
  }, [conversationId, projectId, terminals])
  return { enabled: FEATURE_TERMINAL_PANEL && !!conversationId && !!projectId, openTerminal, addTab, closeTab }
}

/** The box where the person writes to the agent, or the one that writes to the computer that has the mission. */
const CHAT_BOX = '[data-mission-composer] [role="textbox"], [data-mission-composer] textarea'

/**
 * Coming back from a terminal, the person goes on writing to the agent: the chat box of this column takes the
 * focus. When it is the terminal that ended by itself, nothing is taken from a field somewhere else.
 */
function useFocusChatOnReturn(conversationId: string | null, terminal: string | null) {
  const column = useRef<HTMLDivElement>(null)
  const before = useRef({ conversationId, terminal })
  const endedByItself = useRef(false)
  useLayoutEffect(() => {
    const was = before.current
    before.current = { conversationId, terminal }
    const alone = endedByItself.current
    endedByItself.current = false
    if (was.conversationId !== conversationId || was.terminal === null || terminal !== null) return
    const holder = document.activeElement
    if (alone && holder && holder !== document.body && !column.current?.contains(holder)) return
    column.current?.querySelector<HTMLElement>(CHAT_BOX)?.focus({ preventScroll: true })
  }, [conversationId, terminal])
  return { column, endedByItself }
}

/** A tab's label, edited in place on double-click: Enter or leaving saves, Escape discards, an empty name keeps the old one. */
function EditableName({ label, value, inputLabel, maxLength, fullTitle, onSave }: { label: string; value: string; inputLabel: string; fullTitle?: boolean; maxLength?: number; onSave: (name: string) => void }) {
  const { t } = useTranslation('agent')
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState(value)
  const done = useRef(false)
  const commit = (save: boolean) => {
    if (done.current) return
    done.current = true
    setEditing(false)
    const next = draft.trim()
    if (save && next && next !== value) onSave(next)
  }
  if (editing) return (
    <input
      autoFocus
      value={draft}
      maxLength={maxLength}
      aria-label={inputLabel}
      onFocus={(e) => e.target.select()}
      onChange={(e) => setDraft(e.target.value)}
      onBlur={() => commit(true)}
      onClick={(e) => e.stopPropagation()}
      onKeyDown={(e) => {
        e.stopPropagation()
        if (e.key === 'Enter') { e.preventDefault(); commit(true) }
        else if (e.key === 'Escape') { e.preventDefault(); commit(false) }
      }}
      className="w-32 rounded-sm border border-accent-primary/40 bg-surface/60 px-1 text-xs text-foreground outline-none"
    />
  )
  const hint = `${label} — ${t('terminalTabs.renameHint')}`
  return (
    <span
      // A mission's name can be cut: its tooltip carries it whole.
      title={fullTitle ? hint : t('terminalTabs.renameHint')}
      aria-label={hint}
      onDoubleClick={() => { done.current = false; setDraft(value); setEditing(true) }}
      className="block max-w-[16rem] truncate"
    >{label}</span>
  )
}

/**
 * A mission's column: while it has terminal tabs, a tab bar (Mission + one tab per
 * terminal) sits above its content. The conversation stays mounted when a terminal
 * tab shows, so going back loses nothing; a terminal's xterm lives on in the
 * terminals host and is only reparented into the viewport.
 */
export function MissionTerminalTabs({ conversationId, projectId, missionName, onRenameMission, children }: { conversationId: string | null; projectId: string | null; missionName?: string | null; onRenameMission?: (name: string) => void; children: ReactNode }) {
  const { t } = useTranslation('agent')
  const state = useMissionTerminalTabs(conversationId)
  const { sessions } = useProjectTerminals(projectId)
  const { addTab, closeTab } = useMissionTerminalActions(conversationId, projectId)
  const terminals = useTerminals()
  const { column, endedByItself } = useFocusChatOnReturn(conversationId, state.active)

  // A session that ended on its own (shell exit, killed elsewhere) drops its tab.
  useEffect(() => {
    if (!conversationId || state.tabs.length === 0) return
    const live = new Set(sessions.map(s => s.id))
    endedByItself.current = state.active !== null && !live.has(state.active)
    pruneMissionTerminalTabs(conversationId, live)
  }, [conversationId, sessions, state.tabs.length, state.active, endedByItself])

  // One structure whether or not terminal tabs exist, so opening the first or closing the last never remounts the conversation.
  const hasTabs = !!conversationId && !!projectId && state.tabs.length > 0
  const missionShown = state.active === null || !hasTabs
  // Named after the mission, so split columns tell their tabs apart.
  const missionLabel = missionName?.trim() || t('terminalTabs.mission')
  return (
    <div ref={column} className="flex h-full min-h-0 flex-col" data-testid="mission-terminal-tabs-root">
      {hasTabs && <div role="tablist" aria-label={t('terminalTabs.label')} className="flex shrink-0 items-center gap-1 border-b border-border/50 bg-surface/30 px-2 pt-1">
        <button
          type="button" role="tab" aria-selected={missionShown}
          onClick={() => activateMissionTerminalTab(conversationId!, null)}
          className={cn('min-w-0 rounded-t-md px-3 py-1 text-xs', missionShown ? 'bg-background text-foreground' : 'text-muted-foreground hover:text-foreground')}
        >
          <EditableName label={missionLabel} value={missionName?.trim() ?? ''} inputLabel={t('header.rename')} fullTitle onSave={(name) => onRenameMission?.(name)} />
        </button>
        {state.tabs.map(tab => {
          const selected = state.active === tab.sessionId
          return (
            <div key={tab.sessionId} className={cn('flex items-center gap-1 rounded-t-md pl-3 pr-1 text-xs', selected ? 'bg-background text-foreground' : 'text-muted-foreground hover:text-foreground')}>
              <button type="button" role="tab" aria-selected={selected} onClick={() => activateMissionTerminalTab(conversationId, tab.sessionId)} className="py-1">
                <EditableName
                  label={tab.name} value={tab.name} inputLabel={t('terminalTabs.rename')} maxLength={60}
                  onSave={(name) => {
                    renameMissionTerminalTab(conversationId, tab.sessionId, name)
                    void terminals.rename(projectId, tab.sessionId, name)
                  }}
                />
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
      <div className={cn('min-h-0 flex-1', !missionShown && 'hidden')} data-testid="mission-tab-panel">
        <MissionTerminalHostContext.Provider value={!!conversationId && !!projectId}>{children}</MissionTerminalHostContext.Provider>
      </div>
      {!missionShown && <div className="flex min-h-0 flex-1" data-testid="mission-terminal-panel"><TerminalViewport activeId={sessions.some(s => s.id === state.active) ? state.active : null} /></div>}
    </div>
  )
}
