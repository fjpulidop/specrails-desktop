// The scripted engine's behaviour (pure, except `engineOutput`, which is async only for its callers' sake).
//
// What Specrails asks a provider CLI for today, and what the stand-in answers:
//   - a mission agent (a Core session, stream-json frames): a short scripted reply (engine/claude);
//   - the fresh reader of an Intent (one print-mode turn, its system prompt): no marks, `{"marks":[]}`;
//   - a structured turn (--json-schema): the smallest value the schema accepts (a reviewer approves);
//   - anything else: "Done.".
// A marker in the prompt, `[eval-engine:<mode>]` (else $EVAL_ENGINE_MODE), makes a print-mode turn fail like the
// provider does: `limit` (Claude's session-limit message) or `fail` (a provider error).

export const MODES = Object.freeze(['complete', 'limit', 'fail'])
const MARKER = /\[eval-engine:([a-z]+)\]/

/** The mode a prompt asks for: its marker, else the default, else `complete`. */
export function modeOf(prompt, fallback) {
  const hit = MARKER.exec(String(prompt ?? ''))
  if (hit && MODES.includes(hit[1])) return hit[1]
  return MODES.includes(fallback) ? fallback : 'complete'
}

/** Whether a turn is the fresh reader of an Intent (server/modules/harness/domain/intent-reader.ts; pure). */
export const isReaderTurn = text => /You are reading what someone else is about to have built/.test(String(text ?? ''))

/** The reader's answer: nothing to mark (pure). */
export const READER_ANSWER = JSON.stringify({ marks: [] })

/** Role of a structured call, from its --json-schema shape (pure). */
export function detectRole(schema) {
  const required = schema?.required ?? []
  if (required.includes('approved') && required.includes('score')) return 'reviewer'
  if (schema) return 'structured'
  return 'text'
}

/** The smallest value that satisfies a JSON schema (enough for the shapes Core and Desktop use). */
export function minimalInstance(schema) {
  if (!schema || typeof schema !== 'object') return null
  if (schema.const !== undefined) return schema.const
  if (Array.isArray(schema.enum)) return schema.enum[0]
  const type = Array.isArray(schema.type) ? schema.type.find(t => t !== 'null') : schema.type
  if (schema.anyOf || schema.oneOf) return minimalInstance((schema.anyOf ?? schema.oneOf)[0])
  switch (type) {
    case 'object': {
      const out = {}
      for (const key of schema.required ?? []) out[key] = minimalInstance(schema.properties?.[key] ?? {})
      return out
    }
    case 'array': return Array.from({ length: schema.minItems ?? 0 }, () => minimalInstance(schema.items ?? {}))
    case 'string': return 'x'.repeat(Math.max(1, schema.minLength ?? 2)).slice(0, schema.maxLength ?? 1000).replace(/^x+$/, s => s.length > 1 ? 'ok' : 'x')
    case 'integer':
    case 'number': return schema.minimum ?? 0
    case 'boolean': return true
    default: return null
  }
}

/** Keep only the keys a closed schema allows, on top of its minimal instance (pure). */
export function fitToSchema(object, schema) {
  if (!schema || typeof object !== 'object' || object === null || Array.isArray(object)) return object
  const props = schema.properties ?? {}
  const closed = schema.additionalProperties === false
  const out = { ...(minimalInstance(schema) ?? {}) }
  for (const [key, value] of Object.entries(object)) if (!closed || key in props) out[key] = props[key]?.type === 'object' ? fitToSchema(value, props[key]) : value
  return out
}

/** The structured reply a role gives (pure). */
export function roleObject(role, schema) {
  if (role === 'reviewer') {
    const review = { approved: true, summary: 'Scripted review: the change matches the Spec.', issues: [], score: 90, aspects: Object.fromEntries(Object.keys(schema?.properties?.aspects?.properties ?? {}).map(k => [k, 90])) }
    return schema ? fitToSchema(review, schema) : review
  }
  return minimalInstance(schema)
}

export const LIMIT_TEXT = "You've hit your session limit · resets 3am (Europe/Madrid)"

/** One print-mode turn; returns `{ text, structured?, isError?, exitCode?, stderr? }`. */
export async function engineOutput({ mode, role, schema }) {
  if (mode === 'limit') return { text: LIMIT_TEXT, isError: true, exitCode: 1, stderr: LIMIT_TEXT }
  if (mode === 'fail') return { text: 'API Error: 500 {"type":"error","error":{"type":"api_error","message":"Internal server error (scripted)"}}', isError: true, exitCode: 1 }
  if (role === 'reader') return { text: READER_ANSWER }
  const object = roleObject(role, schema)
  if (object === null || object === undefined) return { text: 'Done.' }
  return { text: JSON.stringify(object), structured: typeof object === 'object' ? object : undefined }
}
