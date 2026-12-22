/**
 * A coding agent (Claude Code) that drives the app through Specrails' MCP server.
 *
 * The page around the demo draws its terminal; everything the terminal says is decided here. Each
 * call goes through the same door as the app's own (`/api/…`), so the app reacts to it as to the
 * real one, and what it answers is the MCP server's own sentence, in the visitor's language.
 */
import { DEMO_PROJECT } from './project'
import { missionWorld, SceneOver } from './mission-world'

type Params = Record<string, string | number>
export type Translate = (key: string, params?: Params) => string

export type SessionLine =
  /** What the person wrote. */
  | { kind: 'prompt'; text: string }
  | { kind: 'call'; tool: string; args: string }
  /** The question the client itself puts to the person before a call that cannot be undone. */
  | { kind: 'confirm'; text: string; yes: string; no: string; answer?: 'yes' | 'no' }
  | { kind: 'result'; text: string }
  | { kind: 'say'; text: string }

export interface SessionState {
  project: string
  lines: Array<SessionLine & { id: number }>
  busy: boolean
  /** What the visitor can ask for now, as buttons: the first one is the natural next step. */
  suggestions: Array<{ id: string; text: string }>
}

export interface SessionStage {
  t: Translate
  say(text: string): Promise<void>
  /** One call of the agent: `run` does it, `summary` is what the server answers. A `confirm` asks the person first; undefined when they say no. */
  call<Result>(tool: string, args: Record<string, unknown>, options: { run: () => Promise<Result>; summary: (result: Result) => string; /** It changes something: the mission of the session keeps it. */ writes?: boolean; confirm?: string }): Promise<Result | undefined>
  /** Until the app gets there, asking it the way its screens do. */
  until<Result>(ask: () => Promise<Result>, reached: (result: Result) => boolean): Promise<Result>
  /** What can be asked for next. */
  suggest(...ids: string[]): void
}

export interface SessionScript {
  prompts: Record<string, { text: string; play: (stage: SessionStage) => Promise<void> }>
  /** The prompts offered when it opens. */
  opens: string[]
  /** The answer to anything else. */
  anything: string
  no: string
}

const CLIENT = 'claude-code'
/** The server's own words, by language and area; only the language in use is loaded. */
const messages = import.meta.glob<{ default: Record<string, string> }>('../../../../server/mcp/v2/i18n/*/{core,inbox,missions,specs,wait}.json')

async function translator(language: string): Promise<Translate> {
  const words: Record<string, string> = {}
  await Promise.all(Object.entries(messages).map(async ([path, load]) => {
    const [, lang, area] = /\/([^/]+)\/([^/]+)\.json$/.exec(path) ?? []
    if (lang !== language) return
    for (const [key, text] of Object.entries((await load()).default)) words[`${area}.${key}`] = text
  }))
  return (key, params = {}) => (words[key] ?? key).replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (_all, name: string) => String(params[name] ?? ''))
}

let script: SessionScript | undefined
let words: Promise<Translate> | undefined
let language = 'en'
let pace = 1
let generation = 0
let sequence = 0
let journal: string | undefined
let state: SessionState = { project: '', lines: [], busy: false, suggestions: [] }
let answer: ((yes: boolean) => void) | undefined
const listeners = new Set<(state: SessionState) => void>()

function set(patch: Partial<SessionState>): void {
  state = { ...state, ...patch }
  for (const listener of [...listeners]) listener(state)
}
function add(line: SessionLine): number {
  const id = ++sequence
  set({ lines: [...state.lines, { ...line, id }] })
  return id
}

/** Every change an MCP client makes stays written in a mission of its own, as the server does. */
function keep(tool: string, action: string, ref: unknown, summary: string): void {
  journal ??= missionWorld.open(`MCP · ${CLIENT}`, { projectId: DEMO_PROJECT.id, client: CLIENT }).id
  missionWorld.note(journal, { kind: 'mcp-action', client: CLIENT, tool, action, ok: true, ...(typeof ref === 'string' ? { target: ref } : {}), summary, at: new Date().toISOString() })
}

/** Arguments as the client shows them in its terminal. */
const shown = (args: Record<string, unknown>): string => Object.entries(args).map(([key, value]) => `${key}: ${JSON.stringify(value)}`).join(', ')

async function play(text: string, run: (stage: SessionStage) => Promise<void>): Promise<void> {
  const mine = generation, t = await words!
  const pause = async (ms: number): Promise<void> => {
    await new Promise<void>(resolve => { window.setTimeout(resolve, ms * pace) })
    if (mine !== generation) throw new SceneOver()
  }
  const stage: SessionStage = {
    t,
    async say(said) { await pause(700); add({ kind: 'say', text: said }) },
    async call(tool, args, { run: act, summary, writes, confirm }) {
      // The language goes with the first call and stays for the session.
      const first = language !== 'en' && !state.lines.some(line => line.kind === 'call')
      await pause(600)
      add({ kind: 'call', tool, args: shown(first ? { ...args, lang: language } : args) })
      await pause(500)
      if (confirm) {
        const asked = { kind: 'confirm' as const, text: t('core.confirm.ask', { effect: confirm }), yes: t('core.confirm.ask_field'), no: script!.no }, id = add(asked)
        const yes = await new Promise<boolean>(resolve => { answer = resolve })
        if (mine !== generation) throw new SceneOver()
        answer = undefined
        set({ lines: state.lines.map(line => line.id === id ? { ...asked, id, answer: yes ? 'yes' : 'no' } : line) })
        if (!yes) { add({ kind: 'result', text: t('core.confirm.declined') }); return undefined }
      }
      const result = await act()
      if (mine !== generation) throw new SceneOver()
      const said = summary(result)
      add({ kind: 'result', text: said })
      if (writes) keep(tool, String(args.action), args.ref, said)
      return result
    },
    async until(ask, reached) {
      for (;;) {
        const result = await ask()
        if (reached(result)) return result
        await pause(400)
      }
    },
    suggest(...ids) { set({ suggestions: ids.flatMap(id => script!.prompts[id] ? [{ id, text: script!.prompts[id].text }] : []) }) },
  }
  add({ kind: 'prompt', text })
  set({ busy: true })
  try { await run(stage); set({ busy: false }) } catch (error) { if (!(error instanceof SceneOver)) throw error }
}

const plain = (text: string): string => text.trim().toLowerCase().replace(/[\s.!?¿¡]+/g, ' ').trim()

export const agentSession = {
  reset(next: SessionScript | undefined, options: { language?: string; pace?: number } = {}): void {
    generation++
    answer?.(false)
    answer = undefined
    script = next
    language = options.language ?? 'en'
    pace = options.pace ?? 1
    journal = undefined
    words = next && translator(language)
    set({ project: DEMO_PROJECT.slug, lines: [], busy: false, suggestions: (next?.opens ?? []).map(id => ({ id, text: next!.prompts[id]!.text })) })
  },
  get active(): boolean { return script !== undefined },
  get state(): SessionState { return state },
  onChange(listener: (state: SessionState) => void): () => void { listeners.add(listener); return () => { listeners.delete(listener) } },
  /** The person writes in the terminal. While the agent works it is not taken, as nothing waits in line here. */
  async prompt(text: string): Promise<void> {
    if (!script || state.busy || !text.trim()) return
    const known = Object.values(script.prompts).find(item => plain(item.text) === plain(text))
    await play(text.trim(), known?.play ?? (stage => stage.say(script!.anything)))
  },
  /** The person answers the question on screen. */
  answer(yes: boolean): void { answer?.(yes) },
}
