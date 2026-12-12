/**
 * Busy-waiting in a foreground shell command: the agent's turn blocks while a
 * loop sleeps and polls (a server becoming ready, another process ending), and
 * it can do nothing else meanwhile. In an interactive session the same wait
 * runs as a background command whose completion notifies the agent.
 *
 * What counts (stack-neutral; no tool, engine or path is special):
 * - a `while`/`until` loop that sleeps, whatever the duration;
 * - any loop that sleeps and probes processes (`ps`, `pgrep`, `pidof`,
 *   `kill -0`, `jobs`, `lsof`, …);
 * - a `for` loop that sleeps 5 s or more per pass;
 * - outside loops: a sleep of 60 s or more, or a sleep of 5 s or more next to
 *   a process probe (one manual poll step).
 *
 * Not counted: short sleeps in a sequence (`sleep 1 && curl …`), bounded
 * retries (`for i in 1 2 3; do … && break; sleep 1; done`), loops without a
 * sleep (`while read -r line; do …; done`), any loop bounded by
 * `timeout ≤ 60s`, and heredoc bodies (data). Pure; never throws.
 */
import { readCommandWords, type CommandWords, type ShellWord } from './shell'

export type BusyWaitKind = 'loop' | 'process-poll' | 'long-sleep'

export interface BusyWait {
  kind: BusyWaitKind
}

/** A loop bounded by `timeout` at or under this many seconds is a bounded wait. */
export const BOUNDED_WAIT_SECONDS = 60
/** A `for` loop sleeping this long per pass is a poll, not a retry. */
export const FOR_LOOP_SLEEP_SECONDS = 5
/** A single foreground sleep this long is a wait, not a pause. */
export const LONG_SLEEP_SECONDS = 60

const PROCESS_PROBES = new Set(['ps', 'pgrep', 'pidof', 'jobs', 'lsof', 'pstree', 'tasklist', 'fuser'])
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish'])
const PREFIX_KEYWORDS = new Set(['do', 'then', 'else', 'elif', 'if', '{', '}', '!', 'time'])
const WRAPPERS = new Set(['sudo', 'doas', 'command', 'builtin', 'exec', 'nohup', 'nice', 'env', 'stdbuf', 'caffeinate'])
const MAX_DEPTH = 4

interface Frame { kind: 'while' | 'for'; sleeps: number[]; unknownSleep: boolean; polls: boolean; bounded: boolean }

interface Scan {
  frames: Frame[]
  /** Outside any loop: the longest sleep and whether a process was probed. */
  topSleep: number
  topPolls: boolean
  /** Seconds of the innermost enclosing `timeout`, or null. */
  bound: number | null
  found: BusyWait | null
}

/** Seconds of a duration word (`5`, `0.5`, `2m`, `1h`, `infinity`); null when unknowable. */
export function durationSeconds(word: ShellWord | undefined): number | null {
  if (!word || word.dynamic) return null
  if (word.text === 'infinity' || word.text === 'inf') return Number.POSITIVE_INFINITY
  const match = /^(\d+(?:\.\d+)?|\.\d+)([smhd]?)$/.exec(word.text)
  if (!match) return null
  const unit = { '': 1, s: 1, m: 60, h: 3600, d: 86_400 }[match[2] as '' | 's' | 'm' | 'h' | 'd']
  return Number(match[1]) * unit
}

/** Total seconds of `sleep a b …` (GNU sums its operands); null when any is unknowable. */
function sleepSeconds(operands: ShellWord[]): number | null {
  let total = 0
  for (const word of operands) {
    if (word.text.startsWith('-')) continue
    const seconds = durationSeconds(word)
    if (seconds === null) return null
    total += seconds
  }
  return total
}

function recordSleep(scan: Scan, seconds: number | null): void {
  for (const frame of scan.frames) {
    if (seconds === null) frame.unknownSleep = true
    else frame.sleeps.push(seconds)
  }
  if (scan.frames.length === 0 && seconds !== null) scan.topSleep = Math.max(scan.topSleep, seconds)
}

function recordProbe(scan: Scan): void {
  for (const frame of scan.frames) frame.polls = true
  scan.topPolls = true
}

function closeFrame(scan: Scan): void {
  const frame = scan.frames.pop()
  if (!frame || scan.found || frame.bounded) return
  const slept = frame.sleeps.length > 0 || frame.unknownSleep
  if (!slept) return
  if (frame.polls) scan.found = { kind: 'process-poll' }
  else if (frame.kind === 'while') scan.found = { kind: 'loop' }
  else if (frame.sleeps.some((seconds) => seconds >= FOR_LOOP_SLEEP_SECONDS)) scan.found = { kind: 'loop' }
}

