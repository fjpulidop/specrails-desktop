import { createContext, useSyncExternalStore } from 'react'
import type { useTerminals } from '../../terminals/context/TerminalsContext'
import { activateMissionTerminalTab, addMissionTerminalTab, getMissionTerminalTabs } from './mission-terminal-tabs'
import { addMissionTerminal } from './mission-terminal-actions'
import { commandTerminalName } from './run-command'

type Terminals = Pick<ReturnType<typeof useTerminals>, 'create' | 'createAndType' | 'kill' | 'stopRun' | 'isOpen'>
type PanelTerminals = Pick<ReturnType<typeof useTerminals>, 'create' | 'createAndType' | 'setActive' | 'setVisibility'>

/** A command run from a mission's reply, shown as a box under its block. */
export interface MissionCommandRun {
  /** A block can be run again: the box shows only the last time. */
  turn: number
  command: string
  projectId: string
  sessionId: string | null
  /** Its name in the terminal that the mission's commands share, which stays; null when it has one of its own. */
  runId: string | null
  output: string
  status: 'running' | 'stopping' | 'done' | 'stopped'
  exitCode: number | null
}

/** The message a command block belongs to; null while it is still being written (nothing runs from it yet). */
export const CommandMessageContext = createContext<string | null>('')

export const commandRunKey = (conversationId: string, messageId: string, command: string) => `${conversationId}\n${messageId}\n${command}`

/** Run again while it goes on (a server), it has this long to end by itself, and then this long by force. */
const TIME_TO_END_MS = [2_000, 1_000]

const runs = new Map<string, MissionCommandRun>()
const listeners = new Set<() => void>()
const notify = () => listeners.forEach(fn => fn())
let turns = 0

function patch(key: string, turn: number, next: Partial<MissionCommandRun>) {
  const current = runs.get(key)
  if (current?.turn !== turn) return
  runs.set(key, { ...current, ...next })
  notify()
}

export const goesOn = (run: MissionCommandRun | null | undefined): boolean => run?.status === 'running' || run?.status === 'stopping'

const isTab = (conversationId: string, sessionId: string) => getMissionTerminalTabs(conversationId).tabs.some(tab => tab.sessionId === sessionId)

/** Resolves when the command of that box has ended, or after `ms`. */
function ended(key: string, ms: number): Promise<void> {
  return new Promise((resolve) => {
    const done = () => { clearTimeout(limit); listeners.delete(look); resolve() }
    const look = () => { if (!goesOn(runs.get(key))) done() }
    const limit = setTimeout(done, ms)
    listeners.add(look)
    look()
  })
}

/**
 * Runs the command in the terminal that the mission's commands share: what one leaves (a variable, a folder) is
 * there for the next. Its box shows what it writes.
 */
export async function startCommandRun(terminals: Terminals, key: string, conversationId: string, projectId: string, command: string): Promise<boolean> {
  const previous = runs.get(key)
  if (previous && goesOn(previous)) {
    // It is about to begin: pressing twice does not run it twice.
    if (!previous.sessionId) return false
    if (previous.runId) for (const ms of TIME_TO_END_MS) { await stopCommandRun(terminals, key); await ended(key, ms) }
    else if (!isTab(conversationId, previous.sessionId)) void terminals.kill(projectId, previous.sessionId)
  }
  const turn = ++turns
  runs.set(key, { turn, command, projectId, sessionId: null, runId: null, output: '', status: 'running', exitCode: null })
  notify()
  return launch(terminals, key, conversationId, turn, true)
}

async function launch(terminals: Terminals, key: string, conversationId: string, turn: number, shared: boolean): Promise<boolean> {
  const { projectId, command } = runs.get(key)!
  const session = await terminals.create(projectId, {
    conversationId, shared, cols: 120,
    run: {
      command,
      onOutput: (output) => patch(key, turn, { output }),
      onEnd: (exitCode, gone) => {
        patch(key, turn, { status: exitCode === null || runs.get(key)?.status === 'stopping' ? 'stopped' : 'done', exitCode })
        const kept = !!gone && isTab(conversationId, gone)
        // Nobody else shows it: the box keeps the text, the session is released.
        if (gone && !kept) queueMicrotask(() => void terminals.kill(projectId, gone))
        return kept
      },
      // That shell takes no commands: this one has a terminal of its own, which ends with it.
      onUnanswered: () => {
        if (runs.get(key)?.turn !== turn) return
        patch(key, turn, { sessionId: null, runId: null })
        void launch(terminals, key, conversationId, turn, false)
      },
    },
  })
  if (!session) {
    if (runs.get(key)?.turn === turn) { runs.delete(key); notify() }
    return false
  }
  patch(key, turn, { sessionId: session.id, runId: session.runId ?? null })
  return true
}

/** Ctrl-C, as in any terminal; pressed again, by force. */
export async function stopCommandRun(terminals: Terminals, key: string): Promise<void> {
  const run = runs.get(key)
  if (!run?.sessionId || !goesOn(run)) return
  if (!run.runId) {
    patch(key, run.turn, { status: 'stopped' })
    void terminals.kill(run.projectId, run.sessionId)
    return
  }
  patch(key, run.turn, { status: 'stopping' })
  const heard = await terminals.stopRun(run.projectId, run.sessionId, run.runId)
  // Either it has just ended, and that is about to be told, or nobody was there to stop it.
  if (!heard && runs.get(key)?.status === 'stopping') patch(key, run.turn, { status: 'running' })
}

/**
 * Shows its terminal as a tab: to answer a prompt, to keep it at hand, to go on where the commands left it.
 * Once that one is gone, a new terminal gets the command typed, not started: running it again is the person's call.
 */
export async function openCommandRunInTerminal(terminals: Terminals, key: string, conversationId: string) {
  const run = runs.get(key)
  if (!run) return
  if (run.sessionId && isTab(conversationId, run.sessionId)) activateMissionTerminalTab(conversationId, run.sessionId)
  else if (run.sessionId && terminals.isOpen(run.sessionId)) addMissionTerminalTab(conversationId, run.sessionId)
  else await addMissionTerminal(terminals, conversationId, run.projectId, run.command)
}

/** Where a mission has no column of its own: the command runs in that same terminal, shown in the panel below. */
export async function runCommandInPanel(terminals: PanelTerminals, conversationId: string, projectId: string, command: string): Promise<boolean> {
  const show = (sessionId: string) => { terminals.setActive(projectId, sessionId); terminals.setVisibility(projectId, 'restored') }
  const session = await terminals.create(projectId, {
    conversationId, shared: true,
    run: {
      command,
      onOutput: () => {},
      onEnd: () => true,
      onUnanswered: () => void terminals.createAndType(projectId, `${command}\n`, { name: commandTerminalName(command), conversationId }).then((typed) => { if (typed) show(typed.id) }),
    },
  })
  if (session) show(session.id)
  return !!session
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
