/**
 * Refs by name. A person says "the delivery Add the discount badge" or "the run of Export the report as CSV",
 * and an agent had to list first to find the ref (one call out of seven in the live benchmark). A `ref` that
 * is a name — `delivery:shop-api/Add the discount badge`, or the bare name next to `project` — resolves here
 * before the call runs. A single match becomes the ref; several are a choice (refs with their titles); none
 * says how to list.
 *
 * Names are spec titles: a delivery or a run is named by the spec it carries (its newest one), a spec by its
 * own title. Ids keep their meaning: only a value with a space (an id never has one) is read as a name.
 */
import { apiCall } from '../../tools/types'
import { V2ToolError } from './envelope'
import { formatRef, parseRef, type RefKind } from './refs'
import type { V2CallContext } from './registry'

const NAMED: Record<string, RefKind> = { specrails_deliveries: 'delivery', specrails_runs: 'run', specrails_specs: 'spec' }

type Row = Record<string, unknown>

const norm = (text: unknown) => String(text ?? '').normalize('NFC').toLowerCase().replace(/[“”"'«»]/g, '').replace(/\s+/g, ' ').trim()

/** The name a ref names, with its kind and project, or null when it is an id (or no ref). */
export function nameOf(raw: unknown, defaultKind: RefKind): { kind: RefKind; project: string | null; name: string } | null {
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

/** The newest delivery or run of a spec, from the project's store. */
function newestOf(ctx: V2CallContext, projectId: string, kind: 'delivery' | 'run', specId: number): string | null {
  const db = ctx.registry.getContext(projectId)?.db
  if (!db) return null
  const like = `%${specId}%`
  try {
    if (kind === 'delivery') {
      const rows = db.prepare('SELECT id, ticket_ids FROM rail_pr_deliveries WHERE ticket_ids LIKE ? ORDER BY created_at DESC LIMIT 20').all(like) as Array<{ id: string; ticket_ids: string }>
      return rows.find((row) => { try { return (JSON.parse(row.ticket_ids) as unknown[]).includes(specId) } catch { return false } })?.id ?? null
    }
    const rows = db.prepare('SELECT id, ticket_id, ticket_ids_json FROM loop_runs WHERE ticket_id = ? OR ticket_ids_json LIKE ? ORDER BY started_at DESC LIMIT 20').all(specId, like) as Array<{ id: string; ticket_id: number | null; ticket_ids_json: string | null }>
    return rows.find((row) => { if (row.ticket_id === specId) return true; try { return (JSON.parse(row.ticket_ids_json ?? '[]') as unknown[]).includes(specId) } catch { return false } })?.id ?? null
  } catch { return null }
}

/** The call's args with a named ref replaced by the ref it names (unchanged when the ref is an id or absent). */
export async function resolveNamedRef(ctx: V2CallContext, tool: string, args: Record<string, unknown>): Promise<Record<string, unknown>> {
  const kind = NAMED[tool]
  if (!kind) return args
  const named = nameOf(args.ref, kind)
  if (!named) return args
  const project = ctx.v2.project(named.project ? { ...args, project: named.project } : args)
  const specs = matchSpecs(await specsOf(ctx, project.id), named.name)
  const found = specs.map((spec) => {
    const specId = Number(spec.id)
    const id = kind === 'spec' ? String(specId) : newestOf(ctx, project.id, kind as 'delivery' | 'run', specId)
    return id ? { ref: formatRef(kind, id, project.slug), title: String(spec.title ?? '') } : null
  }).filter((item): item is { ref: string; title: string } => item !== null)
  if (found.length === 1) return { ...args, ref: found[0].ref }
  const list = { tool, args: { action: 'list', project: project.slug } }
  if (!found.length) throw new V2ToolError('not_found', `No ${kind} named "${named.name}" in ${project.slug}.`, { next: [{ ...list, why: `The ${kind}s of the project, with their refs.` }] })
  throw new V2ToolError('ambiguous', `"${named.name}" names ${found.length} ${kind}s in ${project.slug}; pass one ref.`, { choices: found.slice(0, 8) })
}
