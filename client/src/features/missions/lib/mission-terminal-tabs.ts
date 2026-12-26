import { createContext, useSyncExternalStore } from 'react'

/** A terminal tab of a mission: `sessionId` is the identity, `name` is only a label (two tabs may share one). */
export interface MissionTerminalTab { sessionId: string; name: string }

/** `active` is a terminal session id, or null while the mission tab shows. */
export interface MissionTerminalTabsState {
  tabs: readonly MissionTerminalTab[]
  active: string | null
  /** Last number handed out: the next tab is counter + 1; it restarts when no terminal tab is left. */
  counter: number
}

const EMPTY: MissionTerminalTabsState = { tabs: [], active: null, counter: 0 }
const states = new Map<string, MissionTerminalTabsState>()
const listeners = new Set<() => void>()
/** Sessions already seen alive: only those can be found "ended". A tab brought from another window waits for its session. */
const seen = new Set<string>()

/** True inside a mission column, where a terminal opens as a tab instead of in the bottom panel. */
export const MissionTerminalHostContext = createContext(false)

function set(conversationId: string, next: MissionTerminalTabsState) {
  if (next.tabs.length === 0 && next.counter === 0) states.delete(conversationId)
  else states.set(conversationId, next)
  listeners.forEach(fn => fn())
}

export function getMissionTerminalTabs(conversationId: string): MissionTerminalTabsState {
  return states.get(conversationId) ?? EMPTY
}

/** The name the next terminal tab of this mission takes. */
export function nextMissionTerminalName(conversationId: string): string {
  return String(getMissionTerminalTabs(conversationId).counter + 1)
}

/** Shows a session as the active tab; a new one is named with the next number. */
export function addMissionTerminalTab(conversationId: string, sessionId: string): MissionTerminalTab {
  const state = getMissionTerminalTabs(conversationId)
  const there = state.tabs.find(tab => tab.sessionId === sessionId)
  if (there) { activateMissionTerminalTab(conversationId, sessionId); return there }
  const counter = state.counter + 1
  const tab = { sessionId, name: String(counter) }
  set(conversationId, { tabs: [...state.tabs, tab], active: sessionId, counter })
  return tab
}

export function renameMissionTerminalTab(conversationId: string, sessionId: string, name: string) {
  const state = getMissionTerminalTabs(conversationId)
  const trimmed = name.trim()
  if (!trimmed) return
  set(conversationId, { ...state, tabs: state.tabs.map(tab => tab.sessionId === sessionId ? { ...tab, name: trimmed } : tab) })
}

export function activateMissionTerminalTab(conversationId: string, sessionId: string | null) {
  const state = getMissionTerminalTabs(conversationId)
  if (sessionId !== null && !state.tabs.some(tab => tab.sessionId === sessionId)) return
  set(conversationId, { ...state, active: sessionId })
}

export function removeMissionTerminalTab(conversationId: string, sessionId: string) {
  const state = getMissionTerminalTabs(conversationId)
  const index = state.tabs.findIndex(tab => tab.sessionId === sessionId)
  if (index < 0) return
  const tabs = state.tabs.filter(tab => tab.sessionId !== sessionId)
  const active = state.active === sessionId ? (tabs[Math.min(index, tabs.length - 1)]?.sessionId ?? null) : state.active
  set(conversationId, { tabs, active, counter: tabs.length === 0 ? 0 : state.counter })
}

/** Drops tabs whose session no longer exists (it ended on its own). */
export function pruneMissionTerminalTabs(conversationId: string, liveSessionIds: ReadonlySet<string>) {
  for (const tab of getMissionTerminalTabs(conversationId).tabs) {
    if (liveSessionIds.has(tab.sessionId)) seen.add(tab.sessionId)
    else if (seen.has(tab.sessionId)) removeMissionTerminalTab(conversationId, tab.sessionId)
  }
}

/** Takes over the tabs of a mission moved from another window; anything malformed is ignored. */
export function restoreMissionTerminalTabs(conversationId: string, value: unknown) {
  const snapshot = value as Partial<MissionTerminalTabsState> | null | undefined
  if (!snapshot || !Array.isArray(snapshot.tabs)) return
  const tabs = snapshot.tabs.filter(tab => typeof tab?.sessionId === 'string' && typeof tab.name === 'string')
  tabs.forEach(tab => seen.delete(tab.sessionId))
  set(conversationId, {
    tabs,
    active: tabs.some(tab => tab.sessionId === snapshot.active) ? snapshot.active! : null,
    counter: tabs.length === 0 ? 0 : Math.max(Number.isInteger(snapshot.counter) ? snapshot.counter! : 0, tabs.length),
  })
}

export function resetMissionTerminalTabsForTests() {
  states.clear()
  seen.clear()
  listeners.forEach(fn => fn())
}

export function useMissionTerminalTabs(conversationId: string | null | undefined): MissionTerminalTabsState {
  return useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => { listeners.delete(fn) } },
    () => conversationId ? getMissionTerminalTabs(conversationId) : EMPTY,
  )
}
