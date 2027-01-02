/**
 * The app itself: what the person has set in it for every project, and what it is connected to.
 *
 * App settings show all their sections at once, so each of them needs its answer here. What the
 * visitor changes stays until the scene is played again, and nothing of it leaves the page.
 */
import { version } from '../../../../package.json'
import { DEFAULT_ATTENTION_PREFS, type AttentionPrefs } from '../../lib/attention/attention-policy'
import type { AttentionPrefsPatch } from '../../lib/attention/attention-prefs-store'
import { applyInterfacePatch, type InterfacePatch, type InterfaceState } from '../../lib/interface-level'
import { AGENTS } from './computer-world'
import type { Route } from './demo-server'
import { broadcast } from './live'
import { notInTheDemo } from './not-in-the-demo'
import { DemoRefusal } from './refusal'

type Values = Record<string, unknown>

const PORT = 4200
const SETTINGS: Values = {
  port: PORT, runningPort: PORT, version, databasePath: '~/.specrails/desktop.sqlite', updateChannel: 'latest', coreAutoUpdate: true, keepAwake: 'runs',
  allowSubagents: true, subagentRuntime: null, sessionRenewal: null, missionAgentInstructions: '', agentPublicGithubRepos: true, agentCloneRoot: '', agentCloneRootDefault: '/Users/demo/code',
}
/** Somebody who has used the app for a while: everything shows, and no first-steps hint is left. */
const INTERFACE: InterfaceState = { level: 'full', levelSource: 'app', baseline: 'existing', effective: 'full', concepts: { board: true, specs: true, rails: true }, revealed: [], hintsSeen: ['mission', 'spec', 'rail'] }
const ATTENTION: AttentionPrefs = { ...DEFAULT_ATTENTION_PREFS, categories: { question: true, review: true, failed: true, budget: true, done: true, schedule: true }, mutedProjects: [] }
/** The tools its MCP server offers, and what they weigh for a model that reads them. */
const MCP_TOOLS = 11, MCP_TOKENS = 4_300

type Client = 'claude' | 'codex'
interface Phone { id: string; name: string; platform: 'web'; createdAt: string; lastSeenAt: string; revoked: boolean; allowedProjects: string[] | null }
interface Webhook { id: string; project_id: null; url: string; secret: string; events: string; enabled: number; created_at: string }

let count = 0
let settings = SETTINGS, interfaceLevel = INTERFACE, attention = ATTENTION
let webhooks: Webhook[] = []
let phones: Phone[] = []
let mobile = { enabled: false }
let mcp = { enabled: true, session: false, tiers: { write: true, aiSpawn: true, destructive: true }, confirmAboveUsd: 0.5, clients: { claude: true, codex: false } as Record<Client, boolean> }
let connectors: Record<string, boolean> = {}
let codeExplorer = { language: 'en', monthlyBudgetUsd: 5 }
let ownServers: Values = {}
let ownSetup = true

