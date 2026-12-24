/**
 * Three routes of the app's own API are the person's and never an agent's: `/api/token`, which gives the key to all the
 * others, `/api/cloud`, with their account, their computers and the keys of their profiles, and `/api/mobile`, which lets
 * phones in. An agent has its own tools, with what it may do. Pure.
 *
 * A project may well have routes with those names, so what counts is the port: only those of the app. An address that is
 * put together from pieces (a variable, a `port:` in some code) has none to read; then it is one of the app's when the
 * command mentions its port at all.
 */
import { joinPath, type SimpleCommand } from './shell'

/** They show, search or keep text: nobody goes to an address among their words. */
const TEXT_ONLY = new Set(['echo', 'printf', 'cat', 'tee', 'head', 'tail', 'less', 'more', 'wc', 'sort', 'grep', 'egrep', 'fgrep', 'rg', 'ag', 'sed', 'jq', 'diff', 'git', 'gh', 'ls', 'find', 'test', '['])
const RUNS_CODE = /^(?:(?:ba|z|da|k|fi)?sh|node|deno|bun|tsx|python[\d.]*|ruby|perl|php|osascript)$/
/** They do what they read, or send it: then the words of the ones before them count too. */
const SENDS_INPUT = /^(?:nc|ncat|netcat|telnet|socat|openssl)$/
const opensSocket = (command: SimpleCommand): boolean => command.redirects.some(({ text }) => text.startsWith('/dev/tcp/'))

const headOf = (command: SimpleCommand): string => command.words[0]?.text ?? ''
/** `python3 -`, `sh`: with no script and no code of its own, what it reads is the code. For the others it is data. */
const runsWhatItReads = (command: SimpleCommand): boolean => command.words.slice(1).every(({ text }) => text.startsWith('-') && !/^-[a-z]*[cepm]$|^--(?:eval|print)\b/i.test(text))
const SCRIPT_FILE = /\.(?:[cm]?[jt]sx?|py|rb|pl|php|(?:ba|z)?sh)$/i
/** Its code, when the command runs some that is written in the command line itself. */
export function inlineCode(command: SimpleCommand): string {
  if (!RUNS_CODE.test(headOf(command))) return ''
  // `node hook.js <<E`: what it is given to read is for that file, which may be anything.
  const file = SCRIPT_FILE.test(command.words.slice(1).find(({ text }) => !text.startsWith('-') || text === '-')?.text ?? '')
  return [...command.words.slice(1).map(word => word.text).filter(text => !command.opened.includes(text)), ...(file ? [] : command.input), ...(runsWhatItReads(command) ? command.piped : [])].join('\n')
}

const consumes = (command: SimpleCommand): boolean => RUNS_CODE.test(headOf(command)) || SENDS_INPUT.test(headOf(command)) || opensSocket(command) || (command.viaXargs && !TEXT_ONLY.has(headOf(command)))
const isAsking = (command: SimpleCommand): boolean => consumes(command) || (headOf(command) !== '' && !TEXT_ONLY.has(headOf(command)))
/** Whether what a command writes gets to one that `reads` it from its pipe, or that `takes` it among its words (`$(…)`). */
export function isHandedOn(command: SimpleCommand, reads: (next: SimpleCommand) => boolean = consumes, takes: (into: SimpleCommand) => boolean = isAsking): boolean {
  for (let next = command.pipedTo, last = command; ; last = next, next = next.pipedTo) {
    if (!next) return !!last.into && (takes(last.into) || isHandedOn(last.into, reads, takes))
    if (reads(next)) return true
  }
}

/** A port of the app in the text, or one of its own variables, unless the text itself gives it another value. A run's port is never the app's. */
function mentions(text: string, ports: readonly number[]): boolean {
  if (ports.some(port => new RegExp(`(?<![\\d.])${port}(?!\\d)`).test(text))) return true
  return [...text.matchAll(/SPECRAILS_(?!RUN_PORT)\w*(?:PORT|URL)\b/g)].some(([name]) => !new RegExp(`\\b${name}=["']?(?:\\w+://[^\\s:/]+:)?\\d+`).test(text))
}
const isPieced = (text: string): boolean => /[${}]/.test(text)
/** `host`, `port` and the path before a segment of an address, however much of it there is. */
const ADDRESS = /^(?:[a-z][a-z0-9+.-]*:\/\/|\/\/)?(\[[^\]]*\]|[^/:]*)(?::([^/]*))?(.*)$/i

