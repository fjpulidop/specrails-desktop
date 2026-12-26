/**
 * Streaming OSC sequence parser for shell-integration marks.
 *
 * Recognises:
 *   ESC ] 133 ; A             ST   → prompt-start
 *   ESC ] 133 ; B             ST   → prompt-end (input start)
 *   ESC ] 133 ; C             ST   → pre-exec
 *   ESC ] 133 ; D [; <code>]  ST   → post-exec (with optional exit code)
 *   ESC ] 133 ; P ; k=s       ST   → more (a secondary prompt: the shell wants more of the line)
 *   ESC ] 133 ; T             ST   → taken (ours: the shell has a command of the app in its line)
 *   (A, C, D, P and T may be signed: `; sr=<the shell's own mark>`, and A tells how it takes a command: `; take=…`)
 *   ESC ] 1337 ; CurrentDir=… ST   → cwd
 *   ESC ] 1337 ; File=…       ST   → (observed but produces no mark; left for image addon)
 *
 * Where ESC = 0x1B, ST = either BEL (0x07) or ESC \ (0x1B 0x5C).
 *
 * Invariants:
 *   - The byte stream is never modified. The parser is observe-only.
 *   - Malformed or truncated sequences are tolerated; parser state is bounded.
 *   - Sequence body length is capped (8 KB) to bound memory under adversarial input.
 */

type OscMarkKind = 'prompt-start' | 'prompt-end' | 'pre-exec' | 'post-exec' | 'cwd' | 'more' | 'taken'

export interface OscMarkEvent {
  kind: OscMarkKind
  /** Raw payload after the leading code (e.g. for D;7 the payload is "7"; for CurrentDir=/x, the payload is "/x") */
  payload?: string
  exitCode?: number
  /** The signature of the shell that wrote it (see `ShellIntegrationSpawn.mark`). */
  signed?: string
  take?: string
  /** Where it ends in the chunk that completed it. */
  end: number
}

const ESC = 0x1b
const BEL = 0x07
const BACKSLASH = 0x5c

const MAX_BODY_BYTES = 8 * 1024

type State = 'normal' | 'esc' | 'osc-body' | 'st-pending'

export class OscParser {
  private state: State = 'normal'
  private body: number[] = []

  reset(): void {
    this.state = 'normal'
    this.body = []
  }

  feed(chunk: Uint8Array | Buffer): OscMarkEvent[] {
    const out: OscMarkEvent[] = []
    for (let i = 0; i < chunk.length; i++) {
      const b = chunk[i]
      switch (this.state) {
        case 'normal':
          if (b === ESC) this.state = 'esc'
          break
        case 'esc':
          if (b === 0x5d /* ']' */) {
            this.state = 'osc-body'
            this.body = []
          } else {
            this.state = 'normal'
          }
          break
        case 'osc-body':
          if (b === BEL) {
            this.flush(out, i + 1)
            this.state = 'normal'
          } else if (b === ESC) {
            this.state = 'st-pending'
          } else {
            if (this.body.length < MAX_BODY_BYTES) {
              this.body.push(b)
            } else {
              // Body too large — discard sequence and reset.
              this.body = []
              this.state = 'normal'
            }
          }
          break
        case 'st-pending':
          if (b === BACKSLASH) {
            this.flush(out, i + 1)
            this.state = 'normal'
          } else if (b === ESC) {
            // Two ESCs in a row inside an OSC body — restart from this ESC.
            this.body = []
            this.state = 'esc'
          } else {
            // Not a real ST. Append the previous ESC and this byte to the body.
            if (this.body.length + 2 <= MAX_BODY_BYTES) {
              this.body.push(ESC)
              this.body.push(b)
              this.state = 'osc-body'
            } else {
              this.body = []
              this.state = 'normal'
            }
          }
          break
      }
    }
    return out
  }

  private flush(out: OscMarkEvent[], end: number): void {
    const ev = parseOscBody(this.body)
    if (ev) out.push({ ...ev, end })
    this.body = []
  }
}

function bytesToString(bytes: number[]): string {
  // Fast ASCII path; OSC payloads are ASCII or UTF-8. Use TextDecoder for safety.
  return new TextDecoder('utf-8', { fatal: false }).decode(Uint8Array.from(bytes))
}

type OscMark = Omit<OscMarkEvent, 'end'>

function parseOscBody(bytes: number[]): OscMark | null {
  if (bytes.length === 0) return null
  // Find the first ';' separator. The code prefix before ';' tells us 133 vs 1337.
  const semicolon = bytes.indexOf(0x3b /* ';' */)
  if (semicolon === -1) return null
  const codeStr = bytesToString(bytes.slice(0, semicolon))
  const rest = bytesToString(bytes.slice(semicolon + 1))
  if (codeStr === '133') return parse133(rest)
  if (codeStr === '1337') return parse1337(rest)
  return null
}

/** The `name=value` fields a mark may carry after its letter. */
function extras(rest: string): Pick<OscMark, 'signed' | 'take'> {
  const out: Pick<OscMark, 'signed' | 'take'> = {}
  for (const field of rest.split(';').slice(1)) {
    if (field.startsWith('sr=') && field.length > 3) out.signed = field.slice(3)
    else if (field.startsWith('take=')) out.take = field.slice(5)
  }
  return out
}

function parse133(rest: string): OscMark | null {
  if (rest.length === 0) return null
  const subcode = rest[0]
  switch (subcode) {
    case 'A': return { kind: 'prompt-start', ...extras(rest) }
    case 'B': return { kind: 'prompt-end' }
    case 'C': return { kind: 'pre-exec', ...extras(rest) }
    case 'P': return rest.split(';').includes('k=s') ? { kind: 'more', ...extras(rest) } : null
    case 'T': return { kind: 'taken', ...extras(rest) }
    case 'D': {
      const tail = rest.slice(1) // "" or ";<code>" or ";<code>;..."
      if (tail.length === 0) return { kind: 'post-exec' }
      if (tail[0] !== ';') return null
      const codeStr = tail.slice(1).split(';')[0]
      if (codeStr.length === 0) return { kind: 'post-exec', ...extras(rest) }
      const n = Number(codeStr)
      if (!Number.isFinite(n) || !Number.isInteger(n)) return { kind: 'post-exec', ...extras(rest) }
      return { kind: 'post-exec', exitCode: n, ...extras(rest) }
    }
    default: return null
  }
}

function parse1337(rest: string): OscMark | null {
  // Only CurrentDir=… surfaces a mark; File=… is left for the image addon.
  const eq = rest.indexOf('=')
  if (eq === -1) return null
  const key = rest.slice(0, eq)
  const value = rest.slice(eq + 1)
  if (key === 'CurrentDir') return { kind: 'cwd', payload: value }
  return null
}
