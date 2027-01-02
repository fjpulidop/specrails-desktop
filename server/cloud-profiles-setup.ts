/**
 * Wires cloud profiles (server/modules/cloud-profiles) to the app: its projects, its settings,
 * its windows and the builds that are running. Nothing here runs with the feature switched off.
 */
import os from 'os'
import path from 'path'
import type { DbInstance } from './db'
import type { ProjectRegistry } from './project-registry'
import type { WsMessage } from './types'
import { getDesktopSetting, setDesktopSetting } from './desktop-db'
import { cloudProfilesServer } from './feature-flags'
import { createEquipment } from './cloud-profiles-equipment'
import { createOrderHost } from './cloud-profiles-orders'
import { createPictureFiles } from './cloud-profiles-pictures'
import { createPictureCache } from './modules/cloud-profiles/adapters/picture-cache'
import { readDesktopVersion } from './core-compat'
import { projectHomeDir } from './install-config-path'
import { createInternalApi } from './internal-api'
import { canonicalRepositoryPath, getProjectRepositories, repositoryPathKey } from './project-repositories'
import { refreshProjectEnv } from './project-env'
import { isPathSafe } from './util/path-safety'
import { resolveSpecrailsHome } from './util/specrails-home'
import { resolveProjectTicketsPath } from './workspace-resolution'
import { ATTENTION_PREFS_KEY, readAttentionPrefs } from './modules/inbox/attention-prefs'
import { readDisclosure } from './modules/disclosure/application'
import { createRegistryUsageSource } from './modules/disclosure/adapters/usage'
import { amend } from './modules/specs/domain/spec-record'
import { specHistoryOf } from './modules/specs/runtime/spec-history-binding'
import { listSpecRecords } from './modules/specs/runtime/spec-record-store'
import { buildsHere, changeSpec, decidedIn, type SpecChange } from './modules/specs/runtime/spec-records'
import type { BuildEnv } from './modules/harness/runtime/build-service'
import { lostTo, takenOver, type HandoverPorts } from './modules/harness/runtime/ownership-handover'
import { listAgentMessages } from './modules/agents/runtime/agent-store'
import { bindMissionHomes, missionHome, missionsElsewhere, setMissionHome, settleMissionHome, type MissionHome } from './modules/agents/runtime/mission-home'
import { readRailState, type RailPorts } from './modules/harness/runtime/rail-supervisor'
import { deliveryWaiting } from './modules/harness/runtime/delivery-waiting'
import { specProgress } from './modules/harness/runtime/rail-view'
import { stopAutoCheck } from './modules/harness/runtime/auto-check-service'
import { stopPlanAutoCheck } from './modules/harness/runtime/plan-auto-check-service'
import { createPush } from './modules/cloud-profiles/adapters/push'
import type { MobileMcpCall } from './mobile/mobile-mcp'
import { createAppPreferences } from './modules/cloud-profiles/runtime/app-preferences'
import { clearingCutClones, createCloneFolders } from './modules/cloud-profiles/runtime/clone-folders'
import { createCloudApi } from './modules/cloud-profiles/runtime/cloud-api'
import { attachmentManager } from './attachment-manager'
import { createIdentityFile } from './modules/cloud-profiles/runtime/identity-file'
import { readMachineId } from './modules/cloud-profiles/runtime/machine-id'
import { createHistoryFiles } from './modules/cloud-profiles/runtime/history-files'
import { createMissionFiles } from './modules/cloud-profiles/runtime/mission-files'
import { missionAsk, specAsks } from './modules/cloud-profiles/runtime/order-asks'
import { createProjectFiles } from './modules/cloud-profiles/runtime/project-files'
import { createSpendFiles, spendingComputer, type SpendFiles } from './modules/cloud-profiles/runtime/spend-files'
import { bindSpentElsewhere } from './modules/accounting/runtime/spent-elsewhere'
import { projectsOfMissions } from './modules/accounting/runtime/spend-sums'
import { isAppAuthored } from './modules/missions/runtime/person-messages'
import { readRemote } from './modules/cloud-profiles/runtime/repository-match'
import { createRests } from './modules/cloud-profiles/runtime/rests'
import { createCloudProfiles, type CloudProfiles } from './modules/cloud-profiles/runtime/service'
import { createCloudSession } from './modules/cloud-profiles/runtime/session'
import type { Json, MissionAsk } from './modules/cloud-profiles/domain/contract'
import type { ScheduledThere } from './modules/cloud-profiles/domain/schedule-there'
import { agentsSaid } from './modules/cloud-profiles/domain/plans'
import type { PlanPorts } from './modules/cloud-profiles/runtime/plans'
import { missionUsage } from './modules/accounting/runtime/mission-usage'
import type { SpecRecord } from './modules/specs/domain/spec-record'
import { projectCards } from './mcp/v2/projectors/mission-state'