/** `script`: the whole of what is run, to know what the pieces may be. */
function isPrivate(text: string, script: string, ports: readonly number[]): boolean {
  // One of the three by name, or whatever is put there from a list that has one of them.
  for (const { 0: segment, index } of text.matchAll(/\/(?:(?:token|cloud|mobile)(?![\w.-])|(?=[$[{]))/gi)) {
    const before = /[^\s"'`<>()|;,&=@]*$/.exec(text.slice(Math.max(0, index - 300), index))![0]
    const [, host = '', port, path = ''] = ADDRESS.exec(before) ?? []
    // The app has them at the root; `/w/src/api` is a folder of some project.
    const at = joinPath('/', path), underApi = (isPieced(at) ? /\/api$/i : /^\/api$/i).test(at)
    if (segment === '/' && !(underApi && /(?<![\w./$-])(?:token|cloud|mobile)(?![\w-])/.test(script))) continue
    if (port !== undefined && /^\d+$/.test(port)) { if (underApi && ports.includes(Number(port))) return true; continue }
    if (port === undefined && host && !isPieced(host)) continue
    // The app answers without a certificate.
    if (port === undefined && /^(?:https|wss):/i.test(before)) continue
    if (mentions(script, ports) && (underApi || (!path && /\bapi\b/i.test(script)))) return true
  }
  return false
}

const SOCKETS = /^(?:nc|ncat|netcat|telnet|socat)$/
const asFile = (text: string, cwd: string | null): string => text.startsWith('/') || cwd === null ? text.replace(/^(?:\.\/)+/, '') : joinPath(cwd, text)
/** Whether a file that it writes is run after it, or gives the operands of another: `cat > x.sh <<E`, then `sh x.sh`. */
function writesWhatRuns(command: SimpleCommand, after: () => readonly SimpleCommand[]): boolean {
  const operands = Math.max(0, command.words.length - 1)
  const written = new Set(command.resolved.slice(headOf(command) === 'tee' ? 0 : operands).map(word => asFile(word.text, command.cwd)))
  if (!written.size) return false
  return after().some(next => {
    const head = headOf(next)
    if (next.viaXargs || head === 'source' || head === '.' || (RUNS_CODE.test(head) && !next.words.some(word => word.text === '--check'))) return next.resolved.some(word => written.has(asFile(word.text, next.cwd)))
    // `./x.sh`: of the one that is run, only its name is kept.
    return !!head && [...written].some(file => file.split('/').pop() === head)
  })
}

/** Whether something in a command line would ask the app for one of them. */
export function asksPrivateApi(script: string, commands: readonly SimpleCommand[], ports: readonly number[]): boolean {
  // What is sent through a socket may come from any of them.
  const all = commands.some(command => opensSocket(command) || SOCKETS.test(headOf(command)))
  const runsLater = (command: SimpleCommand): boolean => writesWhatRuns(command, () => commands.slice(commands.indexOf(command) + 1))
  const asking = commands.filter(command => all || isAsking(command) || runsLater(command) || isHandedOn(command, next => consumes(next) || runsLater(next)))
  if (!asking.length) return false
  // What was read as commands of its own is judged by them.
  const texts = [...asking.flatMap(command => [...command.words, ...command.redirects].map(word => word.text).filter(text => !command.opened.includes(text))), ...asking.flatMap(command => command.input), ...commands.flatMap(command => command.assignments)]
  return texts.some(text => isPrivate(text, script, ports))
}

/** The same for a tool that takes an address: any of its values that is one, however deep. */
export function namesPrivateApi(input: unknown, ports: readonly number[], depth = 0): boolean {
  if (typeof input === 'string') return !/\s/.test(input) && isPrivate(input, input, ports)
  return depth < 4 && !!input && typeof input === 'object' && Object.values(input).some(value => namesPrivateApi(value, ports, depth + 1))
}
