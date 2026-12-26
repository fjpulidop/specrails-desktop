import type { Translate } from './lang'

/** The ways in which a turn that did not end by itself can end that have words of their own (`turn-end` rows, server/modules/missions/README.md). */
const TOLD: ReadonlySet<string> = new Set([
  'stopped', 'budget', 'specrails_failure', 'other_computer', 'other_mission', 'closed', 'stop_unconfirmed',
  'not_installed', 'not_started', 'exited', 'no_network', 'service_down', 'signed_out', 'limit', 'refused',
  'no_answer', 'provider_inactivity', 'tool_inactivity', 'policy_unenforceable',
])

const nameOf = (provider: unknown): string => typeof provider === 'string' && provider ? provider.charAt(0).toUpperCase() + provider.slice(1) : 'AI'

/** Why it ended, in the person's language: what its line in the conversation says. */
export function turnEndWords(t: Translate, end: { code?: unknown; provider?: unknown }): string {
  const code = String(end.code ?? '')
  return t(`missions.end.${TOLD.has(code) ? code : 'other'}`, { provider: nameOf(end.provider) })
}
