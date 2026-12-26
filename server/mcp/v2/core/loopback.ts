/**
 * Loopback calls to the app's own REST routes (master token held server-side),
 * the one way v2 tools reach domain logic they do not read directly.
 *
 * - `apiRow` keeps the v1 error (`McpApiError`) for callers that inspect the
 *   route's status or code themselves; the registry maps it like v1.
 * - `api` turns a route refusal into a typed `V2ToolError` whose message is the
 *   route's own text (`error: detail`).
 * - `maybe` reads something that may legitimately be absent (an HTTP 4xx/5xx
 *   gives null; transport and programming errors still throw).
 */
import { apiCall, McpApiError, type McpToolContext } from '../../tools/types'
import { codeForStatus } from '../../tools/envelope'
import { V2ToolError, budgetRefusalOf } from './envelope'
import { asRecord, type Row } from './text'

type LoopbackMethod = 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'

/** `timeoutMs`: for what takes longer than a call usually waits. */
type Waits = Parameters<typeof apiCall>[4]

async function apiRow(ctx: McpToolContext, method: LoopbackMethod, path: string, body?: unknown, waits?: Waits): Promise<Row> {
  return asRecord(await apiCall(ctx, method, path, body, waits))
}

/** The typed v2 error for a refused loopback call. */
export function typedApiError(err: McpApiError): V2ToolError {
  const data = asRecord(err.data)
  // A spent limit refused it: the app's own sentence, and the limit itself so the caller can offer to raise it.
  const budget = budgetRefusalOf(err)
  if (budget) return new V2ToolError('budget_exceeded', typeof data.detail === 'string' && data.detail ? data.detail : err.message, { retryable: false, budget })
  // The reasons (`details`) and what to do (`action`) are the part a caller can act on: never dropped.
  const head = [data.error, data.detail].filter((part): part is string => typeof part === 'string' && part.length > 0).join(': ')
  const reasons = Array.isArray(data.details) ? data.details.filter((item): item is string => typeof item === 'string' && item.length > 0).slice(0, 10) : []
  const action = typeof data.action === 'string' && data.action ? [data.action] : []
  const text = [head, ...reasons, ...action].filter(Boolean).join(' ').slice(0, 2000) || err.message
  const typed = new V2ToolError(codeForStatus(err.status, err.code), text, {
    ...(err.status >= 500 ? { retryable: true } : {}),
    // For a screen, that words the refusal by itself and asks what it needs.
    ...(typeof data.error === 'string' && /^[a-z0-9_-]+$/i.test(data.error) ? { backendCode: data.error } : {}),
    ...(reasons.length ? { details: reasons } : {}), ...(data.needs && typeof data.needs === 'object' ? { needs: data.needs } : {}),
  })
  // The route's own answer stays reachable: the registry words the refusals that name another computer from it.
  typed.cause = err
  return typed
}

/** Which refusal of the route an error is: its code, or nothing when it is not one. */
export const refusalCode = (error: unknown): string => error instanceof V2ToolError && error.cause instanceof McpApiError ? String(asRecord(error.cause.data).error ?? '') : ''

export async function api(ctx: McpToolContext, method: LoopbackMethod, path: string, body?: unknown, waits?: Waits): Promise<Row> {
  try {
    return await apiRow(ctx, method, path, body, waits)
  } catch (err) {
    throw err instanceof McpApiError ? typedApiError(err) : err
  }
}

