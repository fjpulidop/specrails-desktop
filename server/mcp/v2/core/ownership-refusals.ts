import type { MISSION_ELSEWHERE } from '../../../modules/agents/runtime/mission-home'
import type { OwnershipErrorCode } from '../../../modules/specs/domain/spec-ownership'
import { McpApiError } from '../../tools/types'
import type { NextCall } from '../../tools/envelope'
import { cloudOf, holdKey, holdParams, inLine, type Elsewhere } from './cloud'
import { V2ToolError } from './envelope'
import type { V2CallContext } from './registry'
import { formatRef, parseRef } from './refs'
import { asRecord } from './text'
import { optionsOf } from './views'

/**
 * A change of a Spec, a chain or a mission that is refused because of the person's
 * other computers (`specs/domain/spec-ownership.ts`, `agents/runtime/mission-home.ts`),
 * said in their language and with the next step. The registry applies it to every
 * call: any action that changes a Spec, or says something in a mission, can meet one.
 */

type RefusedCode = OwnershipErrorCode | typeof MISSION_ELSEWHERE | 'foreign-pull-request'
const KEYS: Record<RefusedCode, string> = {
  'built-elsewhere': 'core.refused.built_elsewhere', 'delivered-elsewhere': 'core.refused.delivered_elsewhere', 'cloud-offline': 'core.refused.cloud_offline', 'cloud-not-ready': 'core.refused.cloud_not_ready', 'cloud-slow-down': 'core.refused.cloud_slow_down',
  renumbered: 'core.refused.renumbered', 'earlier-work-elsewhere': 'core.refused.earlier_work_elsewhere',
  'mission-elsewhere': 'core.refused.mission_elsewhere',
  // The record of a Spec may have been written on another computer, and what it says of its pull request with it.
  'foreign-pull-request': 'core.refused.foreign_pull_request',
}

/** The refused answer behind an error, also when `api` already gave it a code (`cause`). */
function bodyOf(error: unknown): { code: RefusedCode; detail: string; details: string[]; coming: boolean } | null {
  const api = error instanceof McpApiError ? error : error instanceof V2ToolError && error.cause instanceof McpApiError ? error.cause : null
  const body = asRecord(api?.data)
  if (typeof body.error !== 'string' || !Object.hasOwn(KEYS, body.error)) return null
  const text = (value: unknown, max: number): string => typeof value === 'string' ? inLine(value, max) : ''
  return { code: body.error as RefusedCode, detail: text(body.detail, 300), details: (Array.isArray(body.details) ? body.details : []).map((item) => text(item, 200)), coming: body.coming === true }
}
export const isOwnershipRefusal = (error: unknown): boolean => bodyOf(error) !== null
/** What merging it would answer, for whoever would ask for a yes first: nobody says yes to what will not be done. */
export const deliveredElsewhere = (computer: string): McpApiError => new McpApiError('It was delivered from another computer.', 409, { error: 'delivered-elsewhere' satisfies OwnershipErrorCode, details: [computer] })

