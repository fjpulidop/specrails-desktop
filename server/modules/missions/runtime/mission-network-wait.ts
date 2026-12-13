/**
 * Waiting for the network. A mission turn the provider CLI ended because it could
 * not reach its API (Core `turn.completed.failure` `{kind: provider_unavailable,
 * network: true}`, contract 5.25, or the same rule on the CLI's words for older
 * Cores, `server/provider-outage.ts`) is not over: nothing about the work is wrong.
 * The mission waits for the provider instead. It probes the provider's API with a
 * backoff, holds the person's queued messages (a turn now would fail the same way),
 * and when the API answers again it continues with a short automatic note.
 *
 * Autonomy decides who continues:
 * - `auto`: an autonomous mission (permission level 3, autonomy `autoContinue` on)
 *   continues by itself, as it does after a background limit. A resume that fails
 *   on the network again keeps waiting within the same window.
 * - `retry_once`: any other mission shows "Connection lost · Retry" and retries the
 *   interrupted turn once when the network is back. That turn is work the person
 *   already asked for (their message, or the turn that was running), so one retry
 *   adds nothing they did not approve; a second loss is theirs to retry.
 * - `manual`: the window ran out (30 min), the one retry was spent, or the person
 *   paused it: nothing continues until the person retries or cancels.
 *
 * Resumes are not automatic continuations: they do not count toward
 * `maxAutoContinuesPerDay`. That cap bounds how far an autonomous mission extends
 * its work on its own after a limit; a resume re-runs the interrupted turn, adds no
 * work, and an outage outside the mission must not spend the day's continuations.
 * The window bounds it instead.
 *
 * Stored in desktop_settings (no migration): `mission_network_wait:<id>` survives a
 * restart, so a wait that outlives the app still resumes.
 */
import dns from 'node:dns'
import net from 'node:net'
import type { DbInstance } from '../../../db'
import { getDesktopSetting, setDesktopSetting } from '../../../desktop-db'

export type NetworkWaitMode = 'auto' | 'retry_once' | 'manual'

export interface NetworkWaitState {
  /** One outage: the id of its history row and of each resume turn. */
  key: string
  /** When the first turn of this outage failed. */
  since: string
  /** The window ends here; then the mission stops waiting (`manual`). */
  deadline: string
  provider: string
  /** The provider CLI's words, clipped. */
  reason: string
  mode: NetworkWaitMode
  /** The person paused the wait: no probing, no resume until they act. */
  paused: boolean
  /** Probes made since the turn failed. */
  probes: number
  /** When the next probe runs (null: none scheduled). */
  nextProbeAt: string | null
  /** Automatic resumes already made in this outage. */
  resumes: number
  /** The person's message of the interrupted turn (null: the agent's own turn or an automatic one). */
  message: string | null
}

/** How long a mission waits for the provider before it stops and asks the person. */
export const NETWORK_WAIT_WINDOW_MS = 30 * 60_000
/** Probe delays: quick at first (most cuts are short), then once a minute. */
export const NETWORK_PROBE_BACKOFF_MS: readonly number[] = Object.freeze([5_000, 10_000, 20_000, 40_000, 60_000])
/** With no API to probe (an unknown provider), a resume is simply tried after this long. */
export const NETWORK_BLIND_RETRY_MS = 60_000
/** A probe that takes longer than this counts as unreachable. */
export const NETWORK_PROBE_TIMEOUT_MS = 5_000

export const MISSION_NETWORK_WAIT_KIND = 'mission-network-wait'

const key = (conversationId: string) => `mission_network_wait:${conversationId}`

export function nextProbeDelay(probes: number): number {
  return NETWORK_PROBE_BACKOFF_MS[Math.min(probes, NETWORK_PROBE_BACKOFF_MS.length - 1)]!
}

/** Who continues after the outage (see the module comment). Pure. */
export function networkWaitMode(input: { tierLevel: number; autoContinue: boolean }): NetworkWaitMode {
  return input.tierLevel === 3 && input.autoContinue ? 'auto' : 'retry_once'
}

/**
 * The wait a network failure opens, continuing an outage that is still open (a
 * resume that failed the same way keeps its window and its count) or starting one.
 */
