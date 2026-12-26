/**
 * Background services that need a complete ProjectContext.
 *
 * Owns starting the mission resource recorder, the purge of recently deleted
 * specs, the history of what changes in each Spec and the release of finished
 * Specs' checkouts, attaching each to `ctx` so the registry's teardown stops them.
 * Called once the context object exists.
 */
import type { DbInstance } from './db'
import { attachmentManager } from './attachment-manager'
import { deletedForGood } from './modules/specs/runtime/ticket-trash'
import { startProjectTrashPurge } from './modules/specs/runtime/ticket-trash-service'
import type { ProjectContext } from './project-registry'
import { startMissionResourceRecording } from './project-router-mission-resources'
import { projectHomeDir } from './install-config-path'
import { createSpecHistory } from './modules/specs/runtime/spec-history'
import { bindSpecHistory } from './modules/specs/runtime/spec-history-binding'
import { tellClosedBeforeStart } from './modules/harness/runtime/about-to-start'
import { startCheckoutRelease } from './modules/harness/runtime/checkout-release'
import { clearAllTakenBack } from './modules/harness/runtime/undo-service'
import { checkoutReleasePorts, takenBackPorts } from './spec-checkout-release'

export function attachProjectServices(ctx: ProjectContext, deps: {
  db: DbInstance
  ticketStorePath: () => string
}): void {
  const { project } = ctx
  const { db, ticketStorePath } = deps
  // Whatever changes a Spec from here on is written in its history.
  const projectHome = projectHomeDir(project.slug)
  ctx.specHistory = { stop: bindSpecHistory(ticketStorePath, createSpecHistory({ db, projectHome, ticketStorePath })) }
  // What Specrails closed in the middle of starting is saved, and nobody is building it: its card says so.
  tellClosedBeforeStart({ projectHome, ticketStorePath: ticketStorePath() })
  // Records each working mission's resource totals so the Resources popover keeps its history.
  ctx.missionResourceRecorder = startMissionResourceRecording(ctx)
  // Recently deleted specs: purge past the 30-day window at startup and on a timer.
  ctx.trashPurge = startProjectTrashPurge({
    ticketStorePath,
    db,
    deleteAttachments: (ticketKey) => attachmentManager.deleteAll(project.slug, ticketKey),
  })
  // Checkouts of Specs over for a day: their work set aside on a branch, then taken off the disk. And those of a start that was taken back, if Specrails closed before they could go.
  ctx.checkoutRelease = startCheckoutRelease(projectHome, { ...checkoutReleasePorts(project), deletedForGood: () => deletedForGood(ticketStorePath()) }, () => clearAllTakenBack(projectHome, takenBackPorts(project)))
}