export interface CloudProfilesSetup {
  registry: ProjectRegistry
  port: number
  broadcast: (message: WsMessage) => void
  /** A window or a phone is connected. */
  watched: () => boolean
  envOf: (projectId: string) => BuildEnv | null
  handover: HandoverPorts
  /** What the conversations do when another computer goes on with one of them, when this one does, and when something that was said in the other one arrives after that. */
  missions: { lost: (conversationId: string) => void; taken: (conversationId: string) => void; late: (conversationId: string, messageIds: string[]) => void }
  /** How the builds of this computer go: the other ones are told. */
  rails: Pick<RailPorts, 'conversation' | 'delivering' | 'limitSpent' | 'holds'>
  announce: (projectId: string, change: SpecChange) => void
  /** Since when the agent of a mission is working here (ISO), or null. */
  working: (conversationId: string) => string | null
  /** The tools, for what a phone does here through the cloud. */
  mcpCall: () => MobileMcpCall | null
  /** The agents that can work here, or null while it has not been looked at. */
  engines: () => string[] | null
  plans: PlanPorts
  /** Until when what works with nobody there tells the phones nothing, or null. */
  quietUntil: () => number | null
  /** These have an hour on another computer now. */
  scheduledThere: (items: readonly ScheduledThere[]) => void
}

const REMOTE_KEPT_MS = 60_000