/** What the call was about: its Spec, or the chain it names in options. */
function subject(ctx: V2CallContext, args: Record<string, unknown>): { project: string; ref: string | null } | null {
  const parsed = parseRef(args.ref)
  try {
    if (parsed && (parsed.kind === 'spec' || parsed.kind === 'chain') && parsed.project) return { project: parsed.project, ref: String(args.ref) }
    const project = ctx.v2.project(args).slug, { chain } = optionsOf(args)
    return { project, ref: typeof chain === 'string' && chain ? formatRef('chain', chain, project) : typeof args.ref === 'string' && /^#?\d+$/.test(args.ref) ? formatRef('spec', args.ref.replace('#', ''), project) : null }
  } catch { return null }
}

/** The computer that has it, once it is not in the account any more: nobody can go there, nor does it stop. */
async function leftWith(ctx: V2CallContext, ref: string | null | undefined): Promise<Elsewhere | null> {
  const parsed = parseRef(ref)
  if (!parsed?.project) return null
  const project = await (await cloudOf(ctx)).project(ctx.v2.project({ project: parsed.project }).id), there = parsed.kind === 'chain' ? project.chain(parsed.id) : project.spec(Number(parsed.id))
  return there?.left ? there : null
}

/** An address, or nothing that could be read as anything else. */
export const addressOf = (said: unknown): string => typeof said === 'string' && /^https?:\/\/[\w.:/-]{1,190}$/.test(said) ? said : '?'

export async function explainOwnership(ctx: V2CallContext, args: Record<string, unknown>, error: unknown): Promise<unknown> {
  const body = bodyOf(error)
  if (!body) return error
  const isDelivered = body.code === 'delivered-elsewhere', isTheirs = isDelivered || body.code === 'built-elsewhere'
  const about = subject(ctx, args), [said = '', second = ''] = body.details, left = isTheirs ? await leftWith(ctx, about?.ref) : null
  // Where the answer puts a number, only a number: it ends in a call that the agent may make.
  const first = isTheirs || body.code === 'mission-elsewhere' || /^K?\d+$/.test(said) ? said.slice(0, 80) : ''
  const profiles = (options: Record<string, unknown>, why: string, ref?: string): NextCall => ({ tool: 'specrails_projects', args: { action: 'profiles', ...(ref ? { ref } : {}), options }, why })
  const { confirm: _confirm, dryRun: _dryRun, ...same } = args, next: NextCall[] = []
  if (isTheirs) {
    if (about?.ref) next.push(profiles({ op: 'take_over' }, left ? 'Only if the person wants it here.' : isDelivered ? 'Only if the person wants to go on with it here: then it is merged on this computer.' : 'Only if the person wants it here: the other computer stops.', about.ref))
    next.push(profiles({ op: 'list' }, 'What each computer is building.'))
  } else if (body.code === 'mission-elsewhere') {
    const mission = parseRef(args.ref)
    if (body.coming) next.push(profiles({ op: 'sync' }, 'Brings it as soon as there is a connection; then repeat the call.'))
    else if (mission?.kind === 'mission') next.push(profiles({ op: 'continue_mission' }, 'Only if the person wants to go on with it here instead of there.', String(args.ref)))
    else next.push(profiles({ op: 'list' }, 'Which computers there are.'))
  } else if (body.code === 'cloud-offline') next.push(profiles({ op: 'sync' }, 'Tries the connection again; then repeat the call.'))
  else if (body.code === 'cloud-not-ready') next.push(profiles({ op: 'sync' }, 'Brings the profile up to date, and says what it still lacks.'))
  // Syncing would be refused too.
  else if (body.code === 'cloud-slow-down') next.push({ tool: ctx.v2.tool, args: same, why: 'The same call, in a moment.' })
  else if (body.code === 'renumbered' && about && first) {
    const isChain = /^K/.test(first)
    next.push({ tool: ctx.v2.tool, args: isChain && !args.ref ? { ...same, options: { ...optionsOf(args), chain: first } } : { ...same, ref: formatRef(isChain ? 'chain' : 'spec', first, about.project) }, why: 'The same call, with its new number.' })
  } else if (body.code === 'earlier-work-elsewhere' && about && first) {
    next.push({ tool: 'specrails_specs', args: { action: 'record', ref: formatRef('spec', first, about.project), options: { op: 'merge_state' } }, why: 'Whether that earlier work can be merged now.' })
  }
  const params = { url: addressOf(said), number: first || '?', spec: first || '?', pr: second ? ` (${second})` : '', computer: first || ctx.v2.t('core.refused.another_computer') }
  return new V2ToolError(body.code === 'cloud-offline' || body.code === 'cloud-slow-down' ? 'provider_unavailable' : 'conflict', left ? ctx.v2.t(holdKey(left), holdParams(left)) : ctx.v2.t(body.coming ? 'core.refused.mission_coming' : KEYS[body.code], params), { backendCode: body.code, ...(body.code === 'cloud-not-ready' && body.detail ? { reason: body.detail } : {}), ...(next.length ? { next } : {}) })
}