const webhookOf = (id: string): Webhook => webhooks.find(item => item.id === id) ?? (() => { throw new DemoRefusal('webhook_not_found', 'Webhook not found', 404) })()
const mobileStatus = () => ({ ...mobile, running: mobile.enabled, port: 4_202, certFingerprint: 'a41f09c27be3485d9e60f1c2b7d8354aa41f09c27be3485d9e60f1c2b7d8354a', desktopName: 'Demo' })
const mcpStatus = () => ({
  enabled: mcp.enabled, running: mcp.enabled, activeSessions: mcp.enabled && mcp.session ? 1 : 0, toolCount: MCP_TOOLS, tiers: mcp.tiers, tokenHint: '…demo',
  confirmAboveUsd: mcp.confirmAboveUsd, confirmInClient: true, choicesInClient: true,
})
const CLIENTS: Record<Client, { file: string; command: string }> = {
  claude: { file: '~/.claude.json', command: 'claude mcp add --scope user --transport stdio specrails -- specrails-mcp' },
  codex: { file: '~/.codex/config.toml', command: 'codex mcp add specrails -- specrails-mcp' },
}
function connect({ client, remove }: Values) {
  const id: Client = client === 'codex' ? 'codex' : 'claude'
  mcp = { ...mcp, clients: { ...mcp.clients, [id]: remove !== true } }
  return { outcome: remove === true ? 'remove' : 'create', file: CLIENTS[id].file, backup: null, mcpEnabled: mcp.enabled, ...(remove !== true && mcp.enabled ? { verify: { ok: true, toolCount: MCP_TOOLS, approxTokens: MCP_TOKENS } } : {}) }
}
/** What the agents of this computer bring of their own: one server, that a mission may use or not. */
const connectorList = () => ({
  detectedAt: new Date().toISOString(), claudeAccountListStale: false, measuring: false,
  providers: AGENTS.map(({ id }) => ({
    provider: id, detected: true,
    connectors: id === 'claude' ? [{ name: 'github', kind: 'mcp-server', enabled: connectors['claude:github'] !== false, status: 'connected', transport: { type: 'stdio', command: 'github-mcp-server' }, size: { tools: 26, tokens: 4_100, measuredAt: new Date().toISOString() } }] : [],
  })),
})
const connections = () => ({ providers: AGENTS.map(({ id }) => ({ id, kind: 'cli', cli: id })), status: Object.fromEntries(AGENTS.map(({ id, version: installed }) => [id, { installed: true, executable: true, version: installed, authState: 'authenticated' }])) })
const servers = () => ({ discovered: { claude: [], gemini: [], kimi: [], codexNative: [], orphanIds: [] }, settings: { version: 1, servers: ownServers } })
/** Pairing takes a phone and a computer, and the phone of the page goes on whatever is said of it here: the window that asked tells why not. */
const cannotPair = (): never => { throw new Error(notInTheDemo()) }
const setup = () => ({ carry: ownSetup, providers: [] })

export const appWorld = {
  /** `phone`: the page shows one, paired with this computer. `session`: a client of its MCP server is at work. */
  reset(scene: { phone?: boolean; session?: boolean } = {}, now = Date.now()): void {
    settings = SETTINGS; interfaceLevel = INTERFACE; attention = ATTENTION
    webhooks = []; connectors = {}; ownServers = {}; ownSetup = true; count = 0
    codeExplorer = { language: 'en', monthlyBudgetUsd: 5 }
    mobile = { enabled: scene.phone === true }
    phones = scene.phone ? [{ id: 'demo-phone', name: 'iPhone', platform: 'web', createdAt: new Date(now - 21 * 86_400_000).toISOString(), lastSeenAt: new Date(now).toISOString(), revoked: false, allowedProjects: null }] : []
    mcp = { ...mcp, enabled: true, session: scene.session === true, tiers: { write: true, aiSpawn: true, destructive: true }, confirmAboveUsd: 0.5, clients: { claude: true, codex: false } }
  },
}

