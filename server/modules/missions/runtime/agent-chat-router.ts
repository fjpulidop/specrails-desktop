import fs from 'fs'
import { normalizeAppLanguage } from './agent-operator-prompt'
import { listSubagents, pageSubagentEvents } from './agent-session-store'
import { missionCost } from '../../accounting/runtime/mission-cost'
import { missionUsage } from '../../accounting/runtime/mission-usage'
import { costBackfillFor } from '../../accounting/runtime/cost-backfill'
import { missionCostRebuildHooks } from './mission-session-projector'
import multer from 'multer'
import { Router, type Request, type Response, type NextFunction } from 'express'
import type { DbInstance } from '../../../db'
import { SessionRebuildBusyError, type AgentChatManager, type AgentContextReference } from './agent-chat-manager'
import {
  getAdapter,
  isModelAvailableForAdapter,
  reasoningEffortsForModel,
} from '../../../providers'
import { defaultMachineProvider } from '../../../provider-selection'
import { isCodeExplorerEnabled } from '../../../feature-flags'
import { callerOf } from '../../../caller'
import { attachmentManager } from '../../../attachment-manager'
import {
  archiveAgentConversation,
  unarchiveAgentConversation,
  setAgentConversationFavorite,
  listFavoriteAgentConversationIds,
  createAgentConversation,
  copyAgentHistory,
  listAgentConversations,
  getAgentConversation,
  getAgentMessage,
  updateAgentConversation,
  deleteAgentConversation,
  softDeleteAgentConversation,
  restoreAgentConversation,
  listDeletedAgentConversations,
  listExpiredAgentConversationIds,
  AGENT_TRASH_RETENTION_MS,
  hasSaidAfter,
  lastSaidId,
  listAgentMessages,
  addAgentMessage,
  setAgentMessageIntent,
  isAgentMessageIntentKind,
  isIntentStatusFor,
  searchMissions,
  MISSION_SEARCH_DEFAULT_LIMIT,
  MISSION_SEARCH_MAX_LIMIT,
} from '../../agents/runtime/agent-store'
import { missionLiveElsewhere } from '../../agents/runtime/mission-home'
import { killBackgroundProcessesForChat, listBackgroundProcesses, purgeBackgroundProcessHistory } from '../../../transient-children'
import { decorateAgentInputMessages, getAgentInput, AgentInputConflictError, AgentInputLimitError, type WordedBy } from './agent-input-store'
import { askSideQuestion, SideQuestionError, validateSideQuestionRequest, type SideQuestionDeps } from './mission-side-question'
import { elsewhereRefusal, missionElsewhereGate } from './mission-elsewhere-gate'
import { withFiles, withOpenableWork } from './turn-transcript'
import { SessionRenewalError, summaryLanguage, writeSessionSummary, type SessionSummaryDeps } from './mission-session-summary'
import { missionPlanView } from './mission-plan'
import { normalizePlanReminderPatch } from './mission-plan-reminder'
import { createMissionFileSearch, missionFileRoots } from './mission-file-search'
import { getProject } from '../../../desktop-db'
import { getProjectRepositories } from '../../../project-repositories'

// ─── Agent chat REST surface (/api/agent) ─────────────────────────────────────
//
// App-level (NOT per-project) routes for the global agent chat. Gated by
// SPECRAILS_AGENT_CHAT (default on, opt-out). Conversations are app-global; a
// `send` is fire-and-forget (202) — the turn streams over the `agent_*` WS events.

interface AgentRouterDeps {
  manager: AgentChatManager
  desktopDb: DbInstance
  /** A mission is being deleted, for now or for good: what still runs for it elsewhere (its terminals) ends too. */
  onStopped?: (conversationId: string) => void
  /** Best-effort cleanup in open projects; closed projects sweep on their next open. */
  onPermanentlyDeleted?: (conversationId: string) => void
  /** Test seam for "Ask about this" (defaults to the shared one-shot generator). */
  sideQuestion?: Pick<SideQuestionDeps, 'createGenerator' | 'cwd'>
  /** Test seam for "Start fresh with a summary" (defaults to the shared one-shot generator). */
  sessionSummary?: Pick<SessionSummaryDeps, 'createGenerator' | 'cwd'>
  /** Test seam for `@file` (defaults to the code explorer's bounded listing). */
  fileSearch?: ReturnType<typeof createMissionFileSearch>
  /** A picture of a message that is on another computer of the person. `why`: one word for why it cannot be seen. */
  pictureElsewhere?: (projectId: string, conversationId: string, which: { message: string; name: string; nth: number }, size: 'small' | 'large') => Promise<{ type: string; content: Uint8Array } | { why: string }>
  /** Somebody wrote in a conversation (the app, the phone or their own MCP client), as opposed to a turn Specrails started itself. Never a reason to fail the send. */
  onPersonMessage?: (conversationId: string) => void
  /** When the person last decided, by another way than writing here, what its agent may have asked them (ISO). */
  answeredAt?: (conversationId: string) => string | undefined
}

/** A message without a `deliveryMode` reaches the turn that is running in it, at its next step, instead of waiting for the next turn. */
export const takesWhatIsAdded = (mission: { pinned_project_id?: string | null }): boolean => !!mission.pinned_project_id

export function isAgentChatEnabled(): boolean {
  return process.env.SPECRAILS_AGENT_CHAT !== 'false'
}

function validProvider(provider: unknown): string | null {
  if (typeof provider !== 'string' || !provider) return null
  try {
    getAdapter(provider)
    return provider
  } catch {
    return null
  }
}

const CONTEXT_KINDS = new Set(['project', 'spec', 'trace', 'conversation', 'file', 'alias', 'pr', 'action'])

