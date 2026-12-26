/**
 * What this computer has for the projects of a cloud profile (server/modules/cloud-profiles), from what the app already
 * looks at: its programs, its agents and the variables of each project. Of these, only their names leave here.
 */
import { getProjectSettings } from './db'
import { projectHomeDir } from './install-config-path'
import { ensureProjectEnvFresh, getProjectEnvStatus, refreshProjectEnv } from './project-env'
import type { ProjectRegistry } from './project-registry'
import { getDetectionSnapshot } from './provider-detection'
import { getSetupPrerequisitesStatus } from './setup-prerequisites'
import type { Equipment } from './modules/cloud-profiles/runtime/missing'
import { listSpecChains } from './modules/specs/runtime/spec-record-store'

interface Seen { installed: boolean; executable: boolean; meetsMinimum?: boolean; signedIn?: boolean }
const whyNot = ({ installed, executable, meetsMinimum, signedIn }: Seen): 'not_installed' | 'signed_out' | 'too_old' | null =>
  !installed || !executable ? 'not_installed' : meetsMinimum === false ? 'too_old' : signedIn === false ? 'signed_out' : null

/** `prerequisites`, `detection`: the app's own, which remember what they saw. */
export function createEquipment(registry: Pick<ProjectRegistry, 'getContext'>, prerequisites = getSetupPrerequisitesStatus, detection = getDetectionSnapshot): Equipment {
  /** The one it works with here, the one its sub-agents have and the ones that build its chains: the last two come from the cloud, and may have been chosen on another computer. */
  function agentsOf(projectId: string): string[] {
    const context = registry.getContext(projectId)
    if (!context) return []
    const { project, db } = context, sub = getProjectSettings(db).subagentRuntime?.provider
    return [project.provider, ...(sub ? [sub] : []), ...listSpecChains(projectHomeDir(project.slug)).flatMap(({ state, engine }) => state !== 'done' && engine ? [engine.provider] : [])]
  }
  return {
    async tools(again) {
      // Without the GitHub one, a Spec cannot be delivered as a pull request.
      const wanted = (await prerequisites({ refresh: again })).prerequisites.filter(({ kind, key, required }) => kind === 'tool' && (required || key === 'gh'))
      return wanted.flatMap(tool => { const why = whyNot({ ...tool, signedIn: tool.authenticated }); return why ? [{ id: tool.key, name: tool.label, why, ...(why !== 'signed_out' && tool.installUrl ? { url: tool.installUrl } : {}) }] : [] })
    },
    async providers(projectIds, again) {
      const wanted = [...new Set(projectIds.flatMap(agentsOf))]
      if (!wanted.length) return []
      const { providers } = await detection({ refresh: again })
      // One that this version does not know, or that is switched off, is not something the person can install.
      return wanted.flatMap(id => { const seen = providers[id], why = seen && !seen.vetoed && whyNot({ ...seen, signedIn: seen.authState !== 'unauthenticated' }); return why ? [{ id, name: seen.displayName, why }] : [] })
    },
    async variables(projectId, checks, again) {
      const context = registry.getContext(projectId)
      if (!context) return { names: [], ofChecks: checks, sure: false }
      await (again ? refreshProjectEnv : ensureProjectEnvFresh)(context.db)
      const seen = getProjectEnvStatus(context.db).names, has = (name: string): boolean => seen.some(one => one.name === name && (one.status === 'inherited' || one.status === 'recovered'))
      return { names: seen.filter(({ status }) => status === 'not-defined').map(({ name }) => name), ofChecks: checks.filter(name => !has(name)), sure: seen.every(({ status }) => status === 'inherited' || status === 'recovered' || status === 'not-defined') }
    },
  }
}