export const appRoutes: Route[] = [
  ['GET', '/api/settings', () => settings],
  ['PUT', '/api/settings', (_params, body) => { settings = { ...settings, ...body }; return { ok: true } }],
  ['GET', '/api/interface', () => interfaceLevel],
  ['PATCH', '/api/interface', (_params, body) => { interfaceLevel = applyInterfacePatch(interfaceLevel, body as InterfacePatch); broadcast({ type: 'desktop.interface', ...interfaceLevel }); return interfaceLevel }],
  ['GET', '/api/attention-prefs', () => attention],
  ['PATCH', '/api/attention-prefs', (_params, body) => {
    const { categories, ...rest } = body as AttentionPrefsPatch
    attention = { ...attention, ...rest, categories: { ...attention.categories, ...categories } }
    broadcast({ type: 'desktop.attention_prefs', prefs: attention })
    return attention
  }],
  ['GET', '/api/code-explorer-settings', () => codeExplorer],
  ['PATCH', '/api/code-explorer-settings', (_params, body) => { codeExplorer = { ...codeExplorer, ...body }; return codeExplorer }],
  ['GET', '/api/user-environment', setup],
  ['PATCH', '/api/user-environment', (_params, body) => { ownSetup = body.carry !== false; return setup() }],

  ['GET', '/api/webhooks', () => ({ webhooks })],
  ['POST', '/api/webhooks', (_params, body) => {
    const webhook: Webhook = { id: `demo-webhook-${++count}`, project_id: null, url: String(body.url ?? ''), secret: String(body.secret ?? ''), events: JSON.stringify(body.events ?? []), enabled: 1, created_at: new Date().toISOString() }
    webhooks = [...webhooks, webhook]
    return { webhook }
  }],
  ['PATCH', '/api/webhooks/([^/]+)', ([id], body) => { const next = { ...webhookOf(id!), enabled: body.enabled === false ? 0 : 1 }; webhooks = webhooks.map(item => item.id === id ? next : item); return { webhook: next } }],
  ['DELETE', '/api/webhooks/([^/]+)', ([id]) => { webhookOf(id!); webhooks = webhooks.filter(item => item.id !== id); return { ok: true } }],
  ['POST', '/api/webhooks/([^/]+)/test', ([id]) => { webhookOf(id!); return { ok: true } }],

  // ── The agents it works with, and what they bring of their own ──
  ['GET', '/api/runtime-providers', connections],
  ['PUT', '/api/runtime-providers', connections],
  ['GET', '/api/mission-connectors', connectorList],
  ['PATCH', '/api/mission-connectors', (_params, body) => { connectors = { ...connectors, [`${body.provider}:${body.name}`]: body.enabled !== false }; return connectorList() }],
  ['POST', '/api/mission-connectors/measure', connectorList],
  ['GET', '/api/external-mcp', servers],
  ['PATCH', '/api/external-mcp', (_params, body) => { ownServers = (body.servers as Values) ?? {}; return servers() }],

  // ── Its MCP server ──
  ['GET', '/api/mcp-admin/status', mcpStatus],
  ['POST', '/api/mcp-admin/(enable|disable)', ([action]) => { mcp = { ...mcp, enabled: action === 'enable' }; return mcpStatus() }],
  ['GET', '/api/mcp-admin/config', () => ({ httpUrl: `http://127.0.0.1:${PORT}/api/mcp`, bridgeCommand: 'specrails-mcp', hasToken: true })],
  ['GET', '/api/mcp-admin/token', () => ({ token: 'specrails-demo' })],
  ['POST', '/api/mcp-admin/regenerate-token', () => ({ ok: true, tokenHint: '…demo' })],
  ['PATCH', '/api/mcp-admin/tiers', (_params, body) => { mcp = { ...mcp, tiers: { ...mcp.tiers, ...body } }; return { ok: true, tiers: mcp.tiers } }],
  ['PATCH', '/api/mcp-admin/preferences', (_params, body) => { if (typeof body.confirmAboveUsd === 'number') mcp = { ...mcp, confirmAboveUsd: body.confirmAboveUsd }; return { ok: true, confirmAboveUsd: mcp.confirmAboveUsd } }],
  ['GET', '/api/mcp-admin/connect', () => ({ available: true, clients: (Object.keys(CLIENTS) as Client[]).map(client => ({ client, installed: true, configPath: CLIENTS[client].file, state: mcp.clients[client] ? 'connected' : 'not_connected', command: CLIENTS[client].command })) })],
  ['POST', '/api/mcp-admin/connect', (_params, body) => connect(body)],

  // ── The phones paired with it ──
  ['GET', '/api/mobile/status', mobileStatus],
  ['POST', '/api/mobile/(enable|disable)', ([action]) => { mobile = { enabled: action === 'enable' }; return mobileStatus() }],
  ['POST', '/api/mobile/cert/rotate', mobileStatus],
  ['GET', '/api/mobile/devices', () => ({ devices: phones })],
  ['PATCH', '/api/mobile/devices/([^/]+)', ([id], body) => { phones = phones.map(phone => phone.id === id ? { ...phone, allowedProjects: (body.allowedProjects as string[] | null) ?? null } : phone); return { ok: true } }],
  ['DELETE', '/api/mobile/devices/([^/]+)', cannotPair],
  ['POST', '/api/mobile/(?:pair-code/start|webrtc/offer)', cannotPair],
]
