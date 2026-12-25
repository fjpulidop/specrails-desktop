/**
 * What was left for an hour goes through the same routes as a person who launches it now. The row it is for goes in the mark of
 * the call, and the history of the Spec keeps it: it is how it is known, whatever happens next, that it began.
 */
import { passingDeliveryFailure } from './delivery-failure'
import type { InternalApi } from './internal-api'
import type { BuildEnv } from './modules/harness/runtime/build-service'
import { chainRecords, loadChain } from './modules/harness/runtime/chain-service'
import type { Answer } from './modules/schedule/domain/pass'
import type { ScheduleItem } from './modules/schedule/domain/schedule'
import { memberFinished } from './modules/specs/domain/spec-chain'

type Response = Awaited<ReturnType<InternalApi['call']>>
const textOf = (value: unknown): string => typeof value === 'string' ? value : ''
/** What a refusal or a failure comes to. What passes is read in its words, and not in its code: the same cut has more than one. */
export function answerOf({ ok, status, body }: Response): Answer {
  if (ok) return { is: 'began' }
  const { error, detail, resetsAt } = (body && typeof body === 'object' ? body : {}) as { error?: unknown; detail?: unknown; resetsAt?: unknown }
  const code = textOf(error), why = textOf(detail) || code || `The answer was ${status}.`
  if (code === 'daily_budget_exceeded') return { is: 'limit', lack: { code: 'limit', ...(textOf(resetsAt) ? { until: textOf(resetsAt) } : {}) } }
  if (code === 'cloud-offline' || code === 'cloud-not-ready' || code === 'cloud-slow-down') return { is: 'later', lack: { code: 'network' } }
  const passing = passingDeliveryFailure(why)
  // Signed out of where the repository is: the next look says of which one.
  if (passing) return passing === 'network' || passing === 'provider' ? { is: 'later', lack: { code: passing } } : { is: 'later' }
  return { is: status >= 500 ? 'failed' : 'refused', why }
}

/** `api`: a client of the app's own routes for a row. When nobody answers it throws, and that is let through: nobody knows then whether it began. */
export function createScheduleLaunch(deps: { api(item: string): InternalApi; envOf(projectId: string): BuildEnv }): (item: ScheduleItem) => Promise<Answer> {
  return async ({ id, projectId, what, engine }) => {
    const { call } = deps.api(id), base = `/projects/${encodeURIComponent(projectId)}`, chosen = engine ? { engine } : {}
    const start = (spec: number): Promise<Response> => call('POST', `${base}/tickets/${spec}/build/start`, { mode: 'alone', ...chosen })
    if ('spec' in what) return answerOf(await start(what.spec))
    const env = deps.envOf(projectId)
    if (loadChain(env, what.chain).state !== 'running') {
      const launched = answerOf(await call('POST', `${base}/spec-chains/${encodeURIComponent(what.chain)}/launch`, chosen))
      if (launched.is !== 'began') return launched
    }
    // Launching a chain does not start the one of it that stopped.
    const next = chainRecords(env, loadChain(env, what.chain)).find(({ member }) => member.state !== 'discarded' && !memberFinished(member))
    return next?.record.state === 'stopped' && !next.member.prClosed ? answerOf(await start(next.record.id)) : { is: 'began' }
  }
}
