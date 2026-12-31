// A provider's service, or the network to it, failing for a moment: nothing about
// the work is wrong and the same turn or step can run again once it is back.
//
// Mirror of Core's `src/shared/provider-outage.ts` (contract 5.17, an unreachable
// API since 5.25). Desktop keeps its own copy for Cores that predate it: a Core
// before 5.25 sends no `turn.completed.failure` and classifies a run whose CLI
// could not reach its API as `crash`. Every provider (Claude, Codex, Gemini,
// Kimi, OpenAI-compatible engines) words it differently; the rule is the same.
//
// Only a provider CLI's own failure sentence is read, never verification or tool
// output. Network codes such as ENOTFOUND or ECONNREFUSED therefore count only
// inside the CLI's API error wording ("API Error: … ENOTFOUND", "Can't reach the
// API server"): the same codes from a local test server or a package registry are
// the work's own failures.

/** The service answered with an error: a 5xx, an overloaded API, account routing discovery. */
const SERVICE_ERROR = String.raw`\bworkspace routing discovery (?:failed|timed out|cancelled)\b|\bexceeded retry limit, last status: 5\d\d\b|\b(?:500 Internal Server Error|502 Bad Gateway|503 Service Unavailable|504 Gateway Time-?out)\b|\boverloaded_error\b|\bAPI Error: 5\d\d\b`

/** The API could not be reached or the connection to it dropped. */
const NETWORK_ERROR = String.raw`\bCan(?:no|['’])t reach the API server\b|\bAPI ?Error\b:?[^\n]{0,200}?(?:\bCan(?:no|['’])t reach the API server\b|\bConnection error\b|\bRequest timed out\b|\bfetch failed\b|\b(?:ENOTFOUND|ECONNREFUSED|EHOSTUNREACH|ENETUNREACH|ENETDOWN|EAI_AGAIN|ETIMEDOUT|ECONNRESET)\b)|\bAPI(?:Connection|Timeout)Error\b|\bstream disconnected before completion\b|\berror sending request for url\b|\bConnection (?:reset|closed) by (?:peer|remote)\b|\b(?:ECONNRESET|ETIMEDOUT|EAI_AGAIN)\b`

/** Any provider outage, in the provider CLI's own failure sentence (Core's PROVIDER_UNAVAILABLE_TEXT). */
const PROVIDER_UNAVAILABLE = new RegExp(`${NETWORK_ERROR}|${SERVICE_ERROR}`, 'i')
const PROVIDER_NETWORK = new RegExp(NETWORK_ERROR, 'i')

interface ProviderOutage {
  /** True when the API could not be reached or the connection dropped, false when the service answered with an error. */
  network: boolean
}

/** The outage a provider CLI's failure sentence reports, or null when it reports something else. */
export function providerOutageOf(message: string | null | undefined): ProviderOutage | null {
  if (!message || !PROVIDER_UNAVAILABLE.test(message)) return null
  return { network: PROVIDER_NETWORK.test(message) }
}

/** Core's typed turn failure: an outage since contract 5.25, more kinds since 6.1 (`agent-sessions/domain/protocol.ts`). */
interface TypedFailure {
  kind: string
  network: boolean
}

/** Read Core's typed failure, tolerating anything a Core may add. */
export function parseTurnFailure(value: unknown): TypedFailure | null {
  if (!value || typeof value !== 'object') return null
  const { kind, network } = value as Record<string, unknown>
  return typeof kind === 'string' && kind ? { kind, network: network === true } : null
}

/**
 * Whether a failed mission turn ended because its provider could not be reached:
 * Core's typed failure when it sends one, else the same rule on the error.
 */
export function isProviderNetworkFailure(failure: unknown, error: string | null | undefined): boolean {
  const typed = parseTurnFailure(failure)
  if (typed) return typed.kind === 'provider_unavailable' && typed.network
  return providerOutageOf(error)?.network === true
}
