import { z, type ZodRawShape } from 'zod'
import { toJsonSchemaCompat } from '@modelcontextprotocol/sdk/server/zod-json-schema-compat.js'

/**
 * The compact `tools/list` form of the mission agent's tool (what its model
 * reads on every turn). Only text changes: the zod validators are the same
 * instances' clones, so the wire schema accepts exactly what the full one accepts.
 *
 * - The tool and field descriptions become their briefs (`spec.brief`).
 * - `$schema` and the ±2^53 bounds zod emits for every integer are dropped from
 *   the advertised JSON; the server still validates them.
 *
 * The complete descriptions stay on the spec: `specrails_system(help, options.describe)` returns them.
 */

const SAFE = Number.MAX_SAFE_INTEGER

interface WireSpec {
  description: string
  inputSchema: ZodRawShape
  brief?: { description?: string; fields?: Record<string, string> }
}

/** The outermost `.describe()` text of a field, through optional/default/nullable wrappers. */
function fieldDescription(field: z.ZodTypeAny): string | undefined {
  let current: z.ZodTypeAny | undefined = field
  for (let depth = 0; current && depth < 8; depth++) {
    if (current.description !== undefined) return current.description
    const inner: z.ZodTypeAny | undefined = (current as { _def?: { innerType?: z.ZodTypeAny } })._def?.innerType
    current = inner
  }
  return undefined
}

export function wireToolDescription(spec: Pick<WireSpec, 'description' | 'brief'>): string {
  return spec.brief?.description ?? spec.description
}

function safeIntBounds(field: z.ZodTypeAny): Record<string, undefined> {
  try {
    const json = toJsonSchemaCompat(z.object({ field })) as { properties?: Record<string, { minimum?: number; maximum?: number }> }
    const property = json.properties?.field
    return {
      ...(property?.minimum === -SAFE ? { minimum: undefined } : {}),
      ...(property?.maximum === SAFE ? { maximum: undefined } : {}),
    }
  } catch {
    return {}
  }
}

/** Wire input shape: same validators, brief descriptions (`action` speaks through its enum). */
function wireInputShape(spec: WireSpec): ZodRawShape {
  const shape: Record<string, z.ZodTypeAny> = {}
  for (const [name, raw] of Object.entries(spec.inputSchema)) {
    const field = raw as z.ZodTypeAny
    const description = name === 'action' ? undefined : (spec.brief?.fields?.[name] ?? fieldDescription(field)) || undefined
    shape[name] = field.meta({ ...(field.meta() ?? {}), description, ...safeIntBounds(field) } as Record<string, unknown>)
  }
  return shape
}

/** Wire input object: the shape without `$schema`. */
export function wireInputObject(spec: WireSpec) {
  return z.object(wireInputShape(spec)).meta({ $schema: undefined } as Record<string, unknown>)
}
