/**
 * The terminals of the demo. Each one is there, with the prompt of its project, and takes what is
 * typed; no command runs in a page, and that is what it answers.
 */
import type { Route } from './demo-server'
import { nothingRuns } from './not-in-the-demo'
import { projectWorld } from './project-world'
import { DemoRefusal } from './refusal'

interface Terminal { id: string; projectId: string; name: string; shell: string; cwd: string; cols: number; rows: number; createdAt: number }
/** What a terminal sends to its screen: bytes to draw, or that its command ended. */
interface Screen { write(bytes: Uint8Array): void; ended(code: number): void }

const LIMIT = 10
let terminals: Terminal[] = []
/** The ones opened for one command: they end with it. */
const commands = new Set<string>()
let count = 0

const encode = (text: string): Uint8Array => new TextEncoder().encode(text)
const prompt = ({ cwd }: Terminal): string => `\x1b[36m${cwd.split('/').pop()}\x1b[0m % `
const find = (id: string): Terminal => terminals.find(item => item.id === id) ?? (() => { throw new DemoRefusal('terminal_not_found', 'Terminal not found', 404) })()

export const terminalWorld = {
  reset(): void { terminals = []; commands.clear(); count = 0 },
  /** A screen joins its terminal: what it types comes in by `type`. */
  attach(id: string, screen: Screen): { type(text: string): void } {
    const terminal = terminals.find(item => item.id === id)
    if (!terminal) return { type: () => undefined }
    const say = (text: string): void => screen.write(encode(text))
    if (commands.has(id)) { say(`${nothingRuns()}\r\n`); screen.ended(1); return { type: () => undefined } }
    let line = ''
    say(prompt(terminal))
    const press = (key: string): void => {
      if (key === '\r' || key === '\n') {
        const command = line.trim()
        line = ''
        say(command === 'clear' ? '\x1b[2J\x1b[H' : `\r\n${command ? `${nothingRuns()}\r\n` : ''}`)
        say(prompt(terminal))
      } else if (key === '\x03') { line = ''; say(`^C\r\n${prompt(terminal)}`) } else if (key === '\x7f') {
        if (line) { line = [...line].slice(0, -1).join(''); say('\b \b') }
      } else if (key >= ' ') { line += key; say(key) }
    }
    // The arrows and the other keys that arrive as a sequence have nothing to move here.
    return { type(text) { if (!text.startsWith('\x1b')) for (const key of text) press(key) } }
  },
}

const project = '/api/projects/([^/]+)'
export const terminalRoutes: Route[] = [
  ['GET', `${project}/terminals`, ([id]) => ({ sessions: terminals.filter(item => item.projectId === id), limit: LIMIT })],
  ['POST', `${project}/terminals`, ([id], body) => {
    if (terminals.filter(item => item.projectId === id).length >= LIMIT) throw new DemoRefusal('terminal_limit_exceeded', 'terminal_limit_exceeded')
    const session: Terminal = {
      id: `demo-terminal-${++count}`, projectId: id!, name: typeof body.name === 'string' && body.name ? body.name : `zsh ${count}`, shell: '/bin/zsh',
      cwd: projectWorld.repositories(id!).repositories[0]!.path, cols: Number(body.cols) || 80, rows: Number(body.rows) || 24, createdAt: Date.now(),
    }
    terminals = [...terminals, session]
    if (typeof body.run === 'string') commands.add(session.id)
    return { session }
  }],
  ['PATCH', `${project}/terminals/([^/]+)`, ([, id], body) => {
    const session = { ...find(id!), ...(typeof body.name === 'string' && body.name.trim() ? { name: body.name.trim() } : {}) }
    terminals = terminals.map(item => item.id === id ? session : item)
    return { session }
  }],
  ['DELETE', `${project}/terminals/([^/]+)`, ([, id]) => { find(id!); terminals = terminals.filter(item => item.id !== id); return { ok: true } }],
]
