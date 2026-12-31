/** What the projects of a profile need and this computer does not have. Of the variables only their names are ever known here. */
import type { MissingView } from '../domain/contract'

/** What the app knows of this computer. `again`: without using what it remembers. */
export interface Equipment {
  tools(again: boolean): Promise<MissingView['tools']>
  /** The agents those projects are set to use. */
  providers(projectIds: string[], again: boolean): Promise<MissingView['providers']>
  /** The ones without a value: of the variables of the project, and of these other ones that only its `checks` have. `sure`: every one could be looked for. */
  variables(projectId: string, checks: string[], again: boolean): Promise<{ names: string[]; ofChecks: string[]; sure: boolean }>
}
export interface OpenedProject { projectId: string; name: string; /** Variables that its checks need, without a value here. */ unset: string[]; /** Not on this computer. */ repositories: string[] }

/** Finding out starts many programs, and one may not answer. What takes longer is remembered for the next time it is asked. */
const LIMIT_MS = 15_000

export async function whatIsMissing(projects: OpenedProject[], equipment: Equipment, again: boolean, limitMs = LIMIT_MS): Promise<MissingView> {
  let unchecked = false
  async function inTime<T>(work: () => Promise<T>, otherwise: T): Promise<T> {
    let limit: NodeJS.Timeout | undefined
    try { return await Promise.race([work(), new Promise<never>((_, reject) => { limit = setTimeout(() => reject(new Error('it took too long')), limitMs) })]) }
    catch (error) { unchecked = true; console.warn('[cloud-profiles] what this computer has could not be found out:', error instanceof Error ? error.message : error); return otherwise }
    finally { clearTimeout(limit) }
  }
  const [tools, providers, variables] = await Promise.all([
    inTime(() => equipment.tools(again), []),
    inTime(() => equipment.providers(projects.map(({ projectId }) => projectId), again), []),
    Promise.all(projects.map(({ projectId, unset }) => inTime(() => equipment.variables(projectId, unset, again), { names: [], ofChecks: unset, sure: true }))),
  ])
  if (variables.some(({ sure }) => !sure)) unchecked = true
  return {
    tools, providers,
    projects: projects.flatMap(({ projectId, name, repositories }, at) => {
      const { names, ofChecks } = variables[at]!, all = [...new Set([...names, ...ofChecks])].sort(), only = all.filter(one => !names.includes(one))
      return all.length || repositories.length ? [{ projectId, name, variables: all, ...(only.length ? { ofChecks: only } : {}), repositories }] : []
    }),
    ...(unchecked ? { unchecked: true as const } : {}),
  }
}
