/**
 * One shell that the commands of a mission's replies share. It knows when its shell can take the next command,
 * hands it over, and tells where each one's output begins and ends. The shells' side is in
 * `server/shell-integration/`; processes and files are the terminal manager's.
 */
import {
  TAKE_KEYS, changedVariables, carriedVariables, isTerminalReply, keysOnceTaken, legible, parseVariables, takeMode,
  type SharedShellKind, type ShellVariables, type TakeMode,
} from '../domain/shared-shell'
import type { OscMarkEvent } from './terminal-osc-parser'

/** The prompt has been drawn once nothing more is written for this long. */
const QUIET_MS = 60
/** One that never stops being drawn (a clock) is not waited for any longer. */
const DRAWN_MS = 1_000
/** A shell that reads the key says so at once. If it does not, it is tried again on a new prompt, up to this many times. */
const ANSWER_MS = 1_000
const TRIES = 3
/** The person's start-up files may take their time. */
const START_MS = 20_000
/** Something to read is written, and then nothing for this long, with no mark of ours: that shell gives none. */
const NO_MARKS_MS = 4_000
/** A Ctrl-C may not be heard by a program that is only starting, or by a shell that is only then drawing its line. */
const HEARD_MS = 500
const NEW_PROMPT_MS = 1_500
/** One that goes on for longer (a server, an installation) is not waited for by the next. */
const BRIEF_MS = 3_000
/** What is told of its last commands is kept for whoever looks later, up to this many frames. */
const TOLD_MAX = 200

export type CommandPhase = 'taken' | 'start' | 'end' | 'unanswered'

/** What whoever looks at the terminal is told, between the bytes it belongs between. */
export interface CommandFrame {
  type: 'command'
  id: string
  phase: CommandPhase
  exitCode?: number | null
}

export interface SharedShellPort {
  /** Writes to the shell as a keyboard would. */
  keys(text: string): void
  /** Leaves a command where the shell looks for it. */
  leave(command: string): void
  /** False when the shell has it already: it will say so, and nobody else may run it. */
  takeBack(): boolean
  /** The variables the shell left after its last command. */
  variables(): string
  /** How many bytes the shell has written so far. */
  written(): number
  tell(frame: CommandFrame): void
  /** Ends what the shell is running, whatever it takes. */
  force(): void
}

interface SharedCommand {
  id: string
  text: string
  phase: 'waiting' | 'asked' | 'taken' | 'running' | 'ended'
  exitCode: number | null
  stopping: boolean
  /** How many times the shell has been asked to take it, and has not. */
  tries: number
}

export interface SharedShellOrigin {
  conversationId: string
  kind: SharedShellKind
  /** Where the mission worked when the shell was opened. */
  place: string
  /** What it was given from the shell before it. */
  given: ReadonlyArray<readonly [string, string | null]>
}

export class SharedShell {
  private at: 'drawing' | 'prompt' | 'running' = 'drawing'
  private mode: TakeMode | null = 'type'
  private promptAt = 0
  /** Something is written after the prompt. */
  private typed = false
  /** Enter has been pressed on it, and the shell wants more of that line. */
  private more = false
  private command: SharedCommand | null = null
  private readonly frames: Array<{ at: number; frame: CommandFrame }> = []
  /** Its variables at its first prompt, and after its last command. */
  private first: ShellVariables | null = null
  private now: ShellVariables = new Map()
  private startedAt = 0
  private quiet: NodeJS.Timeout | undefined
  private limit: NodeJS.Timeout | undefined
  private noMarks: NodeJS.Timeout | undefined
  private again: NodeJS.Timeout | undefined
  /** It never answered: nobody asks it again. */
  deaf = false
  private hasTaken = false
  /** It has written something to read; until then, what has not arrived whole. */
  private spoke = false
  private unread = ''
  /** The person has it on screen, or has written in it: it is not closed to make room. */
  kept = false
  usedAt = Date.now()

  constructor(readonly origin: SharedShellOrigin, private readonly port: SharedShellPort) {}

  /** It can take a command now, or as soon as it has drawn its prompt. */
  get free(): boolean {
    return !this.deaf && this.at !== 'running' && (!this.command || this.command.phase === 'ended')
  }

