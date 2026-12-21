import { createContext, useSyncExternalStore } from 'react'
import type { useTerminals } from '../../terminals/context/TerminalsContext'
import { activateMissionTerminalTab, addMissionTerminalTab, getMissionTerminalTabs } from './mission-terminal-tabs'
import { addMissionTerminal } from './mission-terminal-actions'

type Terminals = Pick<ReturnType<typeof useTerminals>, 'create' | 'createAndType' | 'kill'>

/** A command run from a mission's reply, shown as a box under its block. */
export interface MissionCommandRun {
  command: string
  projectId: string
  sessionId: string | null
  output: string
  status: 'running' | 'done' | 'stopped'
  exitCode: number | null
}

/** The message a command block belongs to; null while it is still being written (nothing runs from it yet). */
export const CommandMessageContext = createContext<string | null>('')

export const commandRunKey = (conversationId: string, messageId: string, command: string) => `${conversationId}\n${messageId}\n${command}`

const runs = new Map<string, MissionCommandRun>()
const listeners = new Set<() => void>()
const notify = () => listeners.forEach(fn => fn())

function patch(key: string, run: MissionCommandRun, next: Partial<MissionCommandRun>) {
  // A newer run of the same block owns the box now.
  const current = runs.get(key)
  if (!current || current.command !== run.command || current.sessionId !== run.sessionId) return
  runs.set(key, { ...current, ...next })
  notify()
}

const isTab = (conversationId: string, sessionId: string) => getMissionTerminalTabs(conversationId).tabs.some(tab => tab.sessionId === sessionId)

export async function startCommandRun(terminals: Terminals, key: string, conversationId: string, projectId: string, command: string): Promise<boolean> {
  const previous = runs.get(key)
  if (previous?.status === 'running' && previous.sessionId && !isTab(conversationId, previous.sessionId)) void terminals.kill(projectId, previous.sessionId)
  let run: MissionCommandRun = { command, projectId, sessionId: null, output: '', status: 'running', exitCode: null }
  runs.set(key, run)
  notify()
  let output = ''
  const session = await terminals.create(projectId, {
    conversationId, cols: 120, name: command.slice(0, 60),
    run: {
      command,
      onOutput: (text) => { output = text; patch(key, run, { output: text }) },
      onEnd: (exitCode) => {
        patch(key, run, { status: 'done', exitCode })
        const kept = !!run.sessionId && isTab(conversationId, run.sessionId)
        // Nobody else shows it: the box keeps the text, the session is released.
        if (!kept && run.sessionId) { const id = run.sessionId; queueMicrotask(() => void terminals.kill(projectId, id)) }
        return kept
      },
    },
  })
  if (runs.get(key) !== run) {
    if (session) void terminals.kill(projectId, session.id)
    return false
  }
  if (!session) {
    runs.delete(key)
    notify()
    return false
  }
  run = { ...run, sessionId: session.id }
  runs.set(key, { ...run, output })
  notify()
  return true
}

export function stopCommandRun(terminals: Terminals, key: string) {
  const run = runs.get(key)
  if (!run?.sessionId || run.status !== 'running') return
  patch(key, run, { status: 'stopped' })
  void terminals.kill(run.projectId, run.sessionId)
}

/**
 * While it runs, the same process moves to a terminal tab (to answer a prompt, or keep it at hand).
 * Once it has ended, a new terminal gets the command typed, not started: running it again is the person's call.
 */
export async function openCommandRunInTerminal(terminals: Terminals, key: string, conversationId: string) {
  const run = runs.get(key)
  if (!run) return
  if (run.sessionId && isTab(conversationId, run.sessionId)) activateMissionTerminalTab(conversationId, run.sessionId)
  else if (run.sessionId && run.status === 'running') addMissionTerminalTab(conversationId, run.sessionId)
  else await addMissionTerminal(terminals, conversationId, run.projectId, run.command)
}

export function resetMissionCommandRunsForTests() {
  runs.clear()
  notify()
}

export function useMissionCommandRun(key: string | null): MissionCommandRun | null {
  return useSyncExternalStore(
    (fn) => { listeners.add(fn); return () => { listeners.delete(fn) } },
    () => (key ? runs.get(key) ?? null : null),
  )
}
