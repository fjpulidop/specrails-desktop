/**
 * The agent session host the harness runs its own agents through (the reviewer).
 * The instance is created at server start; this is the reference path to it, so
 * the harness never imports the server's entry point. Null in tests and until the
 * server has started.
 */
import type { AgentSessionHost } from './agent-run'

let host: AgentSessionHost | null = null
export function setHarnessSessionHost(value: AgentSessionHost | null): void { host = value }
export function getHarnessSessionHost(): AgentSessionHost | null { return host }