  /** The next command need not wait: this one can take it, or its own goes on for so long that another will. */
  get settled(): boolean {
    const begun = this.command?.phase === 'taken' || this.command?.phase === 'running'
    return this.free || this.deaf || (begun && Date.now() - this.startedAt > BRIEF_MS)
  }

  /** The last command given to it, and how it went. */
  get last(): Readonly<Pick<SharedCommand, 'id' | 'text' | 'phase' | 'exitCode'>> | null { return this.command }

  /** What was told of its commands, with the byte each thing was told at. */
  get told(): ReadonlyArray<{ at: number; frame: CommandFrame }> { return this.frames }

  run(id: string, text: string): void {
    this.usedAt = Date.now()
    this.command = { id, text, phase: 'waiting', exitCode: null, stopping: false, tries: 0 }
    this.wait(START_MS)
  }

  /** A mark signed by this very shell; `at`, the bytes written when it ended. Returns what to tell there. */
  mark(event: OscMarkEvent, at: number): CommandFrame | null {
    const command = this.command
    clearTimeout(this.noMarks)
    switch (event.kind) {
      case 'prompt-start':
        clearTimeout(this.again)
        this.at = 'prompt'
        this.mode = takeMode(event.take)
        this.promptAt = Date.now()
        this.more = false
        if (!this.first) this.first = this.now = parseVariables(this.port.variables())
        // Another prompt instead of an answer: the shell was leaving a line when the key came.
        if (command?.phase === 'asked' && this.port.takeBack()) this.askAgain()
        else this.settle()
        return null
      case 'more':
        this.more = this.at === 'prompt'
        return null
      case 'taken': {
        if (command?.phase !== 'asked') return null
        clearTimeout(this.limit)
        this.hasTaken = true
        if (command.stopping && this.mode !== 'run') {
          command.phase = 'ended'
          return this.record(command, at, { phase: 'end', exitCode: null })
        }
        command.phase = 'taken'
        this.startedAt = Date.now()
        const keys = keysOnceTaken(this.mode!, command.text)
        if (keys) this.port.keys(keys)
        return this.record(command, at, { phase: 'taken' })
      }
      case 'pre-exec':
        this.at = 'running'
        this.typed = this.more = false
        if (command?.phase !== 'taken') return null
        command.phase = 'running'
        this.startedAt = Date.now()
        return this.record(command, at, { phase: 'start' })
      case 'post-exec': {
        this.at = 'drawing'
        this.typed = this.more = false
        const variables = parseVariables(this.port.variables())
        if (variables.size > 0) this.now = variables
        clearTimeout(this.again)
        // Without a start, the shell did not understand the line: what it said of it is its output.
        if (command?.phase !== 'taken' && command?.phase !== 'running') return null
        command.phase = 'ended'
        command.exitCode = event.exitCode ?? null
        return this.record(command, at, { phase: 'end', exitCode: command.exitCode })
      }
      default:
        return null
    }
  }

  /**
   * The terminal has written something. On Windows its console clears the screen and says its title before the
   * shell has begun, and a shell that begins on a busy computer may be silent for long after that.
   */
  output(text: string): void {
    this.settle()
    if (this.first) return
    if (!this.spoke) ({ is: this.spoke, rest: this.unread } = legible(this.unread + text))
    if (!this.spoke || this.command?.phase !== 'waiting') return
    clearTimeout(this.noMarks)
    this.noMarks = this.after(NO_MARKS_MS, () => this.giveUp())
  }

  /** Somebody writes in the terminal. What it answers on its own is nobody's. */
  input(keys: string): void {
    if (isTerminalReply(keys)) return
    this.kept = true
    if (this.at !== 'running') this.typed = true
  }

  /** Ctrl-C; asked again for the same command, by force. False when that command is not in it any more. */
  stop(id: string): boolean {
    const command = this.command
    if (command?.id !== id || command.phase === 'ended') return false
    if (command.phase === 'waiting' || (command.phase === 'asked' && this.port.takeBack())) {
      command.phase = 'ended'
      clearTimeout(this.limit)
      this.port.tell(this.record(command, this.port.written(), { phase: 'end', exitCode: null }))
    } else if (command.stopping) this.port.force()
    else {
      command.stopping = true
      this.interrupt(command.phase !== 'running' || Date.now() - this.startedAt < HEARD_MS ? HEARD_MS : null)
    }
    return true
  }

