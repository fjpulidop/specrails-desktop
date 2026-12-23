/**
 * Two routes of the app's own API are the person's and never an agent's: `/api/token`, which gives the key to all the
 * others, and `/api/cloud`, with their account, their computers and the keys of their profiles. An agent has its own
 * tools, with what it may do. Pure.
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
/** Its code, when the command runs some that is written in the command line itself. */
export function inlineCode(command: SimpleCommand): string {
  return RUNS_CODE.test(headOf(command)) ? [...command.words.slice(1).map(word => word.text), ...command.input].join('\n') : ''
}

const mentions = (text: string, ports: readonly number[]): boolean => /SPECRAILS_\w*(?:PORT|URL)\b/.test(text) || ports.some(port => new RegExp(`(?<![\\d.])${port}(?!\\d)`).test(text))
const isPieced = (text: string): boolean => /[${}]/.test(text)
/** `host`, `port` and the path before a segment of an address, however much of it there is. */
const ADDRESS = /^(?:[a-z][a-z0-9+.-]*:\/\/|\/\/)?(\[[^\]]*\]|[^/:]*)(?::([^/]*))?(.*)$/i

/** `script`: the whole of what is run, to know what the pieces may be. */
function isPrivate(text: string, script: string, ports: readonly number[]): boolean {
  // One of the two by name, or whatever is put there from a list that has one of them.
  for (const { 0: segment, index } of text.matchAll(/\/(?:(?:token|cloud)(?![\w.-])|(?=[$[{]))/gi)) {
    const before = /[^\s"'`<>()|;,&=@]*$/.exec(text.slice(Math.max(0, index - 300), index))![0]
    const [, host = '', port, path = ''] = ADDRESS.exec(before) ?? []
    const underApi = /\/api$/i.test(joinPath('/', path))
    if (segment === '/' && !(underApi && /(?<![\w./$-])(?:token|cloud)(?![\w-])/.test(script))) continue
    if (port !== undefined && /^\d+$/.test(port)) { if (underApi && ports.includes(Number(port))) return true; continue }
    if (port === undefined && host && !isPieced(host)) continue
    if (mentions(script, ports) && (underApi || (!path && /\bapi\b/i.test(script)))) return true
  }
  return false
}

/** Whether something in a command line would ask the app for one of the two. */
export function asksPrivateApi(script: string, commands: readonly SimpleCommand[], ports: readonly number[]): boolean {
  const all = commands.some(command => command.viaXargs || RUNS_CODE.test(headOf(command)) || SENDS_INPUT.test(headOf(command)) || opensSocket(command))
  const asking = commands.filter(command => all || (headOf(command) && !TEXT_ONLY.has(headOf(command))))
  if (!asking.length) return false
  const texts = [...asking.flatMap(command => [...command.words, ...command.redirects].map(word => word.text)), ...asking.flatMap(command => command.input), ...commands.flatMap(command => command.assignments)]
  return texts.some(text => isPrivate(text, script, ports))
}

/** The same for a tool that takes an address: any of its values that is one, however deep. */
export function namesPrivateApi(input: unknown, ports: readonly number[], depth = 0): boolean {
  if (typeof input === 'string') return !/\s/.test(input) && isPrivate(input, input, ports)
  return depth < 4 && !!input && typeof input === 'object' && Object.values(input).some(value => namesPrivateApi(value, ports, depth + 1))
}
