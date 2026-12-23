import type { OwnershipErrorCode } from '../../../modules/specs/domain/spec-ownership'
import { McpApiError } from '../../tools/types'
import type { NextCall } from '../../tools/envelope'
import { inLine } from './cloud'
import { V2ToolError } from './envelope'
import type { V2CallContext } from './registry'
import { formatRef, parseRef } from './refs'
import { asRecord } from './text'
import { optionsOf } from './views'

/**
 * A change of a Spec or a chain that is refused because of the person's other
 * computers (`specs/domain/spec-ownership.ts`), said in their language and with
 * the next step. The registry applies it to every call: any action that changes
 * a Spec can meet one.
 */

const KEYS: Record<OwnershipErrorCode, string> = {
  'built-elsewhere': 'core.refused.built_elsewhere', 'cloud-offline': 'core.refused.cloud_offline', 'cloud-not-ready': 'core.refused.cloud_not_ready',
  renumbered: 'core.refused.renumbered', 'earlier-work-elsewhere': 'core.refused.earlier_work_elsewhere',
}

/** The refused answer behind an error, also when `api` already gave it a code (`cause`). */
function bodyOf(error: unknown): { code: OwnershipErrorCode; detail: string; details: string[] } | null {
  const api = error instanceof McpApiError ? error : error instanceof V2ToolError && error.cause instanceof McpApiError ? error.cause : null
  const body = asRecord(api?.data)
  if (typeof body.error !== 'string' || !Object.hasOwn(KEYS, body.error)) return null
  const text = (value: unknown, max: number): string => typeof value === 'string' ? inLine(value, max) : ''
  return { code: body.error as OwnershipErrorCode, detail: text(body.detail, 300), details: (Array.isArray(body.details) ? body.details : []).map((item) => text(item, 200)) }
}
export const isOwnershipRefusal = (error: unknown): boolean => bodyOf(error) !== null

/** What the call was about: its Spec, or the chain it names in options. */
function subject(ctx: V2CallContext, args: Record<string, unknown>): { project: string; ref: string | null } | null {
  const parsed = parseRef(args.ref)
  try {
    if (parsed && (parsed.kind === 'spec' || parsed.kind === 'chain') && parsed.project) return { project: parsed.project, ref: String(args.ref) }
    const project = ctx.v2.project(args).slug, { chain } = optionsOf(args)
    return { project, ref: typeof chain === 'string' && chain ? formatRef('chain', chain, project) : typeof args.ref === 'string' && /^#?\d+$/.test(args.ref) ? formatRef('spec', args.ref.replace('#', ''), project) : null }
  } catch { return null }
}

export function explainOwnership(ctx: V2CallContext, args: Record<string, unknown>, error: unknown): unknown {
  const body = bodyOf(error)
  if (!body) return error
  const about = subject(ctx, args), [said = '', second = ''] = body.details
  // Where the answer puts a number, only a number: it ends in a call that the agent may make.
  const first = body.code === 'built-elsewhere' || /^K?\d+$/.test(said) ? said.slice(0, 80) : ''
  const profiles = (options: Record<string, unknown>, why: string, ref?: string): NextCall => ({ tool: 'specrails_projects', args: { action: 'profiles', ...(ref ? { ref } : {}), options }, why })
  const next: NextCall[] = []
  if (body.code === 'built-elsewhere') {
    if (about?.ref) next.push(profiles({ op: 'take_over' }, 'Only if the person wants it here: the other computer stops.', about.ref))
    next.push(profiles({ op: 'list' }, 'What each computer is building.'))
  } else if (body.code === 'cloud-offline') next.push(profiles({ op: 'sync' }, 'Tries the connection again; then repeat the call.'))
  else if (body.code === 'cloud-not-ready') next.push(profiles({ op: 'sync' }, 'Brings the profile up to date, and says what it still lacks.'))
  else if (body.code === 'renumbered' && about && first) {
    const { confirm: _confirm, dryRun: _dryRun, ...same } = args, isChain = /^K/.test(first)
    next.push({ tool: ctx.v2.tool, args: isChain && !args.ref ? { ...same, options: { ...optionsOf(args), chain: first } } : { ...same, ref: formatRef(isChain ? 'chain' : 'spec', first, about.project) }, why: 'The same call, with its new number.' })
  } else if (body.code === 'earlier-work-elsewhere' && about && first) {
    next.push({ tool: 'specrails_specs', args: { action: 'record', ref: formatRef('spec', first, about.project), options: { op: 'merge_state' } }, why: 'Whether that earlier work can be merged now.' })
  }
  const params = { number: first || '?', spec: first || '?', pr: second ? ` (${second})` : '', computer: first || ctx.v2.t('core.refused.another_computer') }
  return new V2ToolError(body.code === 'cloud-offline' ? 'provider_unavailable' : 'conflict', ctx.v2.t(KEYS[body.code], params), { backendCode: body.code, ...(body.code === 'cloud-not-ready' && body.detail ? { reason: body.detail } : {}), ...(next.length ? { next } : {}) })
}
