import type { V2SessionState } from './v2/core/registry'

/** A paired phone's response budget (tokens ≈ bytes / 2.9, so ~600 KB of JSON): whole screens, not a model's context. */
const MOBILE_RESPONSE_TOKENS = 200_000

/** The MCP session of a paired phone: remote control of the app itself, which confirms in its own sheet. */
export const phoneSession = (deviceId: string, computer?: () => string): V2SessionState => ({
  activeProjectId: null,
  sessionKey: `mobile:${deviceId}`,
  elicitation: () => false,
  external: false,
  journalMissions: {} as Record<string, string>,
  clientName: () => 'Specrails Companion',
  responseCapTokens: MOBILE_RESPONSE_TOKENS,
  companion: true,
  device: deviceId,
  ...(computer && { computer }),
})
