/**
 * Where the terminal lives. Inside a mission it is a tab of the mission's column,
 * so the bottom panel and its status-bar toggle are not offered there; in every
 * view without a mission (kanban, Rails, Specs…, or Agent Mode with no mission open) they stay.
 */
export function terminalLivesInMission(input: { uiMode: string; onGlobalRoute: boolean; hasActiveMission: boolean }): boolean {
  return input.uiMode === 'agent' && !input.onGlobalRoute && input.hasActiveMission
}
