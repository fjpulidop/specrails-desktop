import { MOBILE_MCP_ACTIONS } from './mobile-mcp'
import { isMissionRailCardsEnabled, isCodeExplorerEnabled } from '../feature-flags'
import { StringDecoder } from 'node:string_decoder'
import { Router, type Request, type Response } from 'express'
import type { DbInstance } from '../db'
import { getAgentConversation } from '../modules/agents/runtime/agent-store'
import { getProject, listProjectRepositories } from '../desktop-db'
import { getAllowedProjects } from './mobile-devices'
import type { MobileAuthedRequest } from './mobile-auth'
import { redact } from './mobile-redact'
import { attachmentManager } from '../attachment-manager'
import fs from 'node:fs'

/** Images the phone may load inline (base64 over the DataChannel, chunked). */
const MOBILE_IMAGE_MAX_BYTES = 6 * 1024 * 1024
/** What a message's attachment looks like to the phone: no stored name or path. */
export interface MobileAttachmentView { id: string; name: string; mimeType: string; size: number }
export type MobileAttachmentLookup = (attachmentId: string) => MobileAttachmentView | null

/** A conversation's attachment, as the phone may see it, or null when unknown. */
export function mobileAttachmentView(conversationId: string, attachmentId: string): MobileAttachmentView | null {
  if (!ID.test(attachmentId)) return null
  try {
    const meta = attachmentManager.getAgentMeta(conversationId, attachmentId)
    if (!meta) return null
    return { id: meta.id, name: String(meta.filename).split(/[\\/]/).pop() ?? '', mimeType: meta.mimeType, size: meta.size }
  } catch { return null }
}

const ID = /^[A-Za-z0-9_-]{1,160}$/
const record = (value: unknown): Record<string, unknown> => value && typeof value === 'object' && !Array.isArray(value) ? value as Record<string, unknown> : {}
const pick = (value: unknown, keys: string[]) => Object.fromEntries(Object.entries(record(value)).filter(([key]) => keys.includes(key)))
export const MOBILE_PROTOCOL_VERSION = 2
export const MISSION_ACCESS_REASON = 'Mission agents can access more than their pinned project. Missions require an all-projects device grant; your permitted Specs and Rails remain available.'
export interface MobileUpstreamResponse { status: number; json: unknown }
export type MobileUpstream = (method: string, path: string, body?: unknown) => Promise<MobileUpstreamResponse>

export function mobileCapabilities(db: DbInstance, deviceId: string) {
  const missions = process.env.SPECRAILS_AGENT_CHAT !== 'false' && getAllowedProjects(db, deviceId) === null
  // `mcp`: the tool actions /v1/mcp/:tool runs for this device (empty when it is limited to some projects).
  const mcp = missions ? Object.fromEntries(Object.entries(MOBILE_MCP_ACTIONS).map(([tool, actions]) => [tool, [...actions]])) : {}
  return { protocolVersion: MOBILE_PROTOCOL_VERSION, features: { missions, missionControl: missions, missionQueue: missions, missionProcesses: missions, repositories: true, codeExplorer: isCodeExplorerEnabled(), missionRailCards: missions && isMissionRailCardsEnabled(), missionImages: missions, mcp },
    ...(!missions ? { missionsUnavailableReason: process.env.SPECRAILS_AGENT_CHAT === 'false' ? 'Missions are disabled on Desktop.' : MISSION_ACCESS_REASON } : {}) }
}

function conversationView(value: unknown) {
  // How full the provider session's context window is (the phone's context
  // ring): the provider's own numbers, nothing else of the session.
  const usage = record(record(value).contextUsage)
  const contextUsage = Object.keys(usage).length ? pick(usage, ['usedTokens', 'windowTokens', 'percent', 'compacted', 'measuredAt']) : null
  return { ...pick(value, ['id', 'title', 'provider', 'model', 'pinned_project_id', 'tier_level', 'reasoning_effort', 'created_at', 'updated_at']), ...(contextUsage ? { contextUsage } : {}) }
}

