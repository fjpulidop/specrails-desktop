import type { IBuffer, IDisposable, IMarker, Terminal } from '@xterm/xterm'

/** One command line whose output is read as plain text. */
export interface TerminalRun {
  command: string
  onOutput: (text: string) => void
  /**
   * `exitCode` is null when nobody can tell (it was stopped before it began, its terminal was closed); `gone` is its
   * terminal, when that has ended with it. Return true if it is on screen: it gets the usual "process exited".
   */
  onEnd: (exitCode: number | null, gone: string | null) => boolean
  /** The terminal it was given to takes no commands: it has not run, and never will there. */
  onUnanswered?: () => void
}

/** What the server tells of a command, between the bytes of the output it belongs between. */
export type CommandPhase = 'taken' | 'start' | 'end' | 'unanswered'

/** The rows of a terminal as plain text: escape codes resolved and soft-wrapped rows joined back. */
function rowsText(buffer: IBuffer, from: number): string {
  let text = ''
  for (let i = from; i < buffer.length; i++) {
    const line = buffer.getLine(i)
    if (!line) continue
    text += (i > from && !line.isWrapped ? '\n' : '') + line.translateToString(true)
  }
  return text.replace(/\n+$/, '')
}

/** Reads what one command writes in a terminal, be it only for that command or shared with others. */
export class FollowedRun {
  /** Its terminal, once it is known. */
  sessionId: string | null = null
  ended = false
  private term: Terminal | null = null
  /** The row before its first one, which it may erase; without it, all that the terminal has is of this command. */
  private before: IMarker | undefined
  private listening: IDisposable[] = []

  constructor(private readonly run: TerminalRun) {}

  /** The whole terminal is for it. */
  follow(term: Terminal): void {
    this.term = term
    this.quiet()
    this.listening = [
      term.onWriteParsed(() => this.run.onOutput(this.text())),
      // It clears the screen: what it writes from there on begins at the top.
      term.parser.registerCsiHandler({ final: 'J' }, ([what]) => { if (what !== 3) this.cleared(term, what === 0); return false }),
      term.parser.registerEscHandler({ final: 'c' }, () => { this.from(undefined); return false }),
    ]
  }

  /** Called when all that was written before has been read. */
  told(term: Terminal, phase: CommandPhase, exitCode: number | null): void {
    if (this.ended) return
    if (phase === 'end') this.end(exitCode, false)
    else if (phase === 'unanswered') {
      this.close()
      this.run.onUnanswered?.()
    } else if (phase === 'taken') {
      // If it never starts, what comes after the command itself is what the shell says of it.
      this.term = term
      this.from(term.registerMarker(0))
    } else {
      this.from(term.registerMarker(-1))
      this.follow(term)
    }
  }

  /** True if its terminal is on screen. */
  end(exitCode: number | null, gone: boolean): boolean {
    if (this.ended) return false
    // A shell fills the last row up before its prompt.
    if (this.term) this.run.onOutput(this.text().trimEnd())
    this.close()
    return this.run.onEnd(exitCode, gone ? this.sessionId : null)
  }

  private close(): void {
    this.ended = true
    this.quiet()
    this.from(undefined)
    this.term = null
  }

  private quiet(): void {
    for (const it of this.listening) it.dispose()
    this.listening = []
  }

  private from(row: IMarker | undefined): void {
    this.before?.dispose()
    this.before = row
  }

  private cleared(term: Terminal, onlyBelow: boolean): void {
    const { type, baseY, cursorX, cursorY } = term.buffer.active
    if (type === 'alternate' || (onlyBelow && (cursorX > 0 || cursorY > 0))) return
    this.from(baseY > 0 ? term.registerMarker(-cursorY - 1) : undefined)
  }

  private text(): string {
    const { active, normal } = this.term!.buffer
    // A pager, an editor: what it draws is what there is to see.
    if (active.type === 'alternate') return rowsText(active, 0)
    // The terminal keeps so many rows: once that one is forgotten, all the others are of this command.
    let row = this.before && !this.before.isDisposed ? this.before.line + 1 : 0
    while (row > 0 && normal.getLine(row)?.isWrapped) row++
    return rowsText(normal, row)
  }
}

/** Calls `fn` once the terminal has read all that it has been given so far. */
export function whenRead(term: Terminal, fn: () => void): void {
  try { term.write('', fn) } catch { fn() }
}
