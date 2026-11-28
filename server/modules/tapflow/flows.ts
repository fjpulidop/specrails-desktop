/**
 * App flows (Tapflow's deterministic YAML UI tests): pure rules. A project keeps them in its repository at
 * `.tapflow/flows/<name>.yaml` (Tapflow's convention: `tapflow flow run .tapflow/flows/*.yaml`), so they are
 * versioned with the code, travel with an Intent's delivery and run in CI as they are.
 *
 * Tapflow's schema allows only `name`, `appId`, `tags`, `viewport` and `steps`, so what a flow is for lives in
 * the comment lines at the top of its file (Tapflow ignores comments; Specrails shows them).
 */
import { load as loadYaml } from 'js-yaml'

export const FLOWS_DIR = '.tapflow/flows'
export const MAX_FLOWS = 200
export const MAX_FLOW_BYTES = 256 * 1024

/** The file of a flow name: lowercase words joined by `-` (`Crear tarea` → `crear-tarea.yaml`), or null. */
export function flowFileName(name: string): string | null {
  const slug = name.normalize('NFKD').replace(/[̀-ͯ]/g, '').toLowerCase()
    .replace(/\.ya?ml$/, '').replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '').slice(0, 80)
  return slug ? `${slug}.yaml` : null
}

/** A flow file name as stored (`<slug>.yaml` or `.yml`), never a path. */
export function isFlowFile(file: string): boolean {
  return /^[a-z0-9][a-z0-9_-]{0,79}\.ya?ml$/.test(file)
}

/** The description: the comment lines before the first YAML content (`# …`), joined. */
export function flowDescription(text: string): string | null {
  const lines: string[] = []
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim()
    if (!line) { if (lines.length) break; continue }
    if (!line.startsWith('#')) break
    const body = line.replace(/^#+\s?/, '').trim()
    if (body) lines.push(body)
  }
  return lines.length ? lines.join(' ').slice(0, 500) : null
}

/** The YAML with its description as the top comment (any previous top comment replaced). */
export function withDescription(text: string, description: string | null | undefined): string {
  const body = text.replace(/^(?:\s*#[^\n]*\n|\s*\n)*/, '')
  const lines = (description ?? '').split(/\r?\n/).map((line) => line.trim()).filter(Boolean)
  return `${lines.map((line) => `# ${line}`).join('\n')}${lines.length ? '\n' : ''}${body.endsWith('\n') ? body : `${body}\n`}`
}

/** The YAML with a top-level `name` (a flow without one takes the name it is saved under). */
export function withName(text: string, name: string): string {
  let value: unknown
  try { value = loadYaml(text) } catch { return text }
  if (!value || typeof value !== 'object' || typeof (value as { name?: unknown }).name === 'string') return text
  const comment = text.match(/^(?:[ \t]*(?:#[^\n]*)?\n)*/)?.[0] ?? ''
  return `${comment}name: ${JSON.stringify(name)}\n${text.slice(comment.length)}`
}

const target = (value: unknown): string => {
  if (typeof value === 'string') return `“${value}”`
  if (value && typeof value === 'object') {
    const o = value as Record<string, unknown>
    const key = ['id', 'label', 'text', 'url', 'secret', 'direction'].find((k) => typeof o[k] === 'string')
    if (key) return `“${String(o[key])}”`
    if (Array.isArray(o.point)) return `(${o.point.join(', ')})`
  }
  return ''
}

/** Each step as a short phrase (`tap “Add task”`, `type “Milk”`), from the raw YAML. */
export function stepLabels(steps: unknown): string[] {
  if (!Array.isArray(steps)) return []
  return steps.slice(0, 100).map((step) => {
    if (typeof step === 'string') return step
    if (step && typeof step === 'object') {
      const [kind, value] = Object.entries(step as Record<string, unknown>)[0] ?? ['step', null]
      const what = target(value)
      return what ? `${kind} ${what}` : kind
    }
    return String(step)
  })
}

export interface FlowSummary {
  file: string
  name: string
  description: string | null
  appId: string | null
  tags: string[]
  steps: string[]
  /** Not a flow Tapflow can run (its YAML or schema error). */
  error: string | null
}

/** What a flow file says, without running anything (a broken file is listed with its error). */
export function summarizeFlow(file: string, text: string): FlowSummary {
  const base = { file, description: flowDescription(text), appId: null, tags: [] as string[], steps: [] as string[] }
  let value: unknown
  try { value = loadYaml(text) } catch (err) {
    return { ...base, name: file.replace(/\.ya?ml$/, ''), error: `Not valid YAML: ${(err as Error).message.split('\n')[0]}` }
  }
  const o = value && typeof value === 'object' ? value as Record<string, unknown> : {}
  return {
    ...base,
    name: typeof o.name === 'string' && o.name.trim() ? o.name : file.replace(/\.ya?ml$/, ''),
    appId: typeof o.appId === 'string' ? o.appId : null,
    tags: Array.isArray(o.tags) ? o.tags.filter((tag): tag is string => typeof tag === 'string') : [],
    steps: stepLabels(o.steps),
    error: Array.isArray(o.steps) && o.steps.length ? null : 'A flow needs steps.',
  }
}

/** Per flow (by name), passed or failed, from `tapflow flow run --junit`. */
export function parseJUnitResults(xml: string): Array<{ name: string; status: 'passed' | 'failed' | 'skipped'; detail: string | null }> {
  const out: Array<{ name: string; status: 'passed' | 'failed' | 'skipped'; detail: string | null }> = []
  const unescape = (value: string) => value.replace(/&quot;/g, '"').replace(/&apos;/g, "'").replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&')
  for (const match of xml.matchAll(/<testcase\b([^>]*?)(?:\/>|>([\s\S]*?)<\/testcase>)/g)) {
    const name = /\bname="([^"]*)"/.exec(match[1] ?? '')?.[1]
    if (!name) continue
    const inner = match[2] ?? ''
    const failure = /<(failure|error)\b([^>]*?)(?:\/>|>([\s\S]*?)<\/\1>)/.exec(inner)
    if (failure) {
      const message = /\bmessage="([^"]*)"/.exec(failure[2] ?? '')?.[1] ?? failure[3] ?? ''
      out.push({ name: unescape(name), status: 'failed', detail: unescape(message).trim().slice(0, 1000) || null })
    } else out.push({ name: unescape(name), status: /<skipped\b/.test(inner) ? 'skipped' : 'passed', detail: null })
  }
  return out
}