/** A user turn the SERVER wrote (Desktop shows it as a muted chip, never a
 *  bubble): the Intent's opening turn, a Back-to-Intent turn, or a run-failure
 *  briefing. Only that kind crosses; the reference's metadata does not. */
function automaticTurnOf(message: unknown): 'opening' | 'automatic' | 'briefing' | undefined {
  if (record(message).role !== 'user') return undefined
  const refs = Array.isArray(record(message).context_refs) ? record(message).context_refs as unknown[] : []
  const ref = refs.map(record).find(value => value.kind === 'system-briefing')
  if (!ref) return undefined
  if (record(ref.metadata).automatic !== true) return 'briefing'
  return typeof ref.id === 'string' && ref.id.startsWith('flow-opening:') ? 'opening' : 'automatic'
}

/** Explicit mobile DTO: provider session IDs, attachment paths, tool inputs and
 * arbitrary context metadata never enter the mission wire contract. */
export function missionSnapshot(value: unknown, attachmentOf: MobileAttachmentLookup = () => null) {
  const data = record(value)
  const messages = Array.isArray(data.messages) ? data.messages : []
  // Shared UTF-8 budget for all text, with pending inputs and the current
  // response reserved first. Metadata is bounded separately by row counts.
  let remaining = 480_000
  let truncated = messages.length > 200
  const take = (raw: string, maximum: number) => {
    const bytes = Buffer.from(raw)
    const budget = Math.min(remaining, maximum)
    const text = bytes.length <= budget ? raw : new StringDecoder('utf8').write(bytes.subarray(0, budget))
    remaining -= Buffer.byteLength(text)
    if (text.length < raw.length) truncated = true
    return text
  }
  const live = record(data.live), liveRaw = String(live.streamingText ?? '')
  const streamingText = take(liveRaw, 80_000)
  const pending = Array.isArray(data.pendingMessages) ? data.pendingMessages : []
  const pendingMessages = pending.slice(0, 50).map(value => {
    const raw = String(record(value).text ?? ''), text = take(raw, 4_000)
    return { ...pick(value, ['queueId', 'deliveryMode', 'timestamp']), text, textTruncated: text.length < raw.length }
  })
  const bounded: Record<string, unknown>[] = []
  for (const message of messages.slice(-200).reverse()) {
    const raw = String(record(message).content ?? '')
    let card: Record<string, unknown> | undefined
    if (record(message).role === 'system') {
      try {
        const parsed = record(JSON.parse(raw))
        // Intent boundaries (entered, paused, resumed, left): the phone shows them as system lines.
        if (parsed.kind === 'flow-boundary') card = pick(parsed, ['kind', 'event', 'reason', 'branch', 'at'])
        else if (parsed.kind === 'pr_decision') card = { ...pick(parsed, ['kind', 'prDeliveryId', 'railIndex', 'ticketIds', 'decision', 'implementationOutcome', 'deliveryOutcome', 'prNumber', 'railName', 'phase', 'statusDetail', 'baseBranch']), runIds: (Array.isArray(parsed.runIds) ? parsed.runIds : []).filter(id => typeof id === 'string' && ID.test(id)).slice(0, 30), runtime: pick(parsed.runtime, ['status', 'currentStep', 'pendingApproval']), repositoryDeliveries: (Array.isArray(parsed.repositoryDeliveries) ? parsed.repositoryDeliveries : []).slice(0, 30).map(value => pick(value, ['repositoryId', 'repositoryName', 'decision'])) }
      } catch { /* Non-card system rows do not expose internal provider payloads. */ }
    }
    if (remaining === 0) { truncated = true; break }
    const content = record(message).role === 'system' ? '' : take(raw, 40_000)
    const attachments = (Array.isArray(record(message).attachment_ids) ? record(message).attachment_ids as unknown[] : [])
      .filter((id): id is string => typeof id === 'string').slice(0, 10)
      .map(attachmentOf).filter((view): view is MobileAttachmentView => view !== null)
    const automatic = automaticTurnOf(message)
    bounded.unshift({ ...pick(message, ['id', 'role', 'created_at', 'delivery_status', 'delivery_receipt']), content, ...(automatic ? { automatic } : {}), ...(attachments.length ? { attachments } : {}), intents: (Array.isArray(record(message).intents) ? record(message).intents as unknown[] : []).slice(0, 30).map(value => pick(value, ['kind', 'proposalIndex', 'status', 'railIndex', 'runIds'])), ...(card ? { card } : {}) })
  }
  return { conversation: conversationView(data.conversation), messages: bounded, truncated,
    pendingMessages, pendingTruncated: pending.length > 50,
    live: { ...pick(live, ['isStreaming', 'startedAt']), streamingText, textTruncated: streamingText.length < liveRaw.length } }

}

