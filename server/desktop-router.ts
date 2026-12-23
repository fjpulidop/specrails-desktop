/**
 * App-level (`/api`) router composition.
 *
 * Mounted by `server/index.ts` BEFORE the `/api/projects` project router, so
 * the desktop routes here (including `/projects/:projectId/repositories`) take
 * precedence over overlapping project-scoped paths. Each `register*` call adds
 * one concern's routes; no two of them match the same method and path, so the
 * order below only matters relative to the externally owned registrars, which
 * keep their original positions.
 */
import { Router } from 'express'
import { registerInboxRoutes } from './modules/inbox/adapters/http'
import { registerExecutionSlotsRoutes } from './modules/execution-slots/adapters/http'
import { registerAppResourceRoutes } from './app-resources-router'
import { registerUsageRoutes } from './modules/subscription-usage/adapters/http'
import type { UsageService } from './modules/subscription-usage/runtime/usage-service'
import type { WsMessage } from './types'
import type { ProjectRegistry } from './project-registry'
import { registerAnalyticsRoutes } from './desktop-router-analytics'
import { registerCoreUpdateRoutes } from './desktop-router-core-update'
import { registerProjectRepositoryRoutes, registerProjectRoutes, registerSampleProjectRoutes } from './desktop-router-projects'
import { registerProviderRoutes } from './desktop-router-providers'
import { registerRuntimeProviderRoutes } from './desktop-router-runtime-providers'
import { registerAppSettingsRoutes } from './desktop-router-settings'
import { registerDisclosureRoutes } from './modules/disclosure/adapters/http'
import { createRegistryUsageSource } from './modules/disclosure/adapters/usage'
import { resolveProjectTicketsPath } from './workspace-resolution'
import { projectHomeDir } from './install-config-path'
import { getDesktopSetting, setDesktopSetting } from './desktop-db'
import type { MissionConnectors } from './modules/missions/runtime/mission-connectors-discovery'
import { registerWebhookRoutes } from './desktop-router-webhooks'
import { registerCloudRoutes } from './modules/cloud-profiles/adapters/http'
import { registerOrderRoutes } from './modules/cloud-profiles/adapters/orders-http'
import type { CloudProfiles } from './modules/cloud-profiles/runtime/service'
import { registerDesktopUpdateRoutes } from './desktop-router-updates'
import { registerQuotaRoutes } from './modules/provider-quota/adapters/http'
import type { QuotaStore } from './modules/provider-quota/runtime/quota-store'

export type { RuntimeProviderStatus } from './desktop-router-runtime-providers'

export function createDesktopRouter(
  registry: ProjectRegistry,
  broadcast: (msg: WsMessage) => void,
  usageService?: UsageService,
  options: {
    missionConnectors?: MissionConnectors
    quotaStore?: QuotaStore
    /** What is running right now: automatic Core updates switch only when nothing is. */
    coreAutoUpdate?: { busy: () => boolean }
    /** Cloud profiles; null while the feature is switched off. */
    cloudProfiles?: () => CloudProfiles | null
  } = {},
): Router {
  const router = Router()
  if (usageService) registerUsageRoutes(router, usageService)
  // Provider quota (modules/provider-quota): the latest usage-limit state per provider account.
  if (options.quotaStore) registerQuotaRoutes(router, options.quotaStore)
  // "Needs you" inbox: read-only projection across projects (modules/inbox).
  registerInboxRoutes(router, registry)
  registerExecutionSlotsRoutes(router)
  // App-wide Resources (status bar): CPU/memory of everything the server launched.
  registerAppResourceRoutes(router, registry)
  // Sample-project first run (modules/onboarding). Registered before the
  // `/projects` routes below; it shares their registration side effects.
  registerSampleProjectRoutes(router, { registry, broadcast })

  registerProjectRoutes(router, { registry, broadcast })
  registerProjectRepositoryRoutes(router, { registry, broadcast })
  registerProviderRoutes(router, { broadcast })
  registerAnalyticsRoutes(router, { registry })
  registerAppSettingsRoutes(router, { registry, broadcast, missionConnectors: options.missionConnectors })
  // Interface level (modules/disclosure): which Specrails concepts a newcomer sees first.
  registerDisclosureRoutes(router, {
    settings: { get: (key) => getDesktopSetting(registry.desktopDb, key), set: (key, value) => setDesktopSetting(registry.desktopDb, key, value) },
    usage: createRegistryUsageSource({
      desktopDb: registry.desktopDb,
      projects: () => registry.listContexts().map(({ project }) => ({ id: project.id, ticketsPath: resolveProjectTicketsPath(project), home: projectHomeDir(project.slug) })),
    }),
    broadcast,
  })
  registerWebhookRoutes(router, { registry })
  // Cloud profiles (modules/cloud-profiles): Specs and settings kept in step between the person's computers.
  registerCloudRoutes(router, options.cloudProfiles ?? (() => null))
  registerOrderRoutes(router, options.cloudProfiles ?? (() => null))
  registerRuntimeProviderRoutes(router, { broadcast })
  registerCoreUpdateRoutes(router, { registry, broadcast, autoUpdate: options.coreAutoUpdate })
  // Desktop app updates over HTTP (MCP): manifest check + relay to the window's updater.
  registerDesktopUpdateRoutes(router, { desktopDb: registry.desktopDb, broadcast })

  return router
}
