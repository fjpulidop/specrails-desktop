/**
 * What the app asks (`POST /v1/mcp/:tool`, `GET /v1/capabilities`), answered as a paired Desktop answers a phone: by the
 * server's own tools, over what the desk knows.
 *
 * What the person decides here is looked up in `acts`, before the tools and apart from them. Of the rest, only what is in
 * `READS` reaches a tool: anything else is refused. And what a tool asked for and nobody here knows makes the whole answer
 * `not_available`, unless it is a part that can be left out (`APART`), which is then said.
 */
import '../server-in-page/node-globals'
import type { V2ToolDef } from '../../../server/mcp/v2/core/registry'
import { SUPPORTED_LANGS, translator, type Lang } from '../../../server/mcp/v2/core/lang'
import { inboxTool } from '../../../server/mcp/v2/tools/inbox'
import { insightsTool } from '../../../server/mcp/v2/tools/insights'
import { missionsTool } from '../../../server/mcp/v2/tools/missions'
import { overviewTool } from '../../../server/mcp/v2/tools/overview'
import { projectsTool } from '../../../server/mcp/v2/tools/projects'
import { specsTool } from '../../../server/mcp/v2/tools/specs'
import { forPhone } from '../../../server/mobile/mobile-redact'
import { toolsInThePage } from '../server-in-page/tools'
import type { Desk } from './desk/desk'

const TOOLS: readonly V2ToolDef[] = [overviewTool, inboxTool, projectsTool, specsTool, missionsTool, insightsTool]
/** What can be read, by tool: the only thing that is announced. */
export const READS: Readonly<Record<string, readonly string[]>> = {
  specrails_overview: ['app', 'project'],
  specrails_inbox: ['list', 'open'],
  specrails_projects: ['list', 'get', 'repositories'],
  specrails_specs: ['list', 'get', 'search', 'trash', 'record'],
  specrails_missions: ['list', 'get', 'search'],
  specrails_insights: ['spend'],
}
/** Of `record`, what it reads. With no `op`, the project's rules. */
const RECORD_READS: readonly string[] = ['', 'state', 'summaries', 'rails', 'chains']

/** What only a computer knows and an answer can do without, as long as it says so. */
const APART: ReadonlyArray<[path: RegExp, what: string]> = [
  [/^(?:\/projects\/[^/]+)?\/budget\/caps$/, 'the spending limits'],
  [/^\/provider-quota$/, 'what is left of each provider'],
  [/^\/projects\/[^/]+\/settings$/, 'the settings of the project'],
  [/^\/projects\/[^/]+\/tickets\/\d+\/attachments$/, 'the files of the Spec'],
  [/^\/projects\/[^/]+(?:\/repositories\/[^/]+)?\/code\/provenance$/, 'the code the Spec changed'],
  [/^\/projects\/[^/]+\/tickets\/\d+\/spending-summary$/, 'what each part of the Spec cost'],
  [/^\/agent\/conversations\/[^/]+\/usage$/, 'what the mission used'],
]
/** Some of what waits for the person never leaves the computer where it happens. */
const ONLY_THERE: Readonly<Record<string, string>> = Object.fromEntries(['specrails_inbox list', 'specrails_overview app'].map(call => [call, 'the missions, limits and links that wait on one of them']))

export interface Reply { status: number; json: unknown }
type Args = Record<string, unknown>
/** What the person decides here, by its call: `specrails_specs update`, or `specrails_specs record start` for an operation of `record`. */
export type Acts = Readonly<Record<string, (args: Args) => Promise<Reply>>>
const operationOf = ({ options }: Args): string => isObject(options) && typeof options.op === 'string' ? options.op.trim() : ''

const isLang = (value: unknown): value is string => (SUPPORTED_LANGS as readonly unknown[]).includes(value)
const isObject = (value: unknown): value is Args => !!value && typeof value === 'object' && !Array.isArray(value)
export const notAvailable = (what: string): Reply => ({ status: 409, json: { v: 2, ok: false, summary: `${what} is not available here`, error: { code: 'not_available', message: `${what} is only known, or done, on one of the computers.`, retryable: false } } })

/** What offers the person to do something: legal moves, the options of a question, the call to make next. */
const OFFERS = new Set(['offers', 'recommended', 'choices', 'menuOther', 'ask', 'resend', 'confirmToken'])
function withoutOffers(value: unknown): unknown {
  if (Array.isArray(value)) return value.map(withoutOffers)
  return isObject(value) ? Object.fromEntries(Object.entries(value).filter(([name]) => !OFFERS.has(name)).map(([name, inside]) => [name, withoutOffers(inside)])) : value
}
const rowsOf = (value: unknown): Args[] => Array.isArray(value) ? value.filter(isObject) : []
const without = (from: unknown, ...fields: string[]): void => { if (isObject(from)) for (const field of fields) delete from[field] }

