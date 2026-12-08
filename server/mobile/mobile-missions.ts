import { MISSION_ACCESS_REASON, MOBILE_MCP_ACTIONS } from './mobile-mcp'
import { isMissionRailCardsEnabled, isCodeExplorerEnabled } from '../feature-flags'
import { Router, type Request, type Response } from 'express'
import type { DbInstance } from '../db'
import { getAgentConversation } from '../modules/agents/runtime/agent-store'
import { getProject } from '../desktop-db'
import { getAllowedProjects } from './mobile-devices'
import type { MobileAuthedRequest } from './mobile-auth'
import { attachmentManager } from '../attachment-manager'
import { mobileAttachmentView } from '../modules/missions/runtime/mobile-view'
import fs from 'node:fs'

// The phone drives missions through MCP v2 (`POST /v1/mcp/specrails_missions`,
// `get|list` with `options.view: "mobile"`). What stays here is what MCP does
// not carry: the capability handshake and an image's bytes.

/** Images the phone may load inline (base64 over the DataChannel, chunked). */
const MOBILE_IMAGE_MAX_BYTES = 6 * 1024 * 1024

const ID = /^[A-Za-z0-9_-]{1,160}$/
/** 3: the phone reaches everything through `/v1/mcp/:tool` (the REST routes of 2 are gone). */
export const MOBILE_PROTOCOL_VERSION = 3

/** What a device limited to some projects may not call: mission conversations and machine processes reach past any one project. */
const ALL_PROJECTS_TOOLS = new Set(['specrails_missions', 'specrails_system'])

export function mobileCapabilities(db: DbInstance, deviceId: string) {
  const missions = process.env.SPECRAILS_AGENT_CHAT !== 'false' && getAllowedProjects(db, deviceId) === null
  // `mcp`: the tool actions /v1/mcp/:tool runs for this device. A device
  // limited to some projects keeps specs, rails, runs, the inbox… on its
  // projects; only what reaches past them (missions, processes) leaves.
  const mcp = Object.fromEntries(Object.entries(MOBILE_MCP_ACTIONS)
    .filter(([tool]) => missions || !ALL_PROJECTS_TOOLS.has(tool))
    .map(([tool, actions]) => [tool, [...actions]]))
  return { protocolVersion: MOBILE_PROTOCOL_VERSION, features: { missions, missionControl: missions, missionQueue: missions, missionProcesses: missions, repositories: true, codeExplorer: isCodeExplorerEnabled(), missionRailCards: missions && isMissionRailCardsEnabled(), missionImages: missions, mcp },
    ...(!missions ? { missionsUnavailableReason: process.env.SPECRAILS_AGENT_CHAT === 'false' ? 'Missions are disabled on Desktop.' : MISSION_ACCESS_REASON } : {}) }
}

/** `GET /capabilities` and `GET /projects/:pid/missions/:cid/attachments/:aid` (mounted under `/v1`, after auth and the project ACL). */
export function createMobileMissionsRouter({ db }: { db: DbInstance }): Router {
  const router = Router()
  const segment = (value: unknown) => typeof value === 'string' ? value : ''
  router.get('/capabilities', (req, res) => res.json(mobileCapabilities(db, (req as MobileAuthedRequest).mobileDevice!.id)))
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
    return { pid, cid }
  }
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
  return router
}
