import type { JournalData, JournalDraft } from '../../../modules/events-journal'

/**
 * A Spec or a chain changing state, as rows of the event journal
 * (`specrails_wait` waits on them). Read from the app's own broadcasts:
 * `spec_record_updated` carries the Spec's summary, `spec_chain_updated` the
 * chain as it is shown. Pure: one message in, the rows it means out.
 *
 * - `spec.state`: the Spec's state. A stopped Spec waits for the person
 *   (`blocked`, with the rule and why); a pending amendment is a `question`.
 *   Stopped, delivered, closed and discarded are settled: nothing more happens
 *   without the person. An Intent that was read waits for them too: for an
 *   answer (`question`, held by `asks`), for their yes (`approval`, by `ready`),
 *   or because it could not be read (`failed`). Not when their yes is given and it
 *   goes on by itself once it is read; when it did not go on after all, it is held
 *   by `lapsed_` and why. A delivery that nothing but the person holds back waits for
 *   them as well (`approval`, held by `deliver`, or by `deliver_findings` with findings still open).
 *   And so does one of the rails that wait for an engine, or for git, for all of them
 *   (`blocked`, held by `signin` or `engine`): what it tries again meanwhile writes nothing new.
 * - `chain.standing`: where a chain stands. Stopped, or held by Specrails with
 *   its reason, waits for the person; done and held are settled.
 */

type Row = Record<string, unknown>
const row = (value: unknown): Row | null => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : null
const text = (value: unknown, max = 240): string | null => typeof value === 'string' && value.trim() ? (value.length > max ? `${value.slice(0, max - 1)}…` : value) : null

/** What refused it, when it says which refusal it was. */
function refused(why: Row | null): Pick<JournalData, 'refused'> {
  const code = text(why?.code, 60), details = Array.isArray(why?.details) ? why.details.slice(0, 5).map(each => String(each).slice(0, 80)) : []
  return code ? { refused: { code, ...(details.length ? { details } : {}) } } : {}
}

const SETTLED_SPEC: ReadonlySet<string> = new Set(['stopped', 'delivered', 'closed', 'discarded'])
const SETTLED_CHAIN: ReadonlySet<string> = new Set(['stopped', 'held', 'done'])

export function specJournalDrafts(message: unknown): JournalDraft[] {
  const msg = row(message)
  const projectId = typeof msg?.projectId === 'string' ? msg.projectId : null
  if (!msg || !projectId) return []
  if (msg.type === 'spec_record_updated') {
    const summary = row(msg.summary)
    const id = msg.ticketId ?? summary?.id
    const state = text(summary?.state)
    if (!summary || typeof id !== 'number' || !state) return []
    const stop = row(summary.stop)
    const stage = text(row(summary.intent)?.stage), checked = text(row(summary.autoCheck)?.state)
    // One they said yes to before it was read goes on by itself. Only a session is theirs to open, and an answer to give.
    const kept = row(summary.kept), goesOn = !!kept && kept.why !== 'signin' && !(kept.asks && stage === 'asks')
    // Auto Check that ended without saving, with nothing changed since, leaves the rest to the person as well.
    const waits = state !== 'intent' || goesOn ? null : stage === 'asks' || stage === 'ready' || stage === 'failed' ? stage : checked === 'needs-you' ? 'asks' : checked === 'failed' ? checked : null
    // Their yes waited to be read and did not go ahead: they say it again, or not.
    const lapsed = state === 'intent' && !kept && stage !== 'checking' ? row(summary.lapsed) : null
    // They agreed to have it built, and nobody builds it.
    const failed = state === 'saved' ? row(summary.notStarted) : null
    const pending = Number(row(summary.amendments)?.pending ?? 0) > 0
    const delivery = summary.waits === 'word' ? 'deliver' : summary.waits === 'findings' ? 'deliver_findings' : null
    // One of the rails that wait asks the person, for all that wait for the same.
    const asks = state === 'building' || state === 'delivered' ? text(row(msg.asks)?.why) : null
    return [{
      projectId, refKind: 'spec', refId: String(id), kind: 'spec.state', status: state,
      hold: state === 'stopped' && typeof stop?.rule === 'string' ? stop.rule : failed ? 'start' : asks ?? (lapsed ? `lapsed_${String(lapsed.why)}` : waits ?? delivery),
      attention: state === 'stopped' || failed || asks ? 'blocked' : pending || waits === 'asks' ? 'question' : waits === 'ready' || (lapsed && !waits) || delivery ? 'approval' : waits,
      settled: SETTLED_SPEC.has(state),
      title: text(summary.title, 120), detail: state === 'stopped' ? text(stop?.reason) : text((failed ?? lapsed)?.reason),
      data: typeof row(summary.delivery)?.prUrl === 'string' ? { prUrl: row(summary.delivery)!.prUrl as string } : state === 'stopped' && typeof stop?.code === 'string' ? { code: stop.code } : failed ?? lapsed ? refused(failed ?? lapsed) : null,
      source: 'spec_record_updated',
    }]
  }
  if (msg.type === 'spec_chain_updated') {
    const chain = row(msg.chain)
    const id = text(msg.chainId)
    if (!id) return []
    // Dissolved: the chain is gone; its Specs stay as they are.
    if (!chain) return [{ projectId, refKind: 'chain', refId: id, kind: 'chain.standing', status: 'dissolved', hold: null, attention: null, settled: true, title: null, detail: null, data: null, source: 'spec_chain_updated' }]
    const standing = text(chain.standing) ?? 'plan'
    const start = row(chain.heldStart), held = text(start?.reason) ?? text(chain.heldReason)
    return [{
      projectId, refKind: 'chain', refId: id, kind: 'chain.standing', status: standing,
      hold: standing === 'held' ? (held ? 'specrails' : 'person') : null,
      attention: standing === 'stopped' || (standing === 'held' && held) ? 'blocked' : standing === 'asks' ? 'question' : null,
      settled: SETTLED_CHAIN.has(standing),
      title: text(chain.name, 120), detail: held,
      data: standing === 'held' && start ? { ...refused(start), unstarted: Number(start.spec) } : null,
      source: 'spec_chain_updated',
    }]
  }
  return []
}