/**
 * The answer of a tool as this source can stand by it. Out goes what only makes sense on the computer that answers, or is filled in
 * without being known, and what the person could be offered to do.
 */
function asKnownHere(tool: string, answer: Args, profileOf: (project: string) => { id: string; name: string } | undefined): Args {
  const envelope = withoutOffers(answer) as Args, { data, error } = envelope as { data?: Args; error?: Args }
  without(error, 'next'); without(data, 'next')
  if (!data) return envelope
  if (tool === 'specrails_overview') without(data.spend, 'todayHereUsd')
  if (tool === 'specrails_insights') {
    // Of one project the computers say sums, and not what each run was for. The limits are none only if somebody has said so.
    without(data, 'caps', 'onlyThisComputer', ...(data.scope === 'project' ? ['top', 'bySurface'] : ['byProvider']))
  }
  if (tool === 'specrails_projects') for (const project of Array.isArray(data.items) ? rowsOf(data.items) : [data]) {
    without(project, 'loaded', 'default', 'addedAt', 'lastSeenAt', ...(project.provider ? [] : ['provider']))
    for (const repository of [project, ...rowsOf(project.repositories)]) without(repository, 'kind', 'available')
    const profile = profileOf(String(project.id))
    if (profile) project.profile = profile
  }
  return envelope
}

export interface AnswersDeps {
  desk: Desk
  language: string
  acts?: Acts
  /** What there is in the profiles and cannot be read, or not yet, in words. */
  missing?: () => string[]
}
export function createAnswers({ desk, language, acts = {}, missing = () => [] }: AnswersDeps) {
  const { call, catalog } = toolsInThePage({ tools: TOOLS, phone: 'cloud', projects: () => desk.projects.all().map(({ row }) => row) })

  /** Both have to say that it only reads: the list above, and the tool itself. */
  function isRead(tool: string, action: string, args: Args): boolean {
    if (!Object.hasOwn(READS, tool) || !READS[tool]!.includes(action) || (tool === 'specrails_specs' && action === 'record' && !RECORD_READS.includes(operationOf(args)))) return false
    return catalog.policyFor(tool, action, args)?.tier === 'read'
  }

  async function read(tool: string, action: string, args: Args): Promise<Reply> {
    const { value, unknown, partial } = await desk.during((desktopPort, desktopDb) => call(tool, args, { desktopPort, desktopDb }))
    const apart = unknown.map(path => APART.find(([pattern]) => pattern.test(path))?.[1])
    if (apart.includes(undefined)) return notAvailable(`${tool}(${action})`)
    const envelope = value.structuredContent as Args, said = Array.isArray(envelope.warnings) ? envelope.warnings as unknown[] : [], failed = translator(args.lang as Lang)('insights.warning.partial', { source: '' }).trim()
    const warnings = [
      // The tool says in its own words that something did not answer: here it is known what, and why.
      ...said.filter(warning => !(unknown.length && typeof warning === 'string' && (/\b501\b|unavailable/.test(warning) || warning.endsWith(failed)))),
      ...[...new Set(apart), ...(ONLY_THERE[`${tool} ${action}`] ? [ONLY_THERE[`${tool} ${action}`]] : [])].map(what => `partial: only the computers know ${what}`),
      ...[...partial, ...missing()].map(what => `partial: ${what}`),
    ]
    const known = asKnownHere(tool, envelope, id => desk.projects.get(id)?.profile)
    return { status: 200, json: forPhone({ ...known, warnings: warnings.length ? warnings : undefined }) }
  }

  const calls = Object.keys(acts).map(call => call.split(' ')), specOps = calls.flatMap(([tool, action, operation]) => tool === 'specrails_specs' && action === 'record' && operation ? [operation] : [])
  const mcp = Object.fromEntries(Object.entries(READS).map(([tool, actions]) => [tool, [...new Set([...actions, ...calls.filter(([name]) => name === tool).map(([, action]) => action!)])]]))

  return {
    /** Only what works here. */
    capabilities: () => ({
      protocolVersion: 5,
      features: { source: 'cloud', missions: true, missionControl: false, missionQueue: false, missionProcesses: false, repositories: true, codeExplorer: false, missionImages: false, mcp, ...(specOps.length ? { specOps } : {}) },
    }),
    async call(tool: string, body: Args): Promise<Reply> {
      const action = typeof body.action === 'string' ? body.action : '', args = { ...body, lang: isLang(body.lang) ? body.lang : language }
      const operation = action === 'record' ? operationOf(args) : '', act = `${tool} ${action}${operation && ` ${operation}`}`
      if (Object.hasOwn(acts, act)) return acts[act]!(args)
      return isRead(tool, action, args) ? read(tool, action, args) : notAvailable(`${tool}(${action})`)
    },
  }
}
export type Answers = ReturnType<typeof createAnswers>
