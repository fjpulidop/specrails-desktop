/**
 * The full input of a mission tool call, bounded for the `agent_tool` broadcast
 * (`detail`). The input preview (`input`) is cut at 200–1000 characters by the
 * adapters: enough for a chip, not for a file edit's diff or the expanded row
 * of the transcript. `detail` is the input as JSON, kept parseable when it is
 * large: long string fields are clipped one by one (marked `truncated`) rather
 * than cutting the JSON text, so an Edit's old/new strings still diff.
 */
import { bothEnds } from '../../../util/both-ends'
import type { TurnCall } from '../../agent-sessions'

/** Upper bound of `detail` (characters of JSON). */
export const TOOL_DETAIL_MAX_CHARS = 48_000
/** Per-string caps tried in turn when the whole input is over the bound. */
const STRING_CAPS = [12_000, 4_000, 1_000, 200] as const
const MAX_DEPTH = 6
const MAX_ITEMS = 200

function stringify(value: unknown): string | null {
  try {
    const text = JSON.stringify(value)
    return typeof text === 'string' ? text : null
  } catch {
    return null
  }
}

function clip(value: unknown, cap: number, depth: number): unknown {
  if (typeof value === 'string') return value.length > cap ? `${value.slice(0, cap)}\n… [${value.length - cap} more characters]` : value
  if (value === null || typeof value !== 'object') return value
  if (depth >= MAX_DEPTH) return '[…]'
  if (Array.isArray(value)) return value.slice(0, MAX_ITEMS).map(item => clip(item, cap, depth + 1))
  const out: Record<string, unknown> = {}
  for (const [key, item] of Object.entries(value as Record<string, unknown>).slice(0, MAX_ITEMS)) out[key] = clip(item, cap, depth + 1)
  return out
}

/**
 * `detail` for a tool call, or null when there is nothing beyond the preview
 * (no input, the preview already is the whole input, or it cannot be bounded).
 */
export function toolInputDetail(input: unknown, preview?: string): { detail: string; truncated: boolean } | null {
  if (input === undefined || input === null) return null
  const whole = typeof input === 'string' ? input : stringify(input)
  if (whole === null || whole === '' || whole === '{}') return null
  if (whole === preview) return null
  if (whole.length <= TOOL_DETAIL_MAX_CHARS) return { detail: whole, truncated: false }
  if (typeof input === 'string') return { detail: input.slice(0, TOOL_DETAIL_MAX_CHARS), truncated: true }
  for (const cap of STRING_CAPS) {
    const clipped = stringify(clip(input, cap, 0))
    if (clipped !== null && clipped.length <= TOOL_DETAIL_MAX_CHARS) return { detail: clipped, truncated: true }
  }
  return null
}

/** Characters of a call's input and output that travel with it; `detail` has the whole input. */
const MAX_INPUT_PREVIEW = 1_000
const MAX_OUTPUT_PREVIEW = 4_000

export function toolInputPreview(input: unknown): string | undefined {
  if (input === undefined || input === null) return undefined
  return (typeof input === 'string' ? input : stringify(input) ?? '').slice(0, MAX_INPUT_PREVIEW) || undefined
}

/** What a window gets of the input of a call: a preview and, when that is not all of it, the whole. */
export function toolInputView(input: unknown): { input?: string; detail?: string; detailTruncated?: true } {
  const preview = toolInputPreview(input)
  const detail = toolInputDetail(input, preview)
  return { ...(preview ? { input: preview } : {}), ...(detail ? { detail: detail.detail, ...(detail.truncated ? { detailTruncated: true } : {}) } : {}) }
}

/** What a window gets of how a call ended. Of one that was cut, nothing came back: the words are for the agent. */
export function toolResultView(state: TurnCall['state'], output: string | null | undefined): { output: string; isError?: true } {
  return { output: state === 'cut' ? '' : bothEnds(output ?? '', MAX_OUTPUT_PREVIEW, state === 'failed'), ...(state === 'failed' || state === 'asked' ? { isError: true } : {}) }
}