export function openNetworkWait(input: {
  previous: NetworkWaitState | null
  now: number
  provider: string
  reason: string
  mode: NetworkWaitMode
  message: string | null
  newKey: string
}): NetworkWaitState {
  const previous = input.previous && Date.parse(input.previous.deadline) > input.now ? input.previous : null
  const reason = input.reason.replace(/\s+/g, ' ').trim().slice(0, 300)
  if (previous) {
    // The one retry of a mission that is not autonomous is spent: the person decides now.
    const mode: NetworkWaitMode = previous.mode === 'auto' && input.mode === 'auto' ? 'auto' : previous.resumes > 0 ? 'manual' : input.mode
    return { ...previous, reason, mode, paused: false, probes: 0, nextProbeAt: mode === 'manual' ? null : new Date(input.now + nextProbeDelay(0)).toISOString(), message: input.message ?? previous.message }
  }
  return {
    key: input.newKey,
    since: new Date(input.now).toISOString(),
    deadline: new Date(input.now + NETWORK_WAIT_WINDOW_MS).toISOString(),
    provider: input.provider,
    reason,
    mode: input.mode,
    paused: false,
    probes: 0,
    nextProbeAt: new Date(input.now + nextProbeDelay(0)).toISOString(),
    resumes: 0,
    message: input.message,
  }
}

/** The automatic note a resume sends (an automatic briefing, never the person's speech). */
export function networkResumeNote(state: Pick<NetworkWaitState, 'since' | 'provider' | 'reason' | 'message'>, at: string): string {
  const asked = state.message
    ? ` The person's message that turn was answering: «${state.message.length > 2_000 ? `${state.message.slice(0, 2_000)}…` : state.message}».`
    : ''
  return `[Specrails] Your turn stopped at ${state.since} because ${state.provider} could not be reached (${state.reason}). The connection is back (${at}).${asked} ` +
    'Before repeating anything, check what you already did in that turn (files, commits, running processes): it may have completed part of the work. Then continue from where you stopped. ' +
    'If what you were doing no longer applies, say why and stop.'
}

export function readNetworkWait(db: DbInstance, conversationId: string): NetworkWaitState | null {
  const raw = getDesktopSetting(db, key(conversationId))
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as NetworkWaitState
    return typeof value?.key === 'string' && typeof value.since === 'string' && typeof value.deadline === 'string' ? value : null
  } catch { return null }
}

/** Every stored wait (startup: a wait that outlived the app still resumes). */
export function listNetworkWaits(db: DbInstance): Array<{ conversationId: string; state: NetworkWaitState }> {
  const rows = db.prepare("SELECT key FROM desktop_settings WHERE key LIKE 'mission_network_wait:%'").all() as Array<{ key: string }>
  return rows.flatMap(({ key: name }) => {
    const conversationId = name.slice('mission_network_wait:'.length)
    const state = readNetworkWait(db, conversationId)
    return state ? [{ conversationId, state }] : []
  })
}

export function writeNetworkWait(db: DbInstance, conversationId: string, state: NetworkWaitState | null): void {
  if (state) setDesktopSetting(db, key(conversationId), JSON.stringify(state))
  else db.prepare('DELETE FROM desktop_settings WHERE key = ?').run(key(conversationId))
}

export type ProbeResult = 'up' | 'down' | 'unknown'

/**
 * Whether the provider's API answers at the network level: its host resolves and
 * a TCP connection opens (nothing is sent, no credentials). `unknown` when there is
 * no API to probe.
 */
export async function probeProviderApi(origin: string | null, timeoutMs = NETWORK_PROBE_TIMEOUT_MS): Promise<ProbeResult> {
  if (!origin) return 'unknown'
  let url: URL
  try { url = new URL(origin) } catch { return 'unknown' }
  const port = Number(url.port) || (url.protocol === 'http:' ? 80 : 443)
  const host = url.hostname.replace(/^\[|\]$/g, '')
  try {
    const { address } = await withTimeout(dns.promises.lookup(host), timeoutMs)
    await withTimeout(new Promise<void>((resolve, reject) => {
      const socket = net.connect({ host: address, port })
      socket.once('connect', () => { socket.destroy(); resolve() })
      socket.once('error', (error) => { socket.destroy(); reject(error) })
      socket.setTimeout(timeoutMs, () => { socket.destroy(); reject(new Error('timeout')) })
    }), timeoutMs)
    return 'up'
  } catch { return 'down' }
}

function withTimeout<T>(promise: Promise<T>, ms: number): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    promise,
    new Promise<T>((_, reject) => { timer = setTimeout(() => reject(new Error('timeout')), ms); timer.unref?.() }),
  ]).finally(() => { if (timer) clearTimeout(timer) })
}

/** What the mission route, the MCP state and the card show. */
export interface NetworkWaitView {
  key: string
  since: string
  deadline: string
  provider: string
  reason: string
  mode: NetworkWaitMode
  paused: boolean
  nextProbeAt: string | null
  probes: number
  resumes: number
  /** Messages the person sent meanwhile, held until the mission continues. */
  queued: number
}

export function networkWaitView(state: NetworkWaitState, queued: number): NetworkWaitView {
  const { message: _message, ...view } = state
  return { ...view, queued }
}
