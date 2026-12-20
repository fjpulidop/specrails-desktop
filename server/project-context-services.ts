/**
 * Background services that need a complete ProjectContext.
 *
 * Owns starting the mission resource recorder, the purge of recently deleted
 * specs and the release of finished Specs' checkouts, attaching each to `ctx`
 * so the registry's teardown stops them.
 * Called once the context object exists.
 */
import type { DbInstance } from './db'
import { attachmentManager } from './attachment-manager'
import { startProjectTrashPurge } from './modules/specs/runtime/ticket-trash-service'
import type { ProjectContext } from './project-registry'
import { startMissionResourceRecording } from './project-router-mission-resources'
import { projectHomeDir } from './install-config-path'
import { startCheckoutRelease } from './modules/harness/runtime/checkout-release'
import { checkoutReleasePorts } from './spec-checkout-release'

export function attachProjectServices(ctx: ProjectContext, deps: {
  db: DbInstance
  ticketStorePath: () => string
}): void {
  const { project } = ctx
  const { db, ticketStorePath } = deps
  // Records each working mission's resource totals so the Resources popover keeps its history.
  ctx.missionResourceRecorder = startMissionResourceRecording(ctx)
  // Recently deleted specs: purge past the 30-day window at startup and on a timer.
  ctx.trashPurge = startProjectTrashPurge({
    ticketStorePath,
    db,
    deleteAttachments: (ticketKey) => attachmentManager.deleteAll(project.slug, ticketKey),
  })
  // Checkouts of Specs over for a day: their work set aside on a branch, then taken off the disk.
  ctx.checkoutRelease = startCheckoutRelease(projectHomeDir(project.slug), checkoutReleasePorts(project))
}