function isBounded(scan: Scan): boolean {
  return scan.bound !== null && scan.bound <= BOUNDED_WAIT_SECONDS
}

/** Strip assignments and transparent wrappers; a `timeout` bound is returned. */
function unwrap(words: ShellWord[]): { words: ShellWord[]; timeout: number | null } {
  let rest = words
  let timeout: number | null = null
  for (let guard = 0; guard < 16 && rest.length > 0; guard++) {
    const head = rest[0]!.text.split('/').pop() ?? ''
    if (/^[A-Za-z_][A-Za-z0-9_]*=/.test(rest[0]!.text)) { rest = rest.slice(1); continue }
    if (head === 'timeout') {
      let j = 1
      while (j < rest.length && rest[j]!.text.startsWith('-')) {
        // `-s SIG` / `-k DURATION` take a value.
        if (['-s', '-k', '--signal', '--kill-after'].includes(rest[j]!.text)) j++
        j++
      }
      const seconds = durationSeconds(rest[j])
      timeout = seconds === null ? timeout : Math.min(timeout ?? seconds, seconds)
      rest = rest.slice(j + 1)
      continue
    }
    if (WRAPPERS.has(head)) {
      let j = 1
      while (j < rest.length && (rest[j]!.text.startsWith('-') || (head === 'env' && /^[A-Za-z_][A-Za-z0-9_]*=/.test(rest[j]!.text)))) j++
      rest = rest.slice(j)
      continue
    }
    break
  }
  return { words: rest, timeout }
}

function scanCommand(command: CommandWords, scan: Scan, home: string, depth: number): void {
  let words = command.words
  // Keywords that open, continue or close a compound command.
  for (let guard = 0; guard < 16 && words.length > 0; guard++) {
    const head = words[0]!.text
    if (PREFIX_KEYWORDS.has(head)) { words = words.slice(1); continue }
    if (head === 'done') { closeFrame(scan); words = words.slice(1); continue }
    if (head === 'while' || head === 'until') {
      scan.frames.push({ kind: 'while', sleeps: [], unknownSleep: false, polls: false, bounded: isBounded(scan) })
      words = words.slice(1)
      continue
    }
    if (head === 'for' || head === 'select') {
      scan.frames.push({ kind: 'for', sleeps: [], unknownSleep: false, polls: false, bounded: isBounded(scan) })
      words = []
      break
    }
    break
  }
  // `$(…)` and backticks run as part of this command (a loop condition included).
  for (const inner of command.inner) scanScript(inner, scan, home, depth + 1)
  if (words.length === 0 || scan.found) return
  const { words: rest, timeout } = unwrap(words)
  const head = rest[0]?.text.split('/').pop() ?? ''
  if (head === 'sleep') recordSleep(scan, sleepSeconds(rest.slice(1)))
  else if (PROCESS_PROBES.has(head) || ((head === 'kill' || head === 'pkill') && rest.some((word) => word.text === '-0'))) recordProbe(scan)
  else if (SHELLS.has(head) || head === 'eval') {
    let inner: string | undefined
    if (head === 'eval') inner = rest.slice(1).map((word) => word.text).join(' ')
    else {
      const flag = rest.findIndex((word, index) => index > 0 && /^-[a-zA-Z]*c[a-zA-Z]*$/.test(word.text))
      inner = flag === -1 ? undefined : rest[flag + 1]?.text
    }
    if (!inner) return
    const previous = scan.bound
    if (timeout !== null) scan.bound = Math.min(previous ?? timeout, timeout)
    scanScript(inner, scan, home, depth + 1)
    scan.bound = previous
  }
}

function scanScript(script: string, scan: Scan, home: string, depth: number): void {
  if (depth > MAX_DEPTH || scan.found) return
  const open = scan.frames.length
  for (const command of readCommandWords(script, home)) {
    scanCommand(command, scan, home, depth)
    if (scan.found) return
  }
  // A loop left open by this script (truncated text) still counts.
  while (scan.frames.length > open && !scan.found) closeFrame(scan)
}

/** The busy wait in a foreground command line, or null. */
export function findBusyWait(script: string, home: string): BusyWait | null {
  const scan: Scan = { frames: [], topSleep: 0, topPolls: false, bound: null, found: null }
  try {
    scanScript(script, scan, home, 0)
  } catch {
    return null
  }
  if (scan.found) return scan.found
  if (scan.topSleep >= LONG_SLEEP_SECONDS) return { kind: 'long-sleep' }
  if (scan.topPolls && scan.topSleep >= FOR_LOOP_SLEEP_SECONDS) return { kind: 'process-poll' }
  return null
}
