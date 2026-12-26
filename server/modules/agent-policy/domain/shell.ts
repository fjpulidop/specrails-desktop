/**
 * A small, conservative POSIX-shell reader for the agent policy hook.
 *
 * It is NOT a shell: it splits a command line into simple commands, removes
 * quotes, expands only `~` / `$HOME` (everything else that would expand is
 * marked `dynamic`), records redirect targets, follows `cd` for the following
 * commands, and surfaces nested scripts (`$(…)`, backticks, `bash -c '…'`, `cmd /c "…"`,
 * `eval …`) so the rules can read them too. Heredoc bodies are data: they are
 * kept apart, with the command that reads them. Pure; never throws for any input (unbalanced quotes simply end the
 * word at the end of the text).
 */

export interface ShellWord {
  /** Text after quote removal and `~`/`$HOME` expansion. */
  text: string
  /** Contains an expansion this reader does not resolve (`$X`, `$(…)`, backticks, `~user`). */
  dynamic: boolean
  /** Index of the first UNQUOTED glob character (`*`, `?`, `[`), or -1. */
  globAt: number
}

export interface SimpleCommand {
  /** Words with leading assignments and transparent wrappers (`sudo`, `env`, `command`…) removed. */
  words: ShellWord[]
  /** Redirect targets (`> f`, `2>> f`, `< f`, `&> f`). */
  redirects: ShellWord[]
  /** The working directory this command runs in (after earlier `cd`s), or null when unknown. */
  cwd: string | null
  /** Reads its operands from stdin (`xargs`): targets are unknowable. */
  viaXargs: boolean
  /** The assignments before it, as `NAME=value`. */
  assignments: string[]
  /** The heredoc bodies and here-strings it reads. */
  input: string[]
  /** What `echo` or `printf` writes into the pipe it reads. */
  piped: string[]
  /** Its operands and redirect targets, with the variables that this script gave a plain value. */
  resolved: ShellWord[]
  /** Those of its words that were read as commands of their own (`sh -c …`). */
  opened: string[]
  /** Who reads what it writes: the next one of its pipeline, and the one that has it in a `$(…)`. */
  pipedTo: SimpleCommand | null
  into: SimpleCommand | null
}

interface ShellContext {
  cwd: string | null
  home: string
  /** The variables with a plain value where the script starts. */
  known?: ReadonlyMap<string, string>
}

const SEPARATORS = new Set([';', '&', '&&', '||', '|', '|&', '\n', '(', ')'])
const WRAPPERS = new Set(['sudo', 'doas', 'command', 'builtin', 'exec', 'nohup', 'time', 'nice', 'env', 'timeout', 'stdbuf', 'caffeinate'])
const SHELLS = new Set(['sh', 'bash', 'zsh', 'dash', 'ksh', 'fish'])
/** The shells of Windows: a script comes to them in one word, with an option before it or none. */
const WINDOWS_SHELL = /^(?:cmd|powershell|pwsh)(?:\.exe)?$/i
/** `$SPECRAILS_BROWSE`, by its variable or by its name. */
const BROWSE_TOOL = /^(?:\$\{?SPECRAILS_BROWSE\}?|specrails-browse(?:\.cmd)?)$/
const DECLARES = new Set(['export', 'local', 'declare', 'typeset', 'readonly'])
const MAX_NESTING = 4
const ASSIGNMENT = /^[A-Za-z_][A-Za-z0-9_]*=/

/** `inner`: the nested scripts (`$(…)`, backticks) this word contains, in order. */
interface Token { kind: 'word'; word: ShellWord; raw: string; inner: string[] }
interface OpToken { kind: 'op'; op: string }
interface RedirToken { kind: 'redir'; op: string }
interface HeredocToken { kind: 'heredoc'; body: string }
type AnyToken = Token | OpToken | RedirToken | HeredocToken

function isSpace(ch: string): boolean {
  return ch === ' ' || ch === '\t' || ch === '\r'
}

/** Read `$(...)` starting at index of `(` after `$`; returns [inner, endIndexExclusive]. */
function readParenGroup(text: string, open: number): [string, number] {
  let depth = 0
  let quote: string | null = null
  for (let i = open; i < text.length; i++) {
    const ch = text[i]!
    if (quote) {
      if (ch === '\\' && quote === '"') { i++; continue }
      if (ch === quote) quote = null
      continue
    }
    if (ch === "'" || ch === '"') { quote = ch; continue }
    if (ch === '\\') { i++; continue }
    if (ch === '(') depth++
    else if (ch === ')') {
      depth--
      if (depth === 0) return [text.slice(open + 1, i), i + 1]
    }
  }
  return [text.slice(open + 1), text.length]
}

