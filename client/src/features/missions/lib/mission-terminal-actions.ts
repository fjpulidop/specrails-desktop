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

/** Shows the mission's terminal tabs. When there is none, the terminal where the commands of its replies run, as they left it. */
export async function openMissionTerminal(terminals: Terminals, conversationId: string, projectId: string): Promise<void> {
  const { tabs, active } = getMissionTerminalTabs(conversationId)
  if (tabs.length === 0) {
    const session = await terminals.create(projectId, { conversationId, shared: true })
    if (session) addMissionTerminalTab(conversationId, session.id)
  } else if (active === null) activateMissionTerminalTab(conversationId, tabs[tabs.length - 1].sessionId)
}

/** The keyboard shortcut: from a terminal tab back to the mission, otherwise to the terminal. */
export async function toggleMissionTerminal(terminals: Terminals, conversationId: string, projectId: string): Promise<void> {
  if (getMissionTerminalTabs(conversationId).active !== null) activateMissionTerminalTab(conversationId, null)
  else await openMissionTerminal(terminals, conversationId, projectId)
}