export function createMobileMissionsRouter({ db, upstream }: { db: DbInstance; upstream: MobileUpstream }): Router {
  const router = Router()
  const segment = (value: unknown) => typeof value === 'string' ? value : ''
  const send = async (res: Response, method: string, path: string, body?: unknown, shape?: (json: unknown) => unknown) => {
    try { const result = await upstream(method, path, body); res.status(result.status).json(redact(result.status >= 200 && result.status < 300 && shape ? shape(result.json) : result.json)) }
    catch { res.status(502).json({ error: 'Desktop is unreachable. Retry when connected.' }) }
  }
  router.get('/capabilities', (req, res) => res.json(mobileCapabilities(db, (req as MobileAuthedRequest).mobileDevice!.id)))
  router.get('/mission-models', (req, res) => {
    const provider = segment(req.query.provider)
    if (!/^[a-z0-9_-]{1,40}$/.test(provider)) { res.status(400).json({ error: 'A valid provider is required' }); return }
    const model = segment(req.query.model)
    if (model.length > 200) { res.status(400).json({ error: 'Invalid model' }); return }
    void send(res, 'GET', `/api/agent/models?provider=${encodeURIComponent(provider)}${model ? `&model=${encodeURIComponent(model)}` : ''}`)
  })
  router.get('/projects/:pid/repositories', (req, res) => {
    const pid = segment(req.params.pid)
    if (!getProject(db, pid)) { res.status(404).json({ error: 'Unknown project' }); return }
    res.json({ repositories: listProjectRepositories(db, pid).map(repository => pick(repository, ['id', 'name', 'isPrimary', 'kind', 'integrationBranch'])) })
  })
  router.use('/projects/:pid/missions', (req, res, next) => {
    const device = (req as MobileAuthedRequest).mobileDevice!
    // A conversation pin is an execution default, not an agent sandbox. Deny
    // restricted devices rather than leaking repinned history or escalating tools.
    if (!mobileCapabilities(db, device.id).features.missions) { res.status(403).json({ error: MISSION_ACCESS_REASON }); return }
    if (!getProject(db, segment(req.params.pid))) { res.status(404).json({ error: 'Unknown project' }); return }
    next()
  })
  const identity = (req: Request, res: Response) => {
    const pid = segment(req.params.pid), cid = segment(req.params.cid)
    if (!ID.test(pid) || !ID.test(cid)) { res.status(400).json({ error: 'Invalid mission identity' }); return null }
    const conversation = getAgentConversation(db, cid)
    if (!conversation || conversation.deleted_at || conversation.pinned_project_id !== pid) { res.status(404).json({ error: 'Mission not found in this project' }); return null }
    return { pid, cid, base: `/api/agent/conversations/${encodeURIComponent(cid)}` }
  }
  router.get('/projects/:pid/missions', async (req, res) => {
    const pid = segment(req.params.pid)
    const rawLimit = req.query.limit === undefined ? 100 : Number(req.query.limit)
    if (!Number.isSafeInteger(rawLimit) || rawLimit < 1 || rawLimit > 200) { res.status(400).json({ error: 'limit must be 1–200' }); return }
    // Query the project before applying the limit: active projects must not
    // disappear behind another project's most recent conversations.
    const rows = db.prepare('SELECT id FROM agent_conversations WHERE pinned_project_id = ? AND deleted_at IS NULL AND archived_at IS NULL ORDER BY updated_at DESC, id DESC LIMIT ?').all(pid, rawLimit + 1) as Array<{ id: string }>
    try {
      const active = await upstream('GET', '/api/agent/active-turns')
      if (active.status !== 200) { res.status(active.status).json(redact(active.json)); return }
      const activeIds = new Set((Array.isArray(record(active.json).turns) ? record(active.json).turns as unknown[] : []).map(value => record(value).conversationId))
      res.json(redact({ conversations: rows.slice(0, rawLimit).map(row => ({ ...conversationView(getAgentConversation(db, row.id)), isStreaming: activeIds.has(row.id) })), truncated: rows.length > rawLimit }))
    } catch { res.status(502).json({ error: 'Desktop is unreachable' }) }
  })
  router.post('/projects/:pid/missions', (req, res) => {
    const b = record(req.body)
    const body = { ...pick(b, ['provider', 'model', 'reasoningEffort']), pinnedProjectId: segment(req.params.pid), tierLevel: Number.isInteger(b.tierLevel) && Number(b.tierLevel) >= 0 && Number(b.tierLevel) <= 3 ? b.tierLevel : 0 }
    void send(res, 'POST', '/api/agent/conversations', body, data => ({ conversation: conversationView(record(data).conversation) }))
  })
  router.get('/projects/:pid/missions/:cid', (req, res) => {
    const id = identity(req, res); if (id) void send(res, 'GET', id.base, undefined, json => missionSnapshot(json, aid => mobileAttachmentView(id.cid, aid)))
  })
  // An image a mission message carries (generated or attached), inline as
  // base64: the phone's transport is JSON RPC. Read straight from the managed
  // store, never through redact (base64 is not text to scrub).
  router.get('/projects/:pid/missions/:cid/attachments/:aid', (req, res) => {
    const id = identity(req, res); if (!id) return
    const view = mobileAttachmentView(id.cid, segment(req.params.aid))
    if (!view) { res.status(404).json({ error: 'Attachment not found' }); return }
    if (!/^image\/(png|jpeg|gif|webp)$/.test(view.mimeType)) { res.status(415).json({ error: 'Only images open on the phone' }); return }
    if (view.size > MOBILE_IMAGE_MAX_BYTES) { res.status(413).json({ error: 'Image too large to open on the phone' }); return }
    let abs: string | null = null
    try { abs = attachmentManager.getAgentFilePath(id.cid, view.id) } catch { abs = null }
    if (!abs) { res.status(404).json({ error: 'Attachment not found' }); return }
    fs.readFile(abs, (err, bytes) => {
      if (err) { res.status(404).json({ error: 'Attachment not found' }); return }
      res.json({ attachment: view, base64: bytes.toString('base64') })
    })
  })
  router.post('/projects/:pid/missions/:cid/send', (req, res) => {
    const id = identity(req, res); if (!id) return
    const b = record(req.body)
    if (typeof b.text !== 'string' || !b.text.trim() || b.text.length > 40_000 || !ID.test(segment(b.queueId))) { res.status(400).json({ error: 'A message and stable queueId are required (maximum 40000 characters)' }); return }
    if (b.deliveryMode !== undefined && b.deliveryMode !== 'queue' && b.deliveryMode !== 'steer') { res.status(400).json({ error: 'deliveryMode must be queue or steer' }); return }
    // Attachments uploaded first through /v1/mcp/specrails_missions (attach): ids only.
    const attachmentIds = Array.isArray(b.attachmentIds) ? b.attachmentIds : []
    if (attachmentIds.length > 10 || attachmentIds.some((x) => typeof x !== 'string' || !ID.test(x))) { res.status(400).json({ error: 'attachmentIds: at most 10 attachment ids' }); return }
    void send(res, 'POST', `${id.base}/send`, { text: b.text, queueId: b.queueId, deliveryMode: b.deliveryMode ?? 'queue', ...(attachmentIds.length ? { attachments: { ids: attachmentIds } } : {}) }, data => pick(data, ['accepted', 'queued', 'duplicate', 'removed', 'deliveryMode']))
  })
  router.patch('/projects/:pid/missions/:cid/messages/:mid/intent', (req, res) => {
    const id = identity(req, res); if (!id) return
    const mid = segment(req.params.mid), b = record(req.body)
    if (!ID.test(mid) || b.kind !== 'rail-launch' || !Number.isSafeInteger(b.proposalIndex) || Number(b.proposalIndex) < 0 || Number(b.proposalIndex) > 100) { res.status(400).json({ error: 'Invalid proposal' }); return }
    const message = db.prepare('SELECT conversation_id FROM agent_messages WHERE id = ?').get(mid) as { conversation_id: string } | undefined
    if (!message || message.conversation_id !== segment(req.params.cid)) { res.status(404).json({ error: 'Message not found in this mission' }); return }
    void send(res, 'PATCH', `${id.base}/messages/${encodeURIComponent(mid)}/intent`, pick(b, ['kind', 'proposalIndex', 'status', 'railIndex', 'runIds', 'prDeliveryId']), data => ({ message: pick(record(data).message, ['id', 'intents']) }))
  })
  router.post('/projects/:pid/missions/:cid/abort', (req, res) => { const id = identity(req, res); if (id) void send(res, 'POST', `${id.base}/abort`, {}) })
  for (const action of ['edit', 'steer', 'remove'] as const) {
    const route = `/projects/:pid/missions/:cid/queue/:queueId${action === 'steer' ? '/steer' : ''}`
    const method = action === 'edit' ? 'patch' : action === 'steer' ? 'post' : 'delete'
    router[method](route, (req, res) => {
      const id = identity(req, res); if (!id) return
      const queueId = segment(req.params.queueId), text = record(req.body).text
      if (!ID.test(queueId) || (action === 'edit' && (typeof text !== 'string' || !text.trim() || text.length > 40_000))) { res.status(400).json({ error: 'Invalid queued message' }); return }
      void send(res, method.toUpperCase(), `${id.base}/queue/${encodeURIComponent(queueId)}${action === 'steer' ? '/steer' : ''}`, action === 'edit' ? { text } : undefined)
    })
  }
  router.get('/projects/:pid/missions/:cid/processes', (req, res) => {
    const id = identity(req, res); if (id) void send(res, 'GET', `/api/projects/${encodeURIComponent(id.pid)}/background-processes?chatId=${encodeURIComponent(id.cid)}&includeFinished=true`)
  })
  for (const method of ['get', 'delete'] as const) router[method](`/projects/:pid/missions/:cid/processes/:processId${method === 'get' ? '/logs' : ''}`, (req, res) => {
    const id = identity(req, res); if (!id) return
    const processId = segment(req.params.processId), osPid = Number(req.query.pid)
    if (!ID.test(processId) || !Number.isSafeInteger(osPid) || osPid < 1) { res.status(400).json({ error: 'Execution identity and numeric pid are required' }); return }
    const query = new URLSearchParams({ chatId: id.cid, processId, ...(method === 'get' ? { limit: '1000' } : {}) })
    void send(res, method.toUpperCase(), `/api/projects/${encodeURIComponent(id.pid)}/background-processes/${osPid}${method === 'get' ? '/logs' : ''}?${query}`)
  })
  return router
}
