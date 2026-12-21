import type { useTerminals } from '../../terminals/context/TerminalsContext'
import { activateMissionTerminalTab, addMissionTerminalTab, getMissionTerminalTabs, nextMissionTerminalName } from './mission-terminal-tabs'

type Terminals = Pick<ReturnType<typeof useTerminals>, 'create' | 'createAndType'>

/**
 * A new terminal tab of a mission. The shell starts in the mission's own worktree
 * (the server resolves `conversationId`); `command` is typed into it, not started.
 */
export async function addMissionTerminal(terminals: Terminals, conversationId: string, projectId: string, command?: string): Promise<boolean> {
  const opts = { conversationId, name: nextMissionTerminalName(conversationId) }
  const session = command === undefined
    ? await terminals.create(projectId, opts)
    : await terminals.createAndType(projectId, command, opts)
  if (session) addMissionTerminalTab(conversationId, session.id)
  return !!session
}

/** Shows the mission's terminal tabs, creating terminal "1" when there is none. */
export async function openMissionTerminal(terminals: Terminals, conversationId: string, projectId: string): Promise<void> {
  const { tabs, active } = getMissionTerminalTabs(conversationId)
  if (tabs.length === 0) await addMissionTerminal(terminals, conversationId, projectId)
  else if (active === null) activateMissionTerminalTab(conversationId, tabs[tabs.length - 1].sessionId)
}

/** The keyboard shortcut: from a terminal tab back to the mission, otherwise to the terminal. */
export async function toggleMissionTerminal(terminals: Terminals, conversationId: string, projectId: string): Promise<void> {
  if (getMissionTerminalTabs(conversationId).active !== null) activateMissionTerminalTab(conversationId, null)
  else await openMissionTerminal(terminals, conversationId, projectId)
}
