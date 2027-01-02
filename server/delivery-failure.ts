/** Why a delivery failed for something that passes, read from what git or gh said. Why its reviewer did is known where it runs (`agent-run.ts`). */
import type { PassingFailure } from './turn-failure'

/** What a delivery needs to go out, as an engine is what a turn needs. */
export const GIT = 'git'

const SIGNED_OUT = /could not read (?:Username|Password)|Authentication failed|terminal prompts disabled|Permission denied \(publickey|gh auth login|HTTP 401|Bad credentials|failed to sign the data|agent refused operation|signing failed/i
/** Git signs what it commits, and could not: only what it said tells the person what to do. */
export const isSignature = (said: string): boolean => /failed to sign the data|agent refused operation|signing failed/i.test(said)
const NO_WAY = /Could not resolve host|Failed to connect to|connect to host .* port \d+|Connection (?:timed out|refused|reset|closed by)|Operation timed out|Network is unreachable|remote end hung up|RPC failed|error connecting to|check your internet connection|unable to access .*(?:SSL|TLS)|did not answer in \d+ seconds/i
/** GitHub is there and cannot now, or not so fast. */
const NOT_SO_FAST = /HTTP 5\d\d|The requested URL returned error: 5\d\d|rate limit|submitted too quickly/i

export function passingDeliveryFailure(message: string): PassingFailure | null {
  return SIGNED_OUT.test(message) ? 'signin' : NO_WAY.test(message) ? 'network' : NOT_SO_FAST.test(message) ? 'provider' : null
}

const KEPT = 'It is not your work, which is kept as it is, and trying again now does not help.'
/** What the agent that asked for it is told then: alone, it goes out by itself later; with the person there, they are the ones who can see that it can. */
export const NOT_NOW = {
  alone: `${KEPT} Specrails delivers it by itself as soon as it can be done, and tells you only if something is left for you to do. End your turn here, and do not call stop.`,
  live: `${KEPT} Tell the person what is missing, and call deliver again when they say that it is there.`,
}