function readBraceVar(text: string, open: number): [string, number] {
  const close = text.indexOf('}', open)
  return close === -1 ? [text.slice(open + 1), text.length] : [text.slice(open + 1, close), close + 1]
}

interface Lexed { tokens: AnyToken[]; nested: string[] }

function lex(text: string, home: string): Lexed {
  const tokens: AnyToken[] = []
  const nested: string[] = []
  let i = 0
  let pendingHeredocs: Array<{ delim: string; strip: boolean; token: HeredocToken }> = []

  const skipHeredocs = () => {
    // Called right after a newline: each pending heredoc body goes to the command that opened it.
    for (const doc of pendingHeredocs) {
      while (i < text.length) {
        const end = text.indexOf('\n', i)
        const line = text.slice(i, end === -1 ? text.length : end)
        i = end === -1 ? text.length : end + 1
        if ((doc.strip ? line.replace(/^\t+/, '') : line) === doc.delim) break
        doc.token.body += `${line}\n`
      }
    }
    pendingHeredocs = []
  }

  while (i < text.length) {
    const ch = text[i]!
    if (isSpace(ch)) { i++; continue }
    if (ch === '\\' && text[i + 1] === '\n') { i += 2; continue }
    if (ch === '#') {
      // Comment to end of line (only at a word start).
      while (i < text.length && text[i] !== '\n') i++
      continue
    }
    if (ch === '\n') {
      tokens.push({ kind: 'op', op: '\n' })
      i++
      if (pendingHeredocs.length) skipHeredocs()
      continue
    }
    // Operators.
    const two = text.slice(i, i + 2)
    const three = text.slice(i, i + 3)
    if (two === '&&' || two === '||' || two === '|&') { tokens.push({ kind: 'op', op: two }); i += 2; continue }
    if (ch === ';' || ch === '|' || ch === '(' || ch === ')') { tokens.push({ kind: 'op', op: ch }); i++; continue }
    // Redirections (optionally prefixed by a fd number, handled in word path below).
    if (three === '<<<') { tokens.push({ kind: 'redir', op: '<<<' }); i += 3; continue }
    if (two === '<<') {
      i += 2
      let strip = false
      if (text[i] === '-') { strip = true; i++ }
      while (i < text.length && isSpace(text[i]!)) i++
      // Delimiter word (quotes removed).
      let delim = ''
      while (i < text.length && !isSpace(text[i]!) && text[i] !== '\n' && text[i] !== ';' && text[i] !== '|' && text[i] !== '&') {
        const c = text[i]!
        if (c !== "'" && c !== '"' && c !== '\\') delim += c
        i++
      }
      if (delim) {
        const token: HeredocToken = { kind: 'heredoc', body: '' }
        tokens.push(token)
        pendingHeredocs.push({ delim, strip, token })
      }
      continue
    }
    if (two === '&>' || two === '>>' || two === '>|' || two === '>&' || two === '<&' || two === '<>') {
      tokens.push({ kind: 'redir', op: two }); i += 2
      if (text[i] === '>') i++ // &>>
      continue
    }
    if (ch === '>' || ch === '<') { tokens.push({ kind: 'redir', op: ch }); i++; continue }
    if (ch === '&') { tokens.push({ kind: 'op', op: '&' }); i++; continue }

    // A word.
    let out = ''
    let raw = ''
    let dynamic = false
    let globAt = -1
    let first = true
    const start = i
    const nestedBefore = nested.length
    while (i < text.length) {
      const c = text[i]!
      if (isSpace(c) || c === '\n' || c === ';' || c === '|' || c === '&' || c === '(' || c === ')' || c === '<' || c === '>') {
        // `2>` / `2>>`: a fd prefix belongs to the redirect, not a word.
        break
      }
      if (first && c === '~') {
        const rest = text.slice(i + 1)
        const m = /^[A-Za-z0-9_.-]*/.exec(rest)
        const user = m ? m[0] : ''
        if (user === '') { out += home; i++; first = false; continue }
        dynamic = true
      }
      first = false
      if (c === '\\') { out += text[i + 1] ?? ''; i += 2; continue }
      if (c === "'") {
        const close = text.indexOf("'", i + 1)
        out += close === -1 ? text.slice(i + 1) : text.slice(i + 1, close)
        i = close === -1 ? text.length : close + 1
        continue
      }
      if (c === '"') {
        i++
        while (i < text.length && text[i] !== '"') {
          const d = text[i]!
          if (d === '\\' && i + 1 < text.length && '"\\$`\n'.includes(text[i + 1]!)) { out += text[i + 1]; i += 2; continue }
          if (d === '$') {
            const r = readDollar(text, i, home, nested)
            out += r.text; dynamic = dynamic || r.dynamic; i = r.end; continue
          }
          if (d === '`') {
            const close = text.indexOf('`', i + 1)
            nested.push(close === -1 ? text.slice(i + 1) : text.slice(i + 1, close))
            dynamic = true
            out += '`'
            i = close === -1 ? text.length : close + 1
            continue
          }
          out += d; i++
        }
        i++ // closing quote
        continue
      }
      if (c === '$') {
        const r = readDollar(text, i, home, nested)
        out += r.text; dynamic = dynamic || r.dynamic; i = r.end; continue
      }
      if (c === '`') {
        const close = text.indexOf('`', i + 1)
        nested.push(close === -1 ? text.slice(i + 1) : text.slice(i + 1, close))
        dynamic = true
        out += '`'
        i = close === -1 ? text.length : close + 1
        continue
      }
      if ((c === '*' || c === '?' || c === '[') && globAt === -1) globAt = out.length
      out += c
      i++
    }
    raw = text.slice(start, i)
    // A bare fd number followed by a redirect (`2>`) is part of the redirect.
    if (/^\d+$/.test(raw) && (text[i] === '>' || text[i] === '<')) continue
    tokens.push({ kind: 'word', word: { text: out, dynamic, globAt }, raw, inner: nested.slice(nestedBefore) })
  }
  return { tokens, nested }
}

