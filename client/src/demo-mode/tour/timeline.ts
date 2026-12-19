/**
 * The tour's timeline: a conversation defines an Intent, the person saves it as
 * a Spec, the agent builds it alone on a rail (beside a running chain), and the
 * spend shows in Analytics.
 */

import type { TourSelectorKey } from './selectors'
import { TOUR_INTENT_MESSAGE } from '../fixtures/tour-spec'

export type Beat =
  | { id: string; kind: 'idle'; duration: number }
  | { id: string; kind: 'moveTo'; target: TourSelectorKey; duration: number }
  | { id: string; kind: 'click'; target: TourSelectorKey; duration: number }
  | { id: string; kind: 'type'; target: TourSelectorKey; text: string; duration: number }
  | { id: string; kind: 'wait'; duration: number }
  | { id: string; kind: 'action'; name: TourAction; duration: number }
  | { id: string; kind: 'fadeReset'; duration: number }

type TourAction =
  | 'openMission'
  | 'sendMessage'
  | 'agentProposesSpec'
  | 'saveSpec'
  | 'closeMission'
  | 'spawnNewSpecCard'
  | 'moveSpecToRails'
  | 'appendLogLine'
  | 'openAnalytics'
  | 'closeAnalytics'
  | 'resetAll'

export const TOUR_TIMELINE: Beat[] = [
  { id: '01-idle', kind: 'idle', duration: 1000 },

  // A new conversation in the project: the Board's "+".
  { id: '02-move-to-add', kind: 'moveTo', target: 'addSpecButton', duration: 1200 },
  { id: '03-click-add', kind: 'click', target: 'addSpecButton', duration: 300 },
  { id: '03b-open-mission', kind: 'action', name: 'openMission', duration: 400 },

  // The person says what they want.
  { id: '04-focus-composer', kind: 'moveTo', target: 'missionComposer', duration: 500 },
  { id: '05-type-intent', kind: 'type', target: 'missionComposer', text: TOUR_INTENT_MESSAGE, duration: 2400 },
  { id: '06a-move-to-send', kind: 'moveTo', target: 'missionSend', duration: 400 },
  { id: '06b-click-send', kind: 'click', target: 'missionSend', duration: 300 },
  { id: '06c-sent', kind: 'action', name: 'sendMessage', duration: 900 },

  // The agent writes the Intent down: problem, outcome, acceptance criteria.
  { id: '07-agent-proposes', kind: 'action', name: 'agentProposesSpec', duration: 2600 },

  // Saved as a Spec, then built alone on a rail.
  { id: '08a-move-to-save', kind: 'moveTo', target: 'saveSpecButton', duration: 600 },
  { id: '08b-click-save', kind: 'click', target: 'saveSpecButton', duration: 300 },
  { id: '08c-saved', kind: 'action', name: 'saveSpec', duration: 900 },
  { id: '09a-move-to-build', kind: 'moveTo', target: 'buildAloneButton', duration: 600 },
  { id: '09b-click-build', kind: 'click', target: 'buildAloneButton', duration: 300 },
  { id: '09c-close-mission', kind: 'action', name: 'closeMission', duration: 400 },

  // On the Board: the Spec appears, then takes its place on the rails.
  { id: '10-spawn-spec', kind: 'action', name: 'spawnNewSpecCard', duration: 900 },
  { id: '10b-cursor-to-spec', kind: 'moveTo', target: 'newSpecCard', duration: 700 },
  { id: '11-move-to-rails', kind: 'action', name: 'moveSpecToRails', duration: 1000 },

  // The supervisor's lines: criteria proven one by one, then delivered.
  { id: '12-tail-log', kind: 'action', name: 'appendLogLine', duration: 6000 },
  { id: '12b-hold-delivered', kind: 'wait', duration: 2200 },

  // What it cost: Analytics.
  { id: '13-open-analytics', kind: 'action', name: 'openAnalytics', duration: 3800 },
  { id: '13b-close-analytics', kind: 'action', name: 'closeAnalytics', duration: 500 },

  { id: '14-reset', kind: 'fadeReset', duration: 900 },
  { id: '14b-reset-state', kind: 'action', name: 'resetAll', duration: 100 },
]
