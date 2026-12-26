import { createHash, randomBytes } from 'crypto'
import { isAgentTurnMode, type AgentTurnMode } from '../modules/missions/runtime/agent-tier'

const DEFAULT_TTL_MS = 6 * 60 * 60 * 1000
const MAX_TTL_MS = DEFAULT_TTL_MS
const CONVERSATION_ID_RE = /^[A-Za-z0-9][A-Za-z0-9_-]{0,63}$/

interface AgentCapabilityContext {
  conversationId: string
  projectId: string | null
  /** `alone`: a build turn of a Spec built alone (no destructive action); `live`: every other mission turn. */
  mode: AgentTurnMode
  expiresAt: number
}

interface StoredCapability extends AgentCapabilityContext {
  stopped?: true
  /** Aborted when what was asked for with it is no longer to be done: its turn was stopped, or it was revoked or expired. */
  over: AbortController
}

const capabilities = new Map<string, StoredCapability>()
const revocationListeners = new Map<string, Set<() => void>>()

function removeCapability(hash: string): void {
  const capability = capabilities.get(hash)
  capabilities.delete(hash)
  capability?.over.abort()
  const listeners = revocationListeners.get(hash)
  revocationListeners.delete(hash)
  for (const listener of listeners ?? []) {
    try { listener() } catch { /* one session must not prevent revoking others */ }
  }
}

function tokenHash(token: string): string {
  return createHash('sha256').update(token).digest('hex')
}

function pruneExpired(now = Date.now()): void {
  for (const [hash, capability] of capabilities) {
    if (capability.expiresAt <= now) removeCapability(hash)
  }
}

function headerToken(value: string | string[] | undefined): string | null {
  const raw = Array.isArray(value) ? undefined : value
  if (typeof raw !== 'string') return null
  const token = raw.trim()
  return token.length >= 32 && token.length <= 256 ? token : null
}

/**
 * Mint an in-memory, per-turn capability. Only the hash is retained server-side;
 * callers must revoke the returned secret when the owning AI process settles.
 */
export function mintAgentCapability(input: {
  conversationId: string
  projectId?: string | null
  mode: AgentTurnMode
  ttlMs?: number
}): string {
  if (!CONVERSATION_ID_RE.test(input.conversationId)) {
    throw new Error(`unsafe agent conversation id: ${input.conversationId}`)
  }
  if (!isAgentTurnMode(input.mode)) {
    throw new Error('Invalid agent turn mode')
  }
  const ttl = Number.isFinite(input.ttlMs) && (input.ttlMs as number) > 0
    ? Math.min(Math.trunc(input.ttlMs as number), MAX_TTL_MS)
    : DEFAULT_TTL_MS
  const now = Date.now()
  pruneExpired(now)
  const token = randomBytes(32).toString('base64url')
  capabilities.set(tokenHash(token), {
    conversationId: input.conversationId,
    projectId: input.projectId?.trim() || null,
    mode: input.mode,
    expiresAt: now + ttl,
    over: new AbortController(),
  })
  return token
}

/** Resolve only capabilities minted by this process and still inside their TTL. `stopped`: also one whose turn was stopped. */
export function verifyAgentCapability(
  value: string | string[] | undefined,
  { stopped = false }: { stopped?: boolean } = {},
): AgentCapabilityContext | null {
  const token = headerToken(value)
  if (!token) return null
  const now = Date.now()
  pruneExpired(now)
  const found = capabilities.get(tokenHash(token))
  if (!found || found.expiresAt <= now || (found.stopped && !stopped)) return null
  const { conversationId, projectId, mode, expiresAt } = found
  return { conversationId, projectId, mode, expiresAt }
}

/** The signal of a call made with it: it ends when the caller leaves, and when the turn it was made in is over. */
export function agentCallSignal(token: string | string[] | undefined, call: AbortSignal | undefined): AbortSignal | undefined {
  const over = capabilities.get(tokenHash(headerToken(token) ?? ''))?.over.signal
  return over && call ? AbortSignal.any([call, over]) : call ?? over
}

/**
 * The turn was stopped, and the program it was given to stays for the next ones: nothing more is done with this
 * capability, and what is being done ends, but it still connects and reads which tools there are. A program that is
 * refused while it starts takes the server for broken, and would have no tools in any of its turns.
 */
export function stopAgentCapability(token: string): void {
  const found = capabilities.get(tokenHash(token.trim()))
  if (!found) return
  found.stopped = true
  found.over.abort()
}

/** Revoke a turn capability immediately; safe to call more than once. */
export function revokeAgentCapability(token: string | null | undefined): void {
  if (!token) return
  removeCapability(tokenHash(token.trim()))
}

/** Close transports immediately when their owning turn settles. */
export function onAgentCapabilityRevoked(token: string, listener: () => void): () => void {
  const hash = tokenHash(token.trim())
  if (!verifyAgentCapability(token, { stopped: true })) { listener(); return () => {} }
  const listeners = revocationListeners.get(hash) ?? new Set<() => void>()
  listeners.add(listener)
  revocationListeners.set(hash, listeners)
  return () => {
    listeners.delete(listener)
    if (listeners.size === 0) revocationListeners.delete(hash)
  }
}

/** Test seam: capabilities are process-local and must never bleed between cases. */
export function _resetAgentCapabilitiesForTest(): void {
  for (const hash of capabilities.keys()) removeCapability(hash)
}