  /** Where its commands left it and with what variables, for the shell that takes over from it in `place`. */
  left(place: string): { folder: string; variables: Array<[string, string | null]> } {
    const since = this.first ? changedVariables(this.first, this.now) : []
    const same = place === this.origin.place
    return { folder: (same && this.now.get('PWD')) || place, variables: carriedVariables(this.origin.given, since, same ? null : this.origin.place) }
  }

  /** It has never given a mark: nothing says when its commands begin or end. */
  get unmarked(): boolean { return this.first === null }

  /** Another one like it would take none either: it gives no marks, or it has never taken one and nobody was writing in it. */
  get hopeless(): boolean { return this.unmarked || (this.deaf && !this.hasTaken && !this.kept) }

  /** The shell has ended. */
  close(exitCode: number | null): void {
    for (const timer of [this.quiet, this.limit, this.noMarks, this.again]) clearTimeout(timer)
    this.deaf = true
    if (this.command && this.command.phase !== 'ended') Object.assign(this.command, { phase: 'ended', exitCode })
  }

  private wait(ms: number): void {
    this.command!.phase = 'waiting'
    this.within(ms, () => this.giveUp())
    this.settle()
  }

  /** Asks the shell to take the command once its prompt is drawn: a key pressed before would be lost. */
  private settle(): void {
    if (this.command?.phase !== 'waiting' || this.at !== 'prompt') return
    clearTimeout(this.quiet)
    this.quiet = this.after(Math.min(QUIET_MS, Math.max(0, this.promptAt + DRAWN_MS - Date.now())), () => this.ask())
  }

  private ask(): void {
    const command = this.command
    if (command?.phase !== 'waiting' || this.at !== 'prompt') return
    if (this.mode === null) return this.giveUp()
    if (this.more || (this.typed && this.mode !== 'run')) return this.leaveLine()
    command.phase = 'asked'
    this.port.leave(command.text)
    this.port.keys(TAKE_KEYS[this.origin.kind])
    this.within(ANSWER_MS, () => {
      // The shell that has it is only slow to say so. One that does not was busy with its line (a search).
      if (command.phase !== 'asked' || !this.port.takeBack()) return
      this.leaveLine()
      this.askAgain()
    })
  }

  /** Half a line that this shell cannot set aside, or that it wants more of, stays on the screen: a new prompt comes. */
  private leaveLine(): void {
    this.at = 'drawing'
    this.typed = false
    this.interrupt(NEW_PROMPT_MS)
  }

  private askAgain(): void {
    this.wait(START_MS)
    if (++this.command!.tries >= TRIES) this.giveUp()
  }

  /** Ctrl-C, and once more if neither an end nor a prompt has followed in `again`. */
  private interrupt(again: number | null): void {
    this.port.keys('\x03')
    if (again) this.again = this.after(again, () => this.port.keys('\x03'))
  }

  /** The shell does not have it, and never will: whoever is told may run it somewhere else. */
  private giveUp(): void {
    const command = this.command
    if (command?.phase !== 'waiting') return
    this.deaf = true
    command.phase = 'ended'
    this.port.tell(this.record(command, this.port.written(), { phase: 'unanswered' }))
  }

  private record(command: SharedCommand, at: number, said: Pick<CommandFrame, 'phase' | 'exitCode'>): CommandFrame {
    const frame: CommandFrame = { type: 'command', id: command.id, ...said }
    this.frames.push({ at, frame })
    if (this.frames.length > TOLD_MAX) this.frames.shift()
    return frame
  }

  private within(ms: number, otherwise: () => void): void {
    clearTimeout(this.limit)
    this.limit = this.after(ms, otherwise)
  }

  private after(ms: number, fn: () => void): NodeJS.Timeout {
    const timer = setTimeout(fn, ms)
    timer.unref?.()
    return timer
  }
}