function cleanContextString(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const clean = value.replace(/[\r\n"]/g, ' ').trim().slice(0, max)
  return clean || null
}

function cleanContextMetadata(value: unknown): Record<string, unknown> | undefined {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return undefined
  const clean: Record<string, unknown> = {}
  for (const [key, raw] of Object.entries(value as Record<string, unknown>).slice(0, 16)) {
    const safeKey = cleanContextString(key, 80)
    if (!safeKey) continue
    if (raw === null || typeof raw === 'number' || typeof raw === 'boolean') {
      clean[safeKey] = raw
    } else if (typeof raw === 'string') {
      const safeValue = cleanContextString(raw, 500)
      if (safeValue !== null) clean[safeKey] = safeValue
    } else if (Array.isArray(raw)) {
      clean[safeKey] = raw
        .slice(0, 16)
        .map((item) => (
          typeof item === 'string' ? cleanContextString(item, 240) :
          typeof item === 'number' || typeof item === 'boolean' || item === null ? item :
          undefined
        ))
        .filter((item) => item !== undefined)
    }
  }
  return Object.keys(clean).length ? clean : undefined
}

function sanitizeContextRefs(value: unknown): AgentContextReference[] {
  if (!Array.isArray(value)) return []
  const refs: AgentContextReference[] = []
  for (const raw of value.slice(0, 16)) {
    if (!raw || typeof raw !== 'object') continue
    const row = raw as Record<string, unknown>
    const kind = cleanContextString(row.kind, 40)
    const id = cleanContextString(row.id, 160)
    const label = cleanContextString(row.label, 220)
    const token = cleanContextString(row.token, 120)
    if (!kind || !CONTEXT_KINDS.has(kind) || !id || !label || !token) continue
    const scopeRaw = row.scope && typeof row.scope === 'object' ? row.scope as Record<string, unknown> : null
    const projectId = cleanContextString(scopeRaw?.projectId, 160)
    const projectName = cleanContextString(scopeRaw?.projectName, 180)
    const repositoryId = cleanContextString(scopeRaw?.repositoryId, 160)
    const repositoryName = cleanContextString(scopeRaw?.repositoryName, 180)
    const status = cleanContextString(row.status, 80)
    refs.push({
      kind,
      id,
      label,
      token,
      scope: projectId || projectName || repositoryId || repositoryName ? { projectId, projectName, repositoryId, repositoryName } : undefined,
      status,
      metadata: cleanContextMetadata(row.metadata),
    })
  }
  return refs
}

const attachmentUpload = multer({
  // A browser sends the name of a file in UTF-8.
  defParamCharset: 'utf8',
  storage: multer.memoryStorage(),
  limits: { fileSize: 25 * 1024 * 1024 },
})

/** Marks the app-written invitation that opens a workspace mission (Add project ▸ Talk it through in a mission). */
const MISSION_OPENING_REF_KIND = 'mission-opening'
/** The longest that whoever stops a mission waits to be told how it ended. */
const STOP_WAIT_MAX_MS = 45_000

export function createAgentChatRouter(deps: AgentRouterDeps): Router {
  const { manager, desktopDb } = deps
  const router = Router()
  const searchMissionFiles = deps.fileSearch ?? createMissionFileSearch()

  // Feature gate: 404 the whole surface when disabled.
  router.use((_req, res, next) => {
    if (!isAgentChatEnabled()) {
      res.status(404).json({ error: 'Agent chat is disabled' })
      return
    }
    next()
  })
  // What another of the person's computers has is only read here (mission-elsewhere-gate.ts).
  router.use('/conversations/:id', missionElsewhereGate(desktopDb))

  // Per-provider model catalog for the header model selector.
  router.get('/models', (req: Request, res: Response) => {
    const provider = validProvider(req.query.provider) ?? defaultMachineProvider()
    const adapter = getAdapter(provider)
    const requestedModel = isModelAvailableForAdapter(adapter, req.query.model)
      ? req.query.model
      : null
    const model = requestedModel ?? adapter.defaultModel()
    res.json({
      provider,
      model,
      models: adapter.modelCatalog(),
      customModelAliases: adapter.capabilities.customModelAliases === true,
      // The composer gates the image affordance on this (design D22: capability,
      // never provider id — gemini stays false until live-verified).
      supportsImageInput: adapter.capabilities.supportsImageInput === true,
      // Per-provider reasoning-effort tiers (ascending). Empty ⇒ no selector
      // (gemini has no per-spawn knob).
      efforts: reasoningEffortsForModel(adapter, model),
    })
  })

  /** Validate a requested effort against the effective model's exact catalog. */
  const validEffort = (
    provider: string,
    model: string,
    value: unknown,
  ): string | null | undefined => {
    if (value === null) return null
    if (typeof value !== 'string') return undefined
    const efforts = reasoningEffortsForModel(getAdapter(provider), model)
    return (efforts as readonly string[]).includes(value) ? value : undefined
  }

  // Favorite missions: one list for every window, the companion and the MCP.
  router.get('/favorites', (_req: Request, res: Response) => {
    res.json({ conversationIds: listFavoriteAgentConversationIds(desktopDb) })
  })

  router.get('/conversations', (req: Request, res: Response) => {
    const archiveScope = req.query.archiveScope ?? 'active'
    if (archiveScope !== 'active' && archiveScope !== 'archived' && archiveScope !== 'all') {
      res.status(400).json({ error: 'archiveScope must be active, archived or all' })
      return
    }
    res.json({ conversations: listAgentConversations(desktopDb, { archiveScope }) })
  })

  router.post('/conversations/:id/archive', (req: Request, res: Response) => {
    const id = String(req.params.id)
    const conversation = getAgentConversation(desktopDb, id)
    if (!conversation || conversation.deleted_at) {
      res.status(404).json({ error: 'Unknown conversation' })
      return
    }
    if (conversation.archivedAt) { res.json({ conversation }); return }
    const session = manager.sessionState(id)
    const liveSession = session && (session.residentPhase !== 'idle' || session.liveSubagents > 0)
    const liveProcess = listBackgroundProcesses({ chatId: id }).some((process) => process.status === 'starting' || process.status === 'running')
    if (manager.isBusy(id) || liveSession || liveProcess || missionLiveElsewhere(id)) {
      res.status(409).json({ error: 'This mission is live. Wait for its work to finish before archiving.', code: 'MISSION_LIVE' })
      return
    }
    res.json({ conversation: archiveAgentConversation(desktopDb, id) })
  })

  router.post('/conversations/:id/unarchive', (req: Request, res: Response) => {
    const conversation = unarchiveAgentConversation(desktopDb, String(req.params.id))
    if (!conversation) { res.status(404).json({ error: 'Unknown conversation' }); return }
    res.json({ conversation })
  })

  // Mission search (search-missions-in-palette): title + user/assistant content,
  // one row per conversation, title hits first. Blank `q` is a client bug → 400.
  router.get('/search', async (req: Request, res: Response) => {
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : ''
    if (!q) {
      res.status(400).json({ error: 'q is required' })
      return
    }
    const rawLimit = Number(req.query.limit)
    const limit = Number.isFinite(rawLimit) && rawLimit > 0
      ? Math.min(MISSION_SEARCH_MAX_LIMIT, Math.floor(rawLimit))
      : MISSION_SEARCH_DEFAULT_LIMIT
    const abort = new AbortController()
    res.on('close', () => { if (!res.writableEnded) abort.abort() })
    res.json({ results: await searchMissions(desktopDb, q, limit, abort.signal) })
  })

  router.get('/active-turns', (_req: Request, res: Response) => {
    res.json(manager.activeTurns())
  })

  router.post('/conversations', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>
    // No explicit provider ⇒ the machine's primary (a local-only machine lands
    // on its local engine, never on an uninstalled claude).
    let provider = defaultMachineProvider()
    if (body.provider !== undefined) {
      const v = validProvider(body.provider)
      if (!v) {
        res.status(400).json({ error: 'Unknown or unavailable provider' })
        return
      }
      provider = v
    }
    const adapter = getAdapter(provider)
    const requestedModel = body.model == null ? null : body.model
    if (requestedModel !== null && !isModelAvailableForAdapter(adapter, requestedModel)) {
      res.status(400).json({ error: 'Model not available for this provider' })
      return
    }
    const effectiveModel = requestedModel ?? adapter.defaultModel()
    const conversation = createAgentConversation(desktopDb, {
      provider,
      model: requestedModel,
      pinnedProjectId: typeof body.pinnedProjectId === 'string' ? body.pinnedProjectId : null,
      // Off-catalog values fall back to null (= no provider-specific override).
      reasoningEffort: validEffort(provider, effectiveModel, body.reasoningEffort) ?? null,
      // Created by an external MCP client: Desktop marks it (the person did not make it here).
      ...(typeof body.title === 'string' && body.title.trim() ? { title: body.title.trim().slice(0, 200) } : {}),
      ...(body.origin === 'mcp' ? { origin: { kind: 'mcp' as const, client: typeof body.originClient === 'string' ? body.originClient : null } } : {}),
    })
    // "Talk it through in a mission" (Add project): the mission opens with the agent's invitation, written by
    // the app in the person's language. Only this one kind is accepted, and it is plain text.
    const opening = body.opening as { kind?: unknown; text?: unknown } | undefined
    if (opening && opening.kind === 'workspace' && typeof opening.text === 'string' && opening.text.trim() && opening.text.length <= 1000) {
      addAgentMessage(desktopDb, {
        conversationId: conversation.id, role: 'assistant', content: opening.text.trim(),
        // The app draws this row as its welcome card (MissionOpeningCard); the agent and MCP read the plain text.
        contextRefs: [{ kind: MISSION_OPENING_REF_KIND, id: 'workspace', label: '', token: '' }],
      })
    }
    manager.notifyConversationCreated(conversation.id)
    res.status(201).json({ conversation })
  })

  // A selection always names its source and final committed message. Snapshot
  // synchronously: later stream commits and pending inputs cannot enter the fork.
  router.post('/conversations/:id/branch', (req: Request, res: Response) => {
    const source = getAgentConversation(desktopDb, String(req.params.id))
    if (!source || source.deleted_at) { res.status(404).json({ error: 'Unknown conversation' }); return }
    const { mode, throughMessageId } = req.body ?? {}
    if ((mode !== 'empty' && mode !== 'fork') || typeof throughMessageId !== 'string' || !throughMessageId) {
      res.status(400).json({ error: 'mode and throughMessageId are required' }); return
    }
    const messages = decorateAgentInputMessages(desktopDb, listAgentMessages(desktopDb, source.id))
    const end = messages.findIndex(message => message.id === throughMessageId)
    if (end < 0) { res.status(404).json({ error: 'Unknown source message' }); return }
    const history = mode === 'fork' ? messages.slice(0, end + 1) : []
    let createdId: string | null = null
    let conversation: ReturnType<typeof createAgentConversation>
    try {
      conversation = desktopDb.transaction(() => {
        const created = createAgentConversation(desktopDb, {
          provider: source.provider, model: source.model, pinnedProjectId: source.pinned_project_id,
          reasoningEffort: source.reasoning_effort,
          ...(mode === 'fork' ? { forkSource: { conversationId: source.id, messageId: throughMessageId, title: source.title } } : {}),
        })
        createdId = created.id
        attachmentManager.copyAgentAttachments(source.id, created.id, history.flatMap(message => message.attachment_ids))
        copyAgentHistory(desktopDb, created.id, history)
        return created
      })()
    } catch (error) {
      if (createdId) void attachmentManager.deleteAllAgent(createdId).catch(cleanupError => console.error('[agent-chat] branch cleanup failed:', cleanupError))
      console.error('[agent-chat] branch snapshot failed:', error)
      res.status(409).json({ error: 'Could not copy the selected history and attachments. The source mission is unchanged.', code: 'BRANCH_SNAPSHOT_FAILED' })
      return
    }
    manager.notifyConversationCreated(conversation.id)
    res.status(201).json({ conversation })
  })

  // "Ask about this": a one-turn, no-tool side question about selected text.
  // Reads the mission's history up to the selection; never writes a message,
  // never touches the provider session. Nothing about the side thread is stored.
  router.post('/conversations/:id/side-questions', async (req: Request, res: Response) => {
    const parsed = validateSideQuestionRequest(req.body)
    if (!parsed.ok) { res.status(400).json({ error: parsed.error }); return }
    const abort = new AbortController()
    res.on('close', () => { if (!res.writableEnded) abort.abort() })
    try {
      const answer = await askSideQuestion({
        desktopDb,
        currentState: (conversationId) => manager.intentStateNote(conversationId),
        ...deps.sideQuestion,
        onRecorded: (projectId) => { if (projectId) manager.notifySpendingInvalidated?.(projectId) },
      }, String(req.params.id), parsed.value, abort.signal)
      res.json(answer)
    } catch (error) {
      if (abort.signal.aborted) return
      if (error instanceof SideQuestionError) { res.status(error.status).json({ error: error.message }); return }
      // The provider's own message (unsupported model, usage limit) is the useful one.
      const message = error instanceof Error && error.message ? error.message.slice(0, 1000) : 'Side question failed'
      res.status(502).json({ error: message, code: 'SIDE_QUESTION_FAILED' })
    }
  })

  // "Start fresh with a summary": write a summary of the mission so far, store
  // it as the transcript marker, and let the next turn open a new provider
  // session seeded with it. Refused while a turn runs. In Intent the Intent's
  // own session is renewed from its handoff (session-renewal.ts), same worktree.
  router.post('/conversations/:id/session/renew', async (req: Request, res: Response) => {
    const id = String(req.params.id)
    const renewal = manager.sessionRenewal?.() ?? null
    if (renewal && manager.isFlowActive(id)) {
      if (manager.isBusy(id)) { res.status(409).json({ error: 'Wait for the current turn to finish before starting a new session.', code: 'MISSION_BUSY' }); return }
      const outcome = await renewal.renew(id, { reason: 'manual', continueAfter: false, language: summaryLanguage(req.body?.language) })
      if (outcome.status === 'renewed') {
        const message = getAgentMessage(desktopDb, outcome.messageId)
        let row: unknown = null
        try { row = message ? JSON.parse(message.content) : null } catch { row = null }
        res.json({ messageId: outcome.messageId, summary: row, fromSession: outcome.fromSession, toSession: outcome.toSession })
        return
      }
      const code = outcome.status === 'failed' ? outcome.code : 'RENEWAL_UNAVAILABLE'
      // The provider's own message (unsupported model, usage limit) for a failed summary; the server's code otherwise.
      const status = code === 'NOT_FOUND' ? 404 : code === 'SHUTTING_DOWN' ? 503 : code === 'SESSION_SUMMARY_FAILED' ? 502 : 409
      res.status(status).json({ error: outcome.status === 'failed' ? outcome.error : 'Nothing to renew.', code })
      return
    }
    try {
      const { messageId, row } = await manager.renewSessionWithSummary(id, (conversation, signal) => writeSessionSummary({
        desktopDb,
        ...deps.sessionSummary,
        onRecorded: (projectId) => { if (projectId) manager.notifySpendingInvalidated?.(projectId) },
      }, conversation, signal, summaryLanguage(req.body?.language)))
      res.json({ messageId, summary: row })
    } catch (error) {
      if (error instanceof SessionRenewalError) { res.status(error.status).json({ error: error.message, code: error.code }); return }
      // The provider's own message (unsupported model, usage limit) is the useful one.
      const message = error instanceof Error && error.message ? error.message.slice(0, 1000) : 'The summary could not be written'
      res.status(502).json({ error: message, code: 'SESSION_SUMMARY_FAILED' })
    }
  })

  // Automatic session renewal (session-renewal.ts): the session's context, generation and
  // what a pending renewal waits on; POST forces one (now when safe, else at the next safe point).
  router.get('/conversations/:id/session/renewal', (req: Request, res: Response) => {
    const id = String(req.params.id)
    if (!getAgentConversation(desktopDb, id)) { res.status(404).json({ error: 'Unknown conversation' }); return }
    const renewal = manager.sessionRenewal?.() ?? null
    res.json({ renewal: renewal?.state(id) ?? null })
  })

  router.post('/conversations/:id/session/renewal', async (req: Request, res: Response) => {
    const id = String(req.params.id)
    const conversation = getAgentConversation(desktopDb, id)
    if (!conversation || conversation.deleted_at) { res.status(404).json({ error: 'Unknown conversation' }); return }
    if (conversation.archivedAt) { res.status(409).json({ error: 'Restore this archived mission before starting a new session.', code: 'MISSION_ARCHIVED' }); return }
    const renewal = manager.sessionRenewal?.() ?? null
    if (!renewal) { res.status(409).json({ error: 'Session renewal is not available here.', code: 'RENEWAL_UNAVAILABLE' }); return }
    const outcome = await renewal.force(id, { continueAfter: req.body?.continue !== false })
    if (outcome.status === 'failed') { res.status(409).json({ error: outcome.error, code: outcome.code, outcome }); return }
    res.json({ outcome, renewal: renewal.state(id) })
  })

  // "Recently deleted" missions (soft-deleted, restorable for 30 days). Registered
  // before `/conversations/:id` so `trash` is not read as a conversation id.
  router.get('/conversations/trash', (req: Request, res: Response) => {
    purgeExpired()
    const projectId = typeof req.query.projectId === 'string' && req.query.projectId ? req.query.projectId : undefined
    const items = listDeletedAgentConversations(desktopDb, projectId).map((conversation) => ({
      conversation,
      deletedAt: conversation.deleted_at ?? null,
      purgeAt: conversation.deleted_at ? new Date(Date.parse(`${conversation.deleted_at}`) + AGENT_TRASH_RETENTION_MS).toISOString() : null,
    }))
    res.json({ items, retentionDays: Math.round(AGENT_TRASH_RETENTION_MS / 86_400_000) })
  })

  // The mission's work plan (Plan pill; MCP specrails_missions get field plan).
  router.get('/conversations/:id/plan', (req: Request, res: Response) => {
    const conversation = getAgentConversation(desktopDb, String(req.params.id))
    if (!conversation || conversation.deleted_at) { res.status(404).json({ error: 'Unknown conversation' }); return }
    // The effective plan (the agent's steps with the Specrails overlay: helpers per step), and whether it is stale.
    const plan = missionPlanView(desktopDb, conversation.id)
    const nudge = typeof manager.supervisorState === 'function' ? manager.supervisorState(conversation.id).plan : null
    res.json({ plan: plan ? { ...plan, stale: nudge?.stale === true } : null })
  })

  router.get('/conversations/:id', async (req: Request, res: Response) => {
    if (typeof manager.cutTurnsRead === 'function') await manager.cutTurnsRead(String(req.params.id))
    const conversation = getAgentConversation(desktopDb, String(req.params.id))
    if (!conversation || conversation.deleted_at) {
      res.status(404).json({ error: 'Unknown conversation' })
      return
    }
    const answeredAt = deps.answeredAt?.(conversation.id)
    res.json({
      conversation,
      ...(answeredAt ? { answeredAt } : {}),
      messages: withFiles(withOpenableWork(desktopDb, decorateAgentInputMessages(desktopDb, listAgentMessages(desktopDb, conversation.id)))),
      pendingMessages: manager.pendingMessages(conversation.id),
      live: manager.conversationLive(conversation.id),
      // Every sub-agent by default (unchanged). `?subagents=recent`: the running ones and the
      // newest finished, plus `subagentsTotal` — a long mission has thousands, and the
      // in-app readers (Desktop client, MCP, Companion through MCP) need only those.
      session: manager.sessionState(conversation.id, { subagents: req.query.subagents === 'recent' ? 'recent' : 'all' }),
      // provider-quota: a continue the person scheduled at a usage-limit reset (optional manager capability).
      limitContinueAt: typeof manager.limitContinueAt === 'function' ? manager.limitContinueAt(conversation.id) : null,
      // What holds the mission's input now and the last thing the delivery supervisor healed.
      ...(typeof manager.supervisorState === 'function' ? { supervisor: manager.supervisorState(conversation.id) } : {}),
      // The plan reminder (defaults unless the mission changed them).
      ...(typeof manager.missionPlanReminder === 'function' ? { planReminder: manager.missionPlanReminder(conversation.id) } : {}),
    })
  })

  // The plan reminder of a mission (mission-plan-reminder.ts): on by default; the person
  // changes it per mission (Advanced, MCP v2). A mission never continues on its own.
  router.get('/conversations/:id/plan-reminder', (req: Request, res: Response) => {
    const conversation = getAgentConversation(desktopDb, String(req.params.id))
    if (!conversation || conversation.deleted_at) { res.status(404).json({ error: 'Unknown conversation' }); return }
    res.json({ planReminder: manager.missionPlanReminder(conversation.id) })
  })
  router.patch('/conversations/:id/plan-reminder', (req: Request, res: Response) => {
    const conversation = getAgentConversation(desktopDb, String(req.params.id))
    if (!conversation || conversation.deleted_at) { res.status(404).json({ error: 'Unknown conversation' }); return }
    const body = (req.body ?? {}) as Record<string, unknown>
    if (body.reset === true) { res.json({ planReminder: manager.setMissionPlanReminder(conversation.id, null) }); return }
    const patch = normalizePlanReminderPatch(body)
    if (Object.keys(patch).length === 0) {
      res.status(400).json({ error: 'Send planNudge (boolean), planStaleMinutes (2–240) or reset: true.', code: 'plan_reminder_invalid' })
      return
    }
    res.json({ planReminder: manager.setMissionPlanReminder(conversation.id, patch) })
  })

  // provider-quota: continue a limit-stopped mission by itself at the reset
  // (`{ at: ISO }`), or cancel that (`{ at: null }`). Offered, never automatic.
  router.get('/conversations/:id/limit-continue', (req: Request, res: Response) => {
    const conversation = getAgentConversation(desktopDb, String(req.params.id))
    if (!conversation || conversation.deleted_at) { res.status(404).json({ error: 'Unknown conversation' }); return }
    res.json({ at: manager.limitContinueAt(conversation.id) })
  })
  router.post('/conversations/:id/limit-continue', (req: Request, res: Response) => {
    const conversation = getAgentConversation(desktopDb, String(req.params.id))
    if (!conversation || conversation.deleted_at) { res.status(404).json({ error: 'Unknown conversation' }); return }
    const at = (req.body ?? {}).at
    if (at !== null && (typeof at !== 'string' || !Number.isFinite(Date.parse(at)))) { res.status(400).json({ error: 'at must be an ISO time or null' }); return }
    res.json(manager.scheduleLimitContinue(conversation.id, at))
  })

  // Waiting for the provider's network (mission-network-wait.ts): the wait as the
  // card and the MCP see it, and the person's moves on it.
  router.get('/conversations/:id/network-wait', (req: Request, res: Response) => {
    const conversation = getAgentConversation(desktopDb, String(req.params.id))
    if (!conversation || conversation.deleted_at) { res.status(404).json({ error: 'Unknown conversation' }); return }
    res.json({ wait: typeof manager.networkWait === 'function' ? manager.networkWait(conversation.id) : null })
  })
  router.post('/conversations/:id/network-wait', (req: Request, res: Response) => {
    const conversation = getAgentConversation(desktopDb, String(req.params.id))
    if (!conversation || conversation.deleted_at) { res.status(404).json({ error: 'Unknown conversation' }); return }
    const action = (req.body ?? {}).action
    if (action !== 'resume' && action !== 'pause' && action !== 'wait' && action !== 'cancel') { res.status(400).json({ error: 'action must be resume, pause, wait or cancel', code: 'INVALID_ACTION' }); return }
    if (typeof manager.controlNetworkWait !== 'function') { res.status(409).json({ error: 'This mission is not waiting for the network.', code: 'NOT_WAITING' }); return }
    const outcome = manager.controlNetworkWait(conversation.id, action)
    if (!outcome.ok) { res.status(409).json({ error: 'This mission is not waiting for the network.', code: 'NOT_WAITING' }); return }
    res.json({ wait: outcome.wait })
  })

  // ── Sub-agents of a mission's Core agent session (core-agent-sessions-host) ──
  // `@file` in the composer (and specrails_missions files): fuzzy file names in the
  // mission's working copy. Read-only; never file contents.
  router.get('/conversations/:id/files', async (req: Request, res: Response) => {
    const conversation = getAgentConversation(desktopDb, String(req.params.id))
    if (!conversation || conversation.deleted_at) { res.status(404).json({ error: 'Unknown conversation' }); return }
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : ''
    if (!q || q.length > 200 || /[\r\n]/.test(q)) { res.status(400).json({ error: 'q is required (at most 200 characters, one line)', code: 'INVALID_QUERY' }); return }
    const requested = Number.parseInt(typeof req.query.limit === 'string' ? req.query.limit : '', 10)
    const limit = Number.isFinite(requested) ? Math.min(50, Math.max(1, requested)) : 20
    if (!isCodeExplorerEnabled()) { res.json({ scope: 'unavailable', matches: [], truncated: false }); return }
    const project = conversation.pinned_project_id ? getProject(desktopDb, conversation.pinned_project_id) : undefined
    const roots = missionFileRoots(manager.intentWorktrees?.(conversation.id) ?? null, project ? getProjectRepositories(project) : [])
    if (roots.length === 0) { res.json({ scope: 'none', matches: [], truncated: false }); return }
    const found = await searchMissionFiles(roots, q, limit)
    res.json({
      scope: roots[0].worktree ? 'worktree' : 'project',
      matches: found.matches.map(({ score: _score, ...match }) => match),
      truncated: found.truncated,
      ...(found.unavailable.length ? { unavailable: found.unavailable } : {}),
    })
  })

  router.get('/conversations/:id/subagents', (req: Request, res: Response) => {
    const conversation = getAgentConversation(desktopDb, String(req.params.id))
    if (!conversation) { res.status(404).json({ error: 'Unknown conversation' }); return }
    res.json({ subagents: listSubagents(desktopDb, conversation.id), session: manager.sessionState(conversation.id) })
  })

  // Billed total, own turns vs sub-agents (estimated split), by sub-agent / plan step and the efficiency metrics.
  router.get('/conversations/:id/cost', (req: Request, res: Response) => {
    const conversation = getAgentConversation(desktopDb, String(req.params.id))
    if (!conversation) { res.status(404).json({ error: 'Unknown conversation' }); return }
    res.json(missionCost(desktopDb, conversation.id))
  })

  // Consumption by agent: tokens by kind and cost of the main agent, each Intent's agent, every sub-agent
  // and what the provider never itemized. `detail=1` lists every sub-agent; otherwise the running ones and
  // the top `limit` (default 5, at most 200) others, the rest folded into one row.
  router.get('/conversations/:id/usage', (req: Request, res: Response) => {
    const conversation = getAgentConversation(desktopDb, String(req.params.id))
    if (!conversation) { res.status(404).json({ error: 'Unknown conversation' }); return }
    const detail = req.query.detail === '1' || req.query.detail === 'true'
    const raw = Number.parseInt(String(req.query.limit ?? ''), 10)
    const limit = detail ? null : Number.isSafeInteger(raw) && raw >= 0 ? Math.min(raw, 200) : undefined
    res.json(missionUsage(desktopDb, { conversationId: conversation.id }, { limit }))
  })

  // Rebuild the attribution its turns lack from the Core journals (turns an older Desktop projected), first in line.
  // `waitMs` (≤ 30 s) waits for it; the answer is the cost view with the rebuild's progress.
  router.post('/conversations/:id/cost/rebuild', async (req: Request, res: Response) => {
    const conversation = getAgentConversation(desktopDb, String(req.params.id))
    if (!conversation) { res.status(404).json({ error: 'Unknown conversation' }); return }
    const backfill = costBackfillFor(desktopDb, missionCostRebuildHooks)
    let rebuild = backfill.request(conversation.id)
    const waitMs = Math.min(30_000, Math.max(0, Number((req.body ?? {}).waitMs ?? req.query.waitMs ?? 0) || 0))
    if (waitMs > 0 && rebuild.state !== 'idle') rebuild = (await backfill.whenSettled(conversation.id, waitMs)) ?? rebuild
    res.json({ ...missionCost(desktopDb, conversation.id), rebuild })
  })

  router.get('/conversations/:id/subagents/:subagentId/events', (req: Request, res: Response) => {
    const conversation = getAgentConversation(desktopDb, String(req.params.id))
    if (!conversation) { res.status(404).json({ error: 'Unknown conversation' }); return }
    const after = Number.parseInt(String(req.query.after ?? '0'), 10)
    const limit = Number.parseInt(String(req.query.limit ?? '200'), 10)
    if (!Number.isSafeInteger(after) || after < 0 || !Number.isSafeInteger(limit) || limit < 1 || limit > 1000) {
      res.status(400).json({ error: 'after must be ≥ 0 and limit between 1 and 1000' })
      return
    }
    res.json(pageSubagentEvents(desktopDb, conversation.id, String(req.params.subagentId), after, limit))
  })

  // The calls of one group of a turn (the `turn-work` rows of the conversation, or the one that is open).
  router.get('/conversations/:id/work/:workId', async (req: Request, res: Response) => {
    const conversation = getAgentConversation(desktopDb, String(req.params.id))
    if (!conversation || conversation.deleted_at) { res.status(404).json({ error: 'Unknown conversation' }); return }
    try {
      const calls = await manager.workCalls(conversation.id, String(req.params.workId))
      if (!calls) { res.status(404).json({ error: 'The calls of this work are not on this computer', code: 'work_not_here' }); return }
      res.json({ calls })
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Could not read the calls' })
    }
  })

  router.post('/conversations/:id/subagents/stop', async (req: Request, res: Response) => {
    const conversation = getAgentConversation(desktopDb, String(req.params.id))
    if (!conversation) { res.status(404).json({ error: 'Unknown conversation' }); return }
    const ids = (req.body as { subagentIds?: unknown } | undefined)?.subagentIds
    if (ids !== undefined && (!Array.isArray(ids) || ids.length > 500 || !ids.every((id) => typeof id === 'string' && id.length > 0 && id.length <= 200))) {
      res.status(400).json({ error: 'subagentIds must be an array of ids' })
      return
    }
    try {
      res.json({ stopped: await manager.stopSubagents(conversation.id, ids as string[] | undefined) })
    } catch (err) {
      res.status(502).json({ error: err instanceof Error ? err.message : 'Could not stop the sub-agents' })
    }
  })

  router.post('/conversations/:id/session/rebuild', async (req: Request, res: Response) => {
    const conversation = getAgentConversation(desktopDb, String(req.params.id))
    if (!conversation) { res.status(404).json({ error: 'Unknown conversation' }); return }
    try {
      const result = await manager.rebuildSessionProjection(conversation.id)
      if (!result) { res.status(409).json({ error: 'This mission does not run in a Core session' }); return }
      res.json(result)
    } catch (err) {
      if (err instanceof SessionRebuildBusyError) { res.status(409).json({ error: err.message }); return }
      res.status(502).json({ error: err instanceof Error ? err.message : 'Could not rebuild the session projection' })
    }
  })

  router.patch('/conversations/:id', (req: Request, res: Response) => {
    const conversation = getAgentConversation(desktopDb, String(req.params.id))
    if (!conversation) {
      res.status(404).json({ error: 'Unknown conversation' })
      return
    }
    const body = (req.body ?? {}) as Record<string, unknown>
    if (body.favorite !== undefined && typeof body.favorite !== 'boolean') {
      res.status(400).json({ error: 'favorite must be true or false' })
      return
    }
    const patch: Record<string, unknown> = {}
    if (body.title !== undefined) patch.title = typeof body.title === 'string' ? body.title : null
    if (body.pinnedProjectId !== undefined) {
      patch.pinned_project_id = typeof body.pinnedProjectId === 'string' ? body.pinnedProjectId : null
    }
    if (body.provider !== undefined) {
      const v = validProvider(body.provider)
      if (!v) {
        res.status(400).json({ error: 'Unknown or unavailable provider' })
        return
      }
      patch.provider = v
      // Switching provider invalidates the stored session id, model AND effort
      // (all belong to the previous provider) — clear them so the next turn
      // starts fresh with the new provider's defaults (codex rejects claude's
      // "sonnet"; claude's "xhigh" is off-catalog for codex; resume of a
      // foreign thread → "no rollout found").
      if (v !== conversation.provider) {
        patch.session_id = null
        // The previous provider's context snapshot describes a session that no longer applies.
        patch.context_usage = null
        patch.model = null
        patch.reasoning_effort = null
      }
    }
    // Explicit model pick — validated against the (new or current) provider's catalog.
    if (body.model !== undefined) {
      const effectiveProvider = (patch.provider as string | undefined) ?? conversation.provider
      if (body.model === null) {
        patch.model = null
      } else if (typeof body.model === 'string') {
        if (!isModelAvailableForAdapter(getAdapter(effectiveProvider), body.model)) {
          res.status(400).json({ error: 'Model not available for this provider' })
          return
        }
        patch.model = body.model
      }
    }
    const effectiveProvider = (patch.provider as string | undefined) ?? conversation.provider
    const adapter = getAdapter(effectiveProvider)
    const effectiveModel = typeof patch.model === 'string'
      ? patch.model
      : patch.model === null
        ? adapter.defaultModel()
        : conversation.model ?? adapter.defaultModel()
    // Explicit effort pick — validated against the effective model. A model
    // change without an effort pick clears a now-incompatible persisted value.
    if (body.reasoningEffort !== undefined) {
      const v = validEffort(effectiveProvider, effectiveModel, body.reasoningEffort)
      if (v === undefined) {
        res.status(400).json({ error: 'Effort not available for this provider and model' })
        return
      }
      patch.reasoning_effort = v
    } else if (
      body.model !== undefined
      && conversation.reasoning_effort
      && validEffort(effectiveProvider, effectiveModel, conversation.reasoning_effort) === undefined
    ) {
      patch.reasoning_effort = null
    }
    let updated = Object.keys(patch).length ? updateAgentConversation(desktopDb, conversation.id, patch) : conversation
    if (typeof body.favorite === 'boolean' && body.favorite !== conversation.favorite) {
      updated = setAgentConversationFavorite(desktopDb, conversation.id, body.favorite) ?? updated
      manager.notifyFavorite(conversation.id, body.favorite)
    }
    if (patch.title !== undefined && patch.title !== conversation.title) manager.notifyTitle(conversation.id, updated?.title ?? null)
    res.json({ conversation: updated })
  })

  // Stop everything live in a mission (turn, Core session, background processes, its commands' terminals).
  // Shared by the soft and the permanent delete; idempotent.
  function stopMission(id: string): void {
    manager.abort(id)
    // Must run before the row is deleted: it reads the conversation's scope.
    void manager.closeCoreSession(id).catch((e) => console.error('[agent-chat] Core session close failed:', e))
    killBackgroundProcessesForChat(id)
    deps.onStopped?.(id)
  }

  // Permanent removal: the row, its history and its attachment directory.
  function hardDeleteMission(id: string): void {
    stopMission(id)
    purgeBackgroundProcessHistory({ chatId: id })
    deleteAgentConversation(desktopDb, id)
    if (typeof manager.forgetMission === 'function') manager.forgetMission(id)
    try { deps.onPermanentlyDeleted?.(id) } catch (error) {
      console.error('[agent-chat] resource history cleanup failed; will retry on project open:', error)
    }
    // Cascade-remove the conversation's attachment directory (best-effort).
    void attachmentManager.deleteAllAgent(id).catch((e) =>
      console.error('[agent-chat] attachment cleanup failed:', e),
    )
  }

  // Drop missions deleted longer ago than the retention window. Idempotent.
  function purgeExpired(): number {
    try {
      const ids = listExpiredAgentConversationIds(desktopDb)
      for (const id of ids) hardDeleteMission(id)
      return ids.length
    } catch (err) {
      console.error('[agent-chat] trash purge failed:', err)
      return 0
    }
  }
  const purgeFirst = setTimeout(purgeExpired, 5_000)
  const purgeTimer = setInterval(purgeExpired, 6 * 60 * 60 * 1000)
  purgeFirst.unref?.()
  purgeTimer.unref?.()

  // DELETE /conversations/:id — soft delete: the live turn stops and the mission
  // moves to "Recently deleted" (Undo = restore). `?permanent=1` removes it for good.
  router.delete('/conversations/:id', (req: Request, res: Response) => {
    const id = String(req.params.id)
    const conversation = getAgentConversation(desktopDb, id)
    if (conversation && !conversation.deleted_at && !conversation.archivedAt) {
      res.status(409).json({ error: 'Archive this mission before deleting it.', code: 'NOT_ARCHIVED' })
      return
    }
    if (req.query.permanent === '1' || req.query.permanent === 'true') {
      if (!getAgentConversation(desktopDb, id)) {
        res.status(404).json({ error: 'Unknown conversation' })
        return
      }
      hardDeleteMission(id)
      res.json({ ok: true })
      return
    }
    // Unknown id keeps the historical idempotent success of a repeat DELETE.
    stopMission(id)
    softDeleteAgentConversation(desktopDb, id)
    res.json({ ok: true, restorable: true })
  })

  // POST /conversations/:id/restore — Undo a delete. Idempotent.
  router.post('/conversations/:id/restore', (req: Request, res: Response) => {
    const conversation = restoreAgentConversation(desktopDb, String(req.params.id))
    if (!conversation) {
      res.status(404).json({ error: 'Unknown conversation' })
      return
    }
    res.json({ ok: true, conversation })
  })

  // ── Attachments (conversation-keyed; mirror the ticket attachment routes) ──
  router.post(
    '/conversations/:id/attachments',
    attachmentUpload.single('file'),
    (err: unknown, _req: Request, res: Response, next: NextFunction) => {
      if (err instanceof multer.MulterError) {
        const msg = err.code === 'LIMIT_FILE_SIZE' ? 'File too large (max 25 MB)' : `Upload rejected: ${err.code}`
        res.status(400).json({ error: msg })
        return
      }
      if (err) { next(err); return }
      next()
    },
    async (req: Request, res: Response) => {
      const id = String(req.params.id)
      if (!getAgentConversation(desktopDb, id)) {
        res.status(404).json({ error: 'Unknown conversation' })
        return
      }
      const file = (req as unknown as { file?: { buffer: Buffer; originalname: string; mimetype: string; size: number } }).file
      if (!file) {
        res.status(400).json({ error: 'No file uploaded' })
        return
      }
      try {
        const attachment = await attachmentManager.uploadAgent({
          conversationId: id,
          file: { buffer: file.buffer, originalname: file.originalname, mimetype: file.mimetype, size: file.size },
        })
        res.status(201).json({ attachment })
      } catch (e) {
        const status = (e as { status?: number }).status ?? 500
        console.error('[agent-chat] attachment upload error:', e)
        res.status(status).json({ error: e instanceof Error ? e.message : 'Upload failed' })
      }
    },
  )

  router.get('/conversations/:id/attachments', (req: Request, res: Response) => {
    const id = String(req.params.id)
    if (!getAgentConversation(desktopDb, id)) {
      res.status(404).json({ error: 'Unknown conversation' })
      return
    }
    res.json({ attachments: attachmentManager.listAgent(id) })
  })

  router.get('/conversations/:id/attachments/:attachmentId', (req: Request, res: Response) => {
    const id = String(req.params.id)
    if (!getAgentConversation(desktopDb, id)) {
      res.status(404).json({ error: 'Unknown conversation' })
      return
    }
    const attachmentId = String(req.params.attachmentId)
    let meta: ReturnType<typeof attachmentManager.getAgentMeta> = null
    let abs: string | null = null
    try {
      meta = attachmentManager.getAgentMeta(id, attachmentId)
      abs = meta ? attachmentManager.getAgentFilePath(id, attachmentId) : null
    } catch {
      res.status(400).json({ error: 'Invalid attachment id' })
      return
    }
    if (!meta || !abs) {
      res.status(404).json({ error: 'Attachment not found' })
      return
    }
    res.setHeader('Content-Type', meta.mimeType)
    // A header takes no other letters: the name as it is goes in the second one.
    const asciiName = meta.filename.replace(/[^\x20-\x7e]|["\\]/g, '_')
    res.setHeader(
      'Content-Disposition',
      `inline; filename="${asciiName}"; filename*=UTF-8''${encodeURIComponent(meta.filename)}`,
    )
    // The existsSync check above is not atomic with the stream's async open — a
    // concurrent conversation/attachment DELETE can rm the file in between, and an
    // unhandled ReadStream 'error' would take down the sidecar.
    const stream = fs.createReadStream(abs)
    stream.on('error', () => {
      if (!res.headersSent) res.status(404).json({ error: 'Attachment not found' })
      else res.destroy()
    })
    stream.pipe(res)
  })

  // One that the message only names: the computer where it was made is asked for it.
  router.get('/conversations/:id/pictures-elsewhere', async (req: Request, res: Response) => {
    const id = String(req.params.id), { message, name, nth, size } = req.query, projectId = getAgentConversation(desktopDb, id)?.pinned_project_id
    const place = nth === undefined ? 0 : Number(nth)
    if (typeof message !== 'string' || !message || message.length > 200 || typeof name !== 'string' || !name || name.length > 4096 || !Number.isInteger(place) || place < 0 || place > 1000) {
      res.status(400).json({ error: 'message and name say which picture' })
      return
    }
    const picture = projectId && deps.pictureElsewhere ? await deps.pictureElsewhere(projectId, id, { message, name, nth: place }, size === 'large' ? 'large' : 'small') : { why: 'not_there' }
    if ('why' in picture) { res.status(404).json({ error: picture.why }); return }
    res.setHeader('Content-Type', picture.type)
    res.setHeader('X-Content-Type-Options', 'nosniff')
    res.end(Buffer.from(picture.content))
  })

  router.delete('/conversations/:id/attachments/:attachmentId', async (req: Request, res: Response) => {
    const id = String(req.params.id)
    if (!getAgentConversation(desktopDb, id)) {
      res.status(404).json({ error: 'Unknown conversation' })
      return
    }
    try {
      const ok = await attachmentManager.deleteAgent(id, String(req.params.attachmentId))
      if (!ok) {
        res.status(404).json({ error: 'Attachment not found' })
        return
      }
      res.status(204).end()
    } catch (e) {
      console.error('[agent-chat] attachment delete error:', e)
      res.status(400).json({ error: 'Delete failed' })
    }
  })

  router.post('/conversations/:id/send', (req: Request, res: Response) => {
    const conversation = getAgentConversation(desktopDb, String(req.params.id))
    if (!conversation || conversation.deleted_at) {
      res.status(404).json({ error: 'Unknown conversation' })
      return
    }
    if (conversation.archivedAt) {
      res.status(409).json({ error: 'Restore this archived mission before sending messages.', code: 'MISSION_ARCHIVED' })
      return
    }
    const body = (req.body ?? {}) as Record<string, unknown>
    const text = typeof body.text === 'string' ? body.text.trim() : ''
    if (!text) {
      res.status(400).json({ error: 'text is required' })
      return
    }
    const model = typeof body.model === 'string' ? body.model : undefined
    if (body.deliveryMode !== undefined && body.deliveryMode !== 'queue' && body.deliveryMode !== 'steer' && body.deliveryMode !== 'interrupt') {
      res.status(400).json({ error: 'deliveryMode must be queue, steer or interrupt' })
      return
    }
    // Intent mode: `interrupt` cuts the running Intent turn (Core flowSessions) — only
    // when the person explicitly chose it. It is admitted as a steer marked
    // `interrupt`; a plain steer reaches the running turn at its next tool boundary.
    if (body.deliveryMode === 'interrupt' && !manager.isFlowActive(conversation.id)) {
      res.status(409).json({ error: 'interrupt_requires_flow', detail: 'Only an active Intent accepts interrupt delivery' })
      return
    }
    const interrupt = body.deliveryMode === 'interrupt'
    let attachmentIds: string[] = []
    const rawAtt = body.attachments
    if (rawAtt && typeof rawAtt === 'object' && Array.isArray((rawAtt as { ids?: unknown }).ids)) {
      attachmentIds = ((rawAtt as { ids: unknown[] }).ids).filter((x): x is string => typeof x === 'string')
    }
    const queueId = typeof body.queueId === 'string' ? body.queueId : null
    if (queueId !== null && (!queueId.trim() || queueId.length > 200)) {
      res.status(400).json({ error: 'queueId must be a nonempty message ID of at most 200 characters' })
      return
    }
    const contextRefs = sanitizeContextRefs(body.contextRefs)
    // `surface: 'mcp'`: written from the person's own MCP client (v2 send); the turn tells the agent so.
    const surface = body.surface === 'mcp' ? 'mcp' as const : undefined
    // `byOrder`: the person wrote it in front of another computer, or of a phone. The mark says it, never the body.
    // It takes a while to come: `seen` is the last message they had there, and what the agent said since is not what they answer.
    // `byAgent`: the agent of another mission sent it (v2 send); it is never the person's yes to a confirmation, nor their words.
    const caller = callerOf(req), byOrder = caller.kind === 'order' ? caller.device : undefined, byAgent = body.byAgent === true || caller.kind === 'agent'
    const unseen = byOrder !== undefined && typeof body.seen === 'string' && hasSaidAfter(desktopDb, conversation.id, body.seen)
    // A quick reply names the message whose question it answers.
    const questionId = typeof body.questionId === 'string' && body.questionId ? body.questionId : undefined
    // The app's (or MCP session's) language: the agent writes its intent card in it.
    const language = normalizeAppLanguage(body.language) ?? undefined
    // Fire-and-forget: the turn streams over WS.
    // isBusy here and sendMessage's own busy/enqueue branch run in the same
    // synchronous frame (the enqueue happens before sendMessage's first await),
    // so the flag the client gets always matches what actually happened.
    const queued = manager.isBusy(conversation.id)
    // In a mission of a project the agent defines and builds with the person: what they add while it works is about that,
    // and it reaches the running turn unless they leave it for the next one. What another mission's agent sends waits.
    const said = interrupt ? 'steer' : body.deliveryMode as 'queue' | 'steer' | undefined
    const deliveryMode = said ?? (queued && !byAgent && takesWhatIsAdded(conversation) ? 'steer' : undefined)
    // The same text sent again within seconds (a double tap, the same option
    // picked twice) is the message already admitted: answer with its queueId.
    const repeated = typeof manager.recentDuplicate === 'function' ? manager.recentDuplicate(conversation.id, text, { queueId, attachmentIds, contextRefs, surface, byAgent, byOrder, unseen, questionId }) : null
    if (repeated) {
      const original = getAgentInput(desktopDb, conversation.id, repeated)
      const pendingOriginal = manager.pendingMessages(conversation.id).find((item) => item.queueId === repeated)
      const message = original?.messageId
        ? decorateAgentInputMessages(desktopDb, listAgentMessages(desktopDb, conversation.id).filter((item) => item.id === original.messageId))[0]
        : undefined
      res.status(202).json({
        accepted: true, duplicate: true, queueId: repeated, duplicateOf: repeated,
        queued: !!pendingOriginal,
        ...(pendingOriginal ? { deliveryMode: pendingOriginal.deliveryMode } : {}),
        ...(message ? { message } : {}),
      })
      return
    }
    const previous = queueId ? getAgentInput(desktopDb, conversation.id, queueId) : undefined
    // Whoever was away may have in front a question that is not asked any more: answered there meanwhile, or left behind
    // by an agent that is at work again. Its yes would be taken for the answer to the next one.
    if (questionId && !previous && (lastSaidId(desktopDb, conversation.id) !== questionId || (queued && deliveryMode !== 'steer'))) {
      res.status(409).json({ error: 'The mission has gone on since that question.', code: 'QUESTION_PASSED' })
      return
    }
    try {
      // The agent of another mission is not them: a build that goes on alone still does.
      if (!byAgent) try { deps.onPersonMessage?.(conversation.id) } catch (error) { console.warn('[agent-chat] onPersonMessage failed:', error instanceof Error ? error.message : error) }
      void manager.sendMessage(conversation.id, text, { model, attachmentIds, queueId, contextRefs, deliveryMode, ...(interrupt ? { interrupt: true } : {}), ...(surface ? { surface } : {}), ...(byAgent ? { byAgent: true } : {}), ...(byOrder ? { byOrder } : {}), ...(unseen ? { unseen } : {}), ...(questionId ? { questionId } : {}), ...(language ? { language } : {}) }).catch((e) =>
        console.error('[agent-chat] send failed:', e),
      )
      const input = queueId ? getAgentInput(desktopDb, conversation.id, queueId) : undefined
      const pending = manager.pendingMessages(conversation.id).find((item) => item.queueId === queueId)
      const stillQueued = input ? input.status === 'pending' && pending !== undefined : queued
      const message = input?.messageId
        ? decorateAgentInputMessages(desktopDb, listAgentMessages(desktopDb, conversation.id).filter((item) => item.id === input.messageId))[0]
        : undefined
      res.status(202).json({
        accepted: true, queued: stillQueued,
        ...(stillQueued ? { deliveryMode: body.deliveryMode === 'interrupt' ? 'interrupt' : pending?.deliveryMode ?? input?.options.deliveryMode ?? deliveryMode ?? 'queue' } : {}),
        ...(previous ? { duplicate: true } : {}),
        // Held while the mission waits for its provider's network (mission-network-wait.ts).
        ...(stillQueued && typeof manager.networkWait === 'function' && manager.networkWait(conversation.id) ? { heldForNetwork: true } : {}),
        ...(input?.status === 'cancelled' && !input.messageId ? { removed: true } : {}),
        ...(message ? { message } : {}),
      })
    } catch (err) {
      if (err instanceof AgentInputConflictError || err instanceof AgentInputLimitError) {
        res.status(err instanceof AgentInputLimitError ? 429 : 409).json({ error: err.message })
        return
      }
      throw err
    }
  })

  // PATCH /conversations/:id/messages/:messageId/intent — persist a decision the
  // user took on an agent-emitted card. Body:
  // { kind:'workspace-plan', proposalIndex, status:'accepted'|'dismissed', config? }.
  // 409 when that card was already decided (a decision is final).
  router.patch('/conversations/:id/messages/:messageId/intent', (req: Request, res: Response) => {
    const body = (req.body ?? {}) as Record<string, unknown>
    if (!isAgentMessageIntentKind(body.kind)) { res.status(400).json({ error: 'Unsupported card decision kind' }); return }
    const kind = body.kind
    const conversation = getAgentConversation(desktopDb, String(req.params.id))
    if (!conversation) { res.status(404).json({ error: 'Unknown conversation' }); return }
    if (typeof body.proposalIndex !== 'number' || !Number.isInteger(body.proposalIndex) || body.proposalIndex < 0) {
      res.status(400).json({ error: 'proposalIndex must be a non-negative integer' }); return
    }
    const message = getAgentMessage(desktopDb, String(req.params.messageId))
    if (message?.conversation_id !== conversation.id) { res.status(404).json({ error: 'Unknown message' }); return }
    const status = body.status
    if (!isIntentStatusFor(kind, status)) {
      res.status(400).json({ error: 'status must be "accepted" or "dismissed"' }); return
    }
    const config = body.config && typeof body.config === 'object' && !Array.isArray(body.config) ? body.config as Record<string, unknown> : undefined
    const result = setAgentMessageIntent(desktopDb, String(req.params.messageId), {
      kind,
      proposalIndex: body.proposalIndex,
      status,
      at: new Date().toISOString(),
      ...(config ? { config } : {}),
    })
    if (!result.ok) {
      if (result.reason === 'not_found') { res.status(404).json({ error: 'Unknown message' }); return }
      res.status(409).json({ error: 'already_decided' }); return
    }
    // Another window, or the phone, shows the same card.
    manager.announceMessageUpdated?.(conversation.id, message.id)
    res.json({ message: result.message })
  })

  /** What waits and an agent did not write is not an agent's to change or take out: those words can be the person's yes. */
  const refuseToAgent = (req: Request, res: Response, conversationId: string): boolean => {
    const written = callerOf(req).kind === 'agent' ? getAgentInput(desktopDb, conversationId, String(req.params.queueId)) : undefined
    if (!written || written.options.byAgent) return false
    res.status(403).json({ error: 'person-only', detail: 'The person wrote it: only they change it or take it out.' })
    return true
  }
  /** Who words what a request writes, when it is not the person here. */
  const wordedBy = (req: Request): WordedBy => {
    const caller = callerOf(req)
    return caller.kind === 'mcp' ? { surface: 'mcp' } : caller.kind === 'agent' ? { byAgent: true } : caller.kind === 'order' ? { byOrder: caller.device } : {}
  }

  // Edit a still-queued (not yet dispatched) message in place. 409 when the
  // queue already consumed it — the client keeps the user's text as a draft so
  // nothing is lost (never-lose-input semantics).
  router.patch('/conversations/:id/queue/:queueId', (req: Request, res: Response) => {
    const conversation = getAgentConversation(desktopDb, String(req.params.id))
    if (!conversation) {
      res.status(404).json({ error: 'Unknown conversation' })
      return
    }
    if (conversation.archivedAt) {
      res.status(409).json({ error: 'Restore this archived mission before sending messages.', code: 'MISSION_ARCHIVED' })
      return
    }
    const body = (req.body ?? {}) as Record<string, unknown>
    const text = typeof body.text === 'string' ? body.text.trim() : ''
    if (!text) {
      res.status(400).json({ error: 'text is required' })
      return
    }
    if (refuseToAgent(req, res, conversation.id)) return
    const edited = manager.editQueued(conversation.id, String(req.params.queueId), text, wordedBy(req))
    if (!edited) {
      res.status(409).json({ error: 'Message already dispatched' })
      return
    }
    res.json({ ok: true })
  })

  router.post('/conversations/:id/queue/:queueId/steer', (req: Request, res: Response) => {
    const conversation = getAgentConversation(desktopDb, String(req.params.id))
    if (!conversation) {
      res.status(404).json({ error: 'Unknown conversation' })
      return
    }
    if (conversation.archivedAt) {
      res.status(409).json({ error: 'Restore this archived mission before sending messages.', code: 'MISSION_ARCHIVED' })
      return
    }
    if (!manager.steerQueued(conversation.id, String(req.params.queueId))) {
      res.status(409).json({ error: 'Message already dispatched' })
      return
    }
    res.json({ ok: true })
  })

  router.delete('/conversations/:id/queue/:queueId', (req: Request, res: Response) => {
    const conversation = getAgentConversation(desktopDb, String(req.params.id))
    if (!conversation) {
      res.status(404).json({ error: 'Unknown conversation' })
      return
    }
    if (refuseToAgent(req, res, conversation.id)) return
    if (!manager.removeQueued(conversation.id, String(req.params.queueId))) {
      res.status(409).json({ error: 'Message already dispatched' })
      return
    }
    res.json({ ok: true })
  })

  router.post('/conversations/:id/abort', async (req: Request, res: Response) => {
    // `keepQueue`: what the person wrote after that goes on. `waitMs`: the answer waits until it has stopped, that long at most, and says how it ended.
    const { keepQueue, waitMs } = (req.body ?? {}) as { keepQueue?: unknown; waitMs?: unknown }
    const id = String(req.params.id), aborted = manager.abort(id, { keepQueue: keepQueue === true })
    // Nothing of it was running here: whoever wants it to stop has to know who has it.
    const elsewhere = aborted ? undefined : getAgentConversation(desktopDb, id)?.elsewhere
    if (elsewhere) { res.status(409).json(elsewhereRefusal(elsewhere)); return }
    const wait = aborted && typeof waitMs === 'number' && waitMs > 0 ? Math.min(waitMs, STOP_WAIT_MAX_MS) : 0
    res.json({ aborted, ...(wait ? { status: await manager.howItStops(id, wait) } : {}) })
  })

  return router
}
