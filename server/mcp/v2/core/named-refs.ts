/**
 * Refs by name. A person says "the Spec Add the discount badge", and an agent
 * had to list first to find the ref. A `ref` that is a name
 * (`spec:shop-api/Add the discount badge`, or the bare name next to `project`)
 * resolves here before the call runs. A single match becomes the ref; several
 * are a choice (refs with their titles); none says how to list.
 *
 * Ids keep their meaning: only a value with a space (an id never has one) is read as a name.
 */
import { apiCall } from '../../tools/types'
import { V2ToolError } from './envelope'
import { formatRef, parseRef, type RefKind } from './refs'
import type { V2CallContext } from './registry'

const NAMED: Record<string, RefKind> = { specrails_specs: 'spec' }

type Row = Record<string, unknown>

const norm = (text: unknown) => String(text ?? '').normalize('NFC').toLowerCase().replace(/[“”"'«»]/g, '').replace(/\s+/g, ' ').trim()

/** The name a ref names, with its kind and project, or null when it is an id (or no ref). */
function nameOf(raw: unknown, defaultKind: RefKind): { kind: RefKind; project: string | null; name: string } | null {
  if (typeof raw !== 'string' || !/\s/.test(raw.trim())) return null
  const text = raw.trim()
  const parsed = parseRef(text.replace(/\s/g, '_'))
  if (parsed && parsed.kind === defaultKind) {
    const head = `${parsed.kind}:${parsed.project ? `${parsed.project}/` : ''}`
    return { kind: parsed.kind, project: parsed.project ?? null, name: text.slice(head.length) }
  }
  // A bare name (no kind prefix), in the call's project.
  return /^[a-z]+:/.test(text) ? null : { kind: defaultKind, project: null, name: text }
}

/** Specs whose title matches: the exact title first, else the titles that contain the name. */
function matchSpecs(specs: Row[], name: string): Row[] {
  const wanted = norm(name)
  const exact = specs.filter((spec) => norm(spec.title) === wanted)
  return exact.length ? exact : specs.filter((spec) => norm(spec.title).includes(wanted))
}

async function specsOf(ctx: V2CallContext, projectId: string): Promise<Row[]> {
  const body = await apiCall(ctx, 'GET', `/projects/${encodeURIComponent(projectId)}/tickets`) as { tickets?: unknown }
  const tickets = body?.tickets
  return (Array.isArray(tickets) ? tickets : Object.values(tickets ?? {})).filter((t): t is Row => !!t && typeof t === 'object')
}

/** The call's args with a named ref replaced by the ref it names (unchanged when the ref is an id or absent). */
export async function resolveNamedRef(ctx: V2CallContext, tool: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const kind = NAMED[tool]
  if (!kind) return args
  const named = nameOf(args.ref, kind)
  if (!named) return args
  const project = ctx.v2.project(named.project ? { ...args, project: named.project } : args)
  const specs = matchSpecs(await specsOf(ctx, project.id), named.name)
  const found = specs.map((spec) => ({ ref: formatRef(kind, String(Number(spec.id)), project.slug), title: String(spec.title ?? '') }))
  if (found.length === 1) return { ...args, ref: found[0].ref }
  const list = { tool, args: { action: 'list', project: project.slug } }
  if (!found.length) throw new V2ToolError('not_found', `No ${kind} named "${named.name}" in ${project.slug}.`, { next: [{ ...list, why: `The ${kind}s of the project, with their refs.` }] })
  throw new V2ToolError('ambiguous', `"${named.name}" names ${found.length} ${kind}s in ${project.slug}; pass one ref.`, { choices: found.slice(0, 8) })
}