function readDollar(text: string, at: number, home: string, nested: string[]): { text: string; dynamic: boolean; end: number } {
  const next = text[at + 1]
  if (next === '(') {
    if (text[at + 2] === '(') {
      // Arithmetic $(( … )): a number, never a path we care about.
      const [, end] = readParenGroup(text, at + 1)
      return { text: '0', dynamic: true, end }
    }
    const [inner, end] = readParenGroup(text, at + 1)
    nested.push(inner)
    return { text: '$()', dynamic: true, end }
  }
  if (next === '{') {
    const [name, end] = readBraceVar(text, at + 1)
    if (name === 'HOME') return { text: home, dynamic: false, end }
    return { text: `\${${name}}`, dynamic: true, end }
  }
  const m = /^[A-Za-z_][A-Za-z0-9_]*|^[0-9@*#?$!-]/.exec(text.slice(at + 1))
  if (!m) return { text: '$', dynamic: false, end: at + 1 }
  if (m[0] === 'HOME') return { text: home, dynamic: false, end: at + 1 + m[0].length }
  return { text: `$${m[0]}`, dynamic: true, end: at + 1 + m[0].length }
}

export function joinPath(base: string, rel: string): string {
  const absolute = rel.startsWith('/')
  const parts = (absolute ? rel : `${base}/${rel}`).split('/')
  const out: string[] = []
  for (const part of parts) {
    if (part === '' || part === '.') continue
    if (part === '..') { out.pop(); continue }
    out.push(part)
  }
  return `/${out.join('/')}`
}

/** Strip assignments and transparent wrappers; detect xargs. The head word is reduced to its basename. */
export function normaliseCommandWords(words: ShellWord[]): { words: ShellWord[]; viaXargs: boolean } {
  return normalise(words)
}

function normalise(words: ShellWord[]): { words: ShellWord[]; viaXargs: boolean } {
  let rest = words
  let viaXargs = false
  for (let guard = 0; guard < 16 && rest.length > 0; guard++) {
    const head = rest[0]!.text
    if (ASSIGNMENT.test(head)) { rest = rest.slice(1); continue }
    const base = head.split('/').pop() ?? head
    if (base === 'xargs') {
      viaXargs = true
      let j = 1
      while (j < rest.length && rest[j]!.text.startsWith('-')) {
        // Options with a separate value.
        if (['-n', '-I', '-L', '-P', '-s', '-E', '-d', '-a'].includes(rest[j]!.text)) j++
        j++
      }
      rest = rest.slice(j)
      continue
    }
    if (WRAPPERS.has(base)) {
      let j = 1
      if (base === 'timeout') {
        while (j < rest.length && rest[j]!.text.startsWith('-')) j++
        j++ // duration
      } else {
        while (j < rest.length) {
          const t = rest[j]!.text
          if (base === 'env' && /^[A-Za-z_][A-Za-z0-9_]*=/.test(t)) { j++; continue }
          if (!t.startsWith('-')) break
          if ((base === 'sudo' || base === 'doas') && ['-u', '-g', '-C', '-D', '-h', '-p', '-U'].includes(t)) j++
          if (base === 'nice' && t === '-n') j++
          j++
        }
      }
      rest = rest.slice(j)
      continue
    }
    break
  }
  if (rest.length > 0) {
    const head = rest[0]!
    const base = head.text.split('/').pop() ?? head.text
    if (base !== head.text) rest = [{ ...head, text: base }, ...rest.slice(1)]
  }
  return { words: rest, viaXargs }
}

/** Longer than any path: it is not worth following, and one made of others could grow without end. */
const MAX_KNOWN = 1024
/** The word with what is known of its variables; it is as it was when something of it is not. */
function withKnown(word: ShellWord, known: ReadonlyMap<string, string>, cwd: string | null): ShellWord {
  if (!word.dynamic || word.text.length > MAX_KNOWN) return word
  const text = word.text.replace(/\$\{(\w+)\}|\$(\w+)/g, (whole, braced?: string, plain?: string) => {
    const name = braced ?? plain ?? ''
    return known.get(name) ?? (name === 'PWD' && cwd !== null ? cwd : whole)
  })
  return text === word.text || /[$`]/.test(text) ? word : { text, dynamic: false, globAt: text.search(/[*?[]/) }
}

/**
 * Read a script into simple commands, recursively including nested scripts.
 * `cd` (and `pushd`) with a resolvable target changes the cwd of the commands
 * that follow it; an unresolvable `cd` makes the cwd unknown (null).
 */
export function readScript(script: string, ctx: ShellContext, depth = 0): SimpleCommand[] {
  if (depth > MAX_NESTING) return []
  const { tokens, nested } = lex(script, ctx.home)
  const commands: SimpleCommand[] = []
  let cwd: string | null = ctx.cwd
  let words: ShellWord[] = []
  let redirects: ShellWord[] = []
  let input: string[] = []
  let pendingRedirect = false
  let hereString = false
  const known = new Map(ctx.known)
  // The one whose output goes into a pipe, until the one that reads it comes.
  let writer: SimpleCommand | null = null
  // Which of the nested scripts are in the words of this command, to tell them whose they are.
  let read = 0
  let own: number[] = []
  const owners = new Map<number, SimpleCommand>()

  const flush = (op?: string) => {
    if (words.length === 0 && redirects.length === 0 && input.length === 0) return
    const isFind = (w: ShellWord): boolean => /(?:^|\/)find$/.test(w.text)
    // `find … ! -name x`: that one is a word of its own, not what comes before a command.
    const norm = normalise(words.filter((w, at) => w.text !== '{' && w.text !== '}' && (w.text !== '!' || words.slice(0, at).some(isFind))))
    const first = words.findIndex((w) => !ASSIGNMENT.test(w.text))
    const given = words.slice(0, first === -1 ? words.length : first)
    const head = norm.words[0]?.text
    const said = writer && (writer.words[0]?.text === 'echo' || writer.words[0]?.text === 'printf') ? [writer.words.slice(1).map((w) => w.text).join(' ')] : []
    const command: SimpleCommand = {
      words: norm.words, redirects, cwd, viaXargs: norm.viaXargs, assignments: given.map((w) => withKnown(w, known, cwd).text), input, piped: said,
      resolved: [...norm.words.slice(1), ...redirects].map((w) => withKnown(w, known, cwd)), opened: [], pipedTo: null, into: null,
    }
    commands.push(command)
    if (writer) writer.pipedTo = command
    writer = op === '|' || op === '|&' ? command : null
    for (const index of own) owners.set(index, command)
    own = []
    // `F=…` alone, or exported, stays for the ones after it; so does not knowing it any more.
    for (const word of !head ? given : DECLARES.has(head) ? norm.words.slice(1).filter((w) => ASSIGNMENT.test(w.text)) : []) {
      const [name = ''] = word.text.split('=', 1), value = withKnown({ ...word, text: word.text.slice(name.length + 1) }, known, cwd)
      if (value.dynamic || value.text.length > MAX_KNOWN) known.delete(name)
      else known.set(name, value.text.replace(/^~(?=\/|$)/, ctx.home))
    }
    if (head === 'for' && norm.words[1]) known.delete(norm.words[1].text)
    if (head === 'cd' || head === 'pushd') {
      const found = norm.words.find((w, idx) => idx > 0 && !w.text.startsWith('-')), target = found && withKnown(found, known, cwd)
      if (!target) cwd = ctx.home
      else if (target.dynamic || target.globAt !== -1 || cwd === null) cwd = null
      else cwd = joinPath(cwd, target.text)
    }
    const open = (inner: string, texts: string[]) => {
      const nestedCommands = readNested(inner, cwd, { ...ctx, known }, depth)
      if (nestedCommands.length) command.opened.push(...texts)
      commands.push(...nestedCommands)
    }
    // Nested scripts handed to a shell or eval.
    if (head && (SHELLS.has(head) || head === 'eval')) {
      let inner: string | null = null
      if (head === 'eval') inner = norm.words.slice(1).map((w) => w.text).join(' ')
      else {
        const flagIndex = norm.words.findIndex((w, idx) => idx > 0 && /^-[a-zA-Z]*c[a-zA-Z]*$/.test(w.text))
        if (flagIndex !== -1 && norm.words[flagIndex + 1]) inner = norm.words[flagIndex + 1]!.text
      }
      if (inner) open(inner, head === 'eval' ? norm.words.slice(1).map((w) => w.text) : [inner])
    }
    if (head && WINDOWS_SHELL.test(head)) for (const word of norm.words.slice(1)) if (/\s/.test(word.text)) open(word.text, [word.text])
    // The run's browser tool starts the project's app with a line of its own.
    if (head && BROWSE_TOOL.test(head)) for (const [at, word] of norm.words.entries()) if (norm.words[at - 1]?.text === '--start') open(word.text, [word.text])
    words = []
    redirects = []
    input = []
  }

  for (const token of tokens) {
    if (token.kind === 'op') {
      pendingRedirect = false
      if (SEPARATORS.has(token.op)) flush(token.op)
      continue
    }
    if (token.kind === 'heredoc') { input.push(token.body); continue }
    if (token.kind === 'redir') { pendingRedirect = true; hereString = token.op === '<<<'; continue }
    for (let n = 0; n < token.inner.length; n++) own.push(read++)
    if (pendingRedirect) {
      pendingRedirect = false
      if (hereString) { hereString = false; input.push(token.word.text); continue }
      // `>&1`, `<&-`: a descriptor, not a path.
      if (!/^\d+$|^-$/.test(token.word.text)) redirects.push(token.word)
      continue
    }
    words.push(token.word)
  }
  flush()
  for (const [index, inner] of nested.entries()) {
    const owner = owners.get(index) ?? null
    const nestedCommands = readNested(inner, owner ? owner.cwd : cwd, { ...ctx, known }, depth)
    for (const command of nestedCommands) command.into ??= owner
    commands.push(...nestedCommands)
  }
  return commands
}

/** One simple command of a script as written: its words in order (keywords such
 * as `while`, `do`, `done` included) and the nested scripts its words contain. */
export interface CommandWords {
  words: ShellWord[]
  inner: string[]
  /** It ends with `&`: the shell goes on without waiting for it. */
  background: boolean
}

/**
 * The script's simple commands at THIS level only, in order, keywords kept:
 * the structure a rule needs to see loops (`while …; do …; done`). Nested
 * scripts are returned with the command that contains them, never flattened.
 */
export function readCommandWords(script: string, home: string): CommandWords[] {
  const { tokens } = lex(script, home)
  const commands: CommandWords[] = []
  let current: CommandWords = { words: [], inner: [], background: false }
  let pendingRedirect = false
  const flush = () => {
    if (current.words.length || current.inner.length) commands.push(current)
    current = { words: [], inner: [], background: false }
  }
  for (const token of tokens) {
    if (token.kind === 'op') {
      pendingRedirect = false
      if (token.op === '&') current.background = true
      if (SEPARATORS.has(token.op)) flush()
      continue
    }
    if (token.kind === 'heredoc') continue
    if (token.kind === 'redir') { pendingRedirect = true; continue }
    current.inner.push(...token.inner)
    if (pendingRedirect) { pendingRedirect = false; continue }
    current.words.push(token.word)
  }
  flush()
  return commands
}

/** A nested script runs where its parent was; an unknown parent cwd stays unknown. */
function readNested(inner: string, cwd: string | null, ctx: ShellContext, depth: number): SimpleCommand[] {
  return readScript(inner, { ...ctx, cwd }, depth + 1)
}
