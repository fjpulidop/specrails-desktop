/**
 * Where the terminal lives. Inside a mission it is a tab of the mission's column,
 * so the bottom panel and its status-bar toggle are not offered there; in every
 * view without a mission (kanban, Rails, Specs…, or Agent Mode with no mission open) they stay.
 */
export function terminalLivesInMission(input: { uiMode: string; onGlobalRoute: boolean; hasActiveMission: boolean }): boolean {
  return input.uiMode === 'agent' && !input.onGlobalRoute && input.hasActiveMission
}

/** With missions side by side, the one of the column the person is in (`columnId`; null is the main one). */
export function missionInFocus<M extends { id: string }>(columnId: string | null, main: M | null, missions: readonly M[]): M | null {
  return columnId === null ? main : missions.find(({ id }) => id === columnId) ?? null
}