export function setUpCloudProfiles({ registry, port, broadcast, watched, envOf, handover, missions, rails, announce, working, mcpCall, engines, plans, quietUntil, scheduledThere }: CloudProfilesSetup): CloudProfiles {
  const db = registry.desktopDb
  const settings = { get: (key: string) => getDesktopSetting(db, key), set: (key: string, value: string) => setDesktopSetting(db, key, value) }
  const identity = createIdentityFile(path.join(resolveSpecrailsHome(), '.specrails', 'cloud-identity.json'), readMachineId)
  // One for whoever asks the server from here.
  const rests = createRests(Date.now)
  const api = createCloudApi({ server: cloudProfilesServer, token: () => identity.read()?.token ?? null, rests })
  const internal = createInternalApi({ port, caller: { kind: 'app' } })
  const stamp = (): string => new Date().toISOString()
  const usage = createRegistryUsageSource({ desktopDb: db, projects: () => registry.listContexts().map(({ project }) => ({ id: project.id, ticketsPath: resolveProjectTicketsPath(project), home: projectHomeDir(project.slug) })) })

  /** Asking Git takes a process each time, and the answer hardly ever changes. */
  const remotes = new Map<string, { remote: string | null; until: number }>()
  function remoteOf(folder: string): string | null {
    const known = remotes.get(folder)
    if (known && known.until > Date.now()) return known.remote
    const remote = readRemote(folder)
    remotes.set(folder, { remote, until: Date.now() + REMOTE_KEPT_MS })
    return remote
  }
  const contextOf = (projectId: string): NonNullable<ReturnType<ProjectRegistry['getContext']>> => {
    const context = registry.getContext(projectId)
    if (!context) throw new Error('The project is not loaded.')
    return context
  }
  const needEnv = (projectId: string): BuildEnv => { const env = envOf(projectId); if (!env) throw new Error('The project is not loaded.'); return env }
  async function ask(route: string, body: unknown): Promise<Record<string, unknown>> {
    const answer = await internal.call('POST', route, body), said = (answer.body && typeof answer.body === 'object' ? answer.body : {}) as Record<string, unknown>
    if (!answer.ok) throw Object.assign(new Error(typeof said.error === 'string' ? said.error : `It could not be done (${answer.status}).`), { code: said.code })
    return said
  }
  /** With what Git has saved for https; when that cannot read it, once with the SSH key of the person, who may have nothing else. The app clones only from GitHub (`github-clone.ts`). */
  async function clone(remote: string, destination: string): Promise<string> {
    const from = async (url: string): Promise<string> => String((await ask('/repositories/clone', { url, destination })).path)
    try { return await from(`https://${remote}`) } catch (error) {
      // Any other refusal is about the folder, or about where it is: another address changes nothing.
      if ((error as { code?: unknown }).code !== 'clone_failed') throw error
      return from(`git@${remote.replace('/', ':')}`)
    }
  }

  const awayOf = ({ id, projectId, elsewhere }: MissionHome) => elsewhere ? { id, projectId, computerId: elsewhere.computerId, coming: elsewhere.coming === true } : null
  const missionChanged = (conversationId: string): void => broadcast({ type: 'agent_conversation_changed', conversationId, timestamp: stamp() })

  let service: CloudProfiles | undefined, machine: string | null | undefined, shared = new Set<string>()
  /** How this computer signs what only it writes. */
  const keyHere = (): string | null => spendingComputer({ account: session.accountId(), machine: machine === undefined ? machine = readMachineId() : machine, device: service!.computers.here() })
  /** One for each project: what it has added up is for what travels and for the pages that show it. */
  const spends = new Map<string, SpendFiles>()
  function spendOf(projectId: string): SpendFiles {
    const { computers } = service!, known = spends.get(projectId) ?? createSpendFiles({
      computers,
      ledgers: () => ({ projectId, db: contextOf(projectId).db, agentDb: db }),
      others: () => {
        const found = new Map<string, DbInstance | null>([...projectsOfMissions(db).map(id => [id, null] as const), ...registry.listContexts().map(({ project, db: own }) => [project.id, own] as const)])
        found.delete(projectId)
        return [...found].map(([id, own]) => ({ projectId: id, db: own, agentDb: db }))
      },
      key: keyHere,
      changed: () => broadcast({ type: 'spending.invalidated', projectId }),
    })
    spends.set(projectId, known)
    return known
  }
  /**
   * The cards of a mission that wait for the person: another computer of theirs may answer these. A choice is answered by whatever they
   * write after it, as in its own screen, also when its agent ended without a word, and by what they decide on the card.
   */
  function asksOf(projectId: string, conversationId: string): MissionAsk[] {
    const env = envOf(projectId), answeredAt = env ? decidedIn(env, conversationId) : undefined
    const messages = listAgentMessages(db, conversationId), ofPerson = ({ role, content, context_refs: refs, turn_origin: origin = 'user' }: typeof messages[number]): boolean => role === 'user' && origin === 'user' && !isAppAuthored(content, refs)
    const isAnswered = (question: string): boolean => messages.slice(messages.findIndex(({ id }) => id === question) + 1).some(ofPerson)
    return projectCards(messages, { busy: false, answeredAt }).filter(({ pending, kind, messageId }) => pending && (kind !== 'options' || !isAnswered(messageId))).map(({ id, kind, data }) => kind === 'options' ? missionAsk(id, data.options as string[]) : missionAsk(id, [], true))
  }
  function progressOf(projectId: string, record: SpecRecord): ReturnType<typeof specProgress> {
    const env = envOf(projectId), delivering = rails.delivering(projectId, record.id), asks = env ? specAsks(record, deliveryWaiting(env, rails.conversation, record, delivering)) : undefined
    const progress = specProgress(record, rails.conversation, { delivering, limitSpent: () => !!rails.limitSpent?.(projectId), hold: rails.holds?.(projectId, record.id) ?? null, ...(env ? { deliver: readRailState(env, record.id)?.deliver } : {}) })
    return progress && asks ? { ...progress, asks } : progress
  }
  const session = createCloudSession({ api, as: token => createCloudApi({ server: cloudProfilesServer, token: () => token, rests }), identity, server: cloudProfilesServer, device: () => ({ name: os.hostname().replace(/\.local$/, ''), platform: process.platform }), changed: () => { service?.changed() } })
  service = createCloudProfiles({
    db, api, session, settings, watched, engines, plans,
    profileName: id => identity.read()?.profiles[id]?.name || null,
    redirectUri: `http://127.0.0.1:${port}/api/cloud/callback`,
    changed: cloud => {
      broadcast({ type: 'desktop.cloud', cloud, timestamp: stamp() })
      // While a project is shared its analytics are of all the computers, and of this one alone from the moment it is not.
      const now = new Set(cloud.projects.flatMap(({ projectId }) => projectId ?? []))
      for (const projectId of new Set([...shared, ...now])) if (shared.has(projectId) !== now.has(projectId)) broadcast({ type: 'spending.invalidated', projectId })
      shared = now
    },
    notices: { push: createPush(), server: cloudProfilesServer, isMuted: projectId => readAttentionPrefs(settings.get(ATTENTION_PREFS_KEY)).mutedProjects.includes(projectId), quietUntil },
    scheduledThere,
    projects: {
      files: (projectId, repositories, computers) => {
        const { project, db: projectDb } = contextOf(projectId), ticketStorePath = resolveProjectTicketsPath({ slug: project.slug, path: project.path })
        return createProjectFiles({
          ...repositories, remoteOf, db: projectDb, desktopDb: db, computers,
          progress: record => progressOf(projectId, record),
          project: () => contextOf(projectId).project,
          projectHome: projectHomeDir(project.slug),
          ticketStorePath,
          repositories: () => getProjectRepositories(contextOf(projectId).project),
          updateRepository: (id, patch) => { registry.updateRepository(projectId, id, patch) },
          broadcast: message => broadcast({ ...message, projectId, timestamp: stamp() } as unknown as WsMessage),
          settingsChanged: keys => {
            // What the routes do after the same change (project-router-settings.ts).
            registry.notifySettingsChanged({ projectId })
            void refreshProjectEnv(projectDb)
            // The windows keep the repositories of each project with the list of them.
            if (keys.includes('repositories')) broadcast({ type: 'desktop.projects', projects: registry.listProjects(), timestamp: stamp() })
            broadcast({ type: 'project.settings_changed', projectId, keys, timestamp: stamp() })
          },
          stopChecks: item => { const env = needEnv(projectId); void ('spec' in item ? stopAutoCheck(env, item.spec, 'edited') : stopPlanAutoCheck(env, item.chain)) },
          sources: names => [
            spendOf(projectId),
            createHistoryFiles({
              computers, names, key: keyHere, history: () => specHistoryOf(ticketStorePath),
              changed: ticketId => broadcast({ type: 'spec_history_changed', projectId, ticketId, timestamp: stamp() }),
            }),
            createMissionFiles({
              db, projectId, computers, names, working, asks: conversationId => asksOf(projectId, conversationId), lost: missions.lost, taken: missions.taken, late: missions.late,
              building: conversationId => { const env = envOf(projectId); return !!env && listSpecRecords(env.projectHome).some(({ id, state, conversationId: mission }) => mission === conversationId && state === 'building' && buildsHere(env, { spec: id })) },
              agents: conversationId => { try { return agentsSaid(missionUsage(db, { conversationId })) as unknown as Json } catch { return null } },
              fileName: (conversationId, attachmentId) => {
                const file = attachmentManager.getAgentMeta(conversationId, attachmentId)
                // The text that shows a picture by its path says which it is.
                return file && !file.writtenAs ? file.filename : null
              },
              // A mission is of the app, not of the project that is open.
              broadcast: message => broadcast({ ...message, timestamp: stamp() }),
            }),
          ],
        })
      },
      ids: () => registry.listProjects().map(({ id }) => id),
      describe: projectId => {
        const project = registry.getContext(projectId)?.project
        return project ? { name: project.name, repositories: getProjectRepositories(project).map(({ id, name, path: folder, isPrimary }) => ({ id, name, remote: remoteOf(folder), primary: isPrimary })) } : null
      },
      at: folder => { const key = repositoryPathKey(canonicalRepositoryPath(folder)); return registry.listProjects().find(project => repositoryPathKey(canonicalRepositoryPath(project.path)) === key)?.id ?? null },
      // What is remembered of a folder may be from before its repository was in it.
      remoteOf: folder => { remotes.delete(folder); return remoteOf(folder) },
      clone: clearingCutClones(settings, clone),
      register: async (folder, name, others, quiet) => String(((await ask('/projects', { path: folder, name, ...(others.length ? { repositories: others } : {}), ...(quiet ? { quiet } : {}) })).project as { id: string }).id),
    },
    folders: createCloneFolders(isPathSafe),
    equipment: createEquipment(registry),
    pictures: createPictureFiles(db, attachmentManager),
    seenPictures: createPictureCache(path.join(resolveSpecrailsHome(), '.specrails', 'pictures-elsewhere')),
    orders: createOrderHost({ registry, db, port, version: readDesktopVersion(), envOf, mcpCall }),
    preferences: createAppPreferences({
      desktopDb: db,
      changed: keys => {
        if (keys.includes(ATTENTION_PREFS_KEY)) broadcast({ type: 'desktop.attention_prefs', prefs: readAttentionPrefs(settings.get(ATTENTION_PREFS_KEY)), timestamp: stamp() })
        if (keys.some(key => key.startsWith('interface_'))) broadcast({ type: 'desktop.interface', state: readDisclosure({ settings, usage }), timestamp: stamp() } as unknown as WsMessage)
        // Who may use sub-agents, and with what.
        registry.notifySettingsChanged({ projectId: null })
        broadcast({ type: 'desktop.settings_changed', keys, timestamp: stamp() })
      },
    }),
    amend: (by, projectId, spec, { id, change, text, kind }) => {
      // A criterion that was retired does not come back: what it said is a new one.
      const isNew = change === 'added' || change === 'restored', what = isNew ? 'added' : change === 'retired' ? 'retired' : 'changed'
      announce(projectId, changeSpec(by, needEnv(projectId), spec, (record, at) => amend(record, { change: what, ...(isNew ? {} : { criterionId: id }), ...(what === 'retired' ? {} : { text, ...(kind ? { kind } : {}) }), reason: 'Chosen between what two computers had written.', by: 'person' }, record.mode ?? 'live', at).record))
    },
    missions: {
      find: id => { const home = missionHome(db, id); return home && awayOf(home) },
      away: () => missionsElsewhere(db).flatMap(home => awayOf(home) ?? []),
      // Nobody is told: until it is here, or somebody else has it, there is nothing new to read in it.
      bring: (id, here) => { setMissionHome(db, id, here) },
      giveUp: (id, computerId, workingSince) => { if (setMissionHome(db, id, computerId, workingSince)) missionChanged(id) },
      // Both or none: closed in between, it is still to arrive, and this is done again. The windows that are told read it as it is now.
      arrived: id => { db.transaction(() => { settleMissionHome(db, id); missions.taken(id) })() },
    },
    handover: {
      lost: (projectId, item, computer) => { lostTo(needEnv(projectId), item, computer, handover) },
      taken: (projectId, item, computer) => { takenOver(needEnv(projectId), item, computer, handover) },
    },
  })
  const cloud = service
  bindMissionHomes({ ...cloud.computers, isLive: cloud.isMissionLive })
  bindSpentElsewhere({
    isShared: cloud.isShared,
    between: (projectId, from, to, inApp) => { const documents = cloud.documentsOf(projectId, 'spend'); return documents.length ? spendOf(projectId).between(documents, from, to, inApp) : [] },
  })
  return service
}
