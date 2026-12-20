/**
 * The Spec the tour's conversation defines and saves; it appears on the Board
 * once saved (`[data-ticket-id="9999"]`, revealed by tour.css).
 */

import type { LocalTicket } from '../../types'

/** ID is used as a DOM selector (`[data-ticket-id="9999"]`) by tour.css. */
const TOUR_NEW_SPEC_ID = 9999

/** What the person writes in the conversation. */
export const TOUR_INTENT_MESSAGE = 'Add JWT auth with refresh tokens and a rotating session cookie'

/** The acceptance criteria the agent proposes for the Spec. */
export const TOUR_CRITERIA: readonly string[] = [
  'A refresh token rotates on every use',
  'An expired access token is refused with 401',
  'The session cookie rotates on sign-in',
]

export const TOUR_NEW_SPEC: LocalTicket = {
  id: TOUR_NEW_SPEC_ID,
  title: 'Add JWT auth with refresh tokens',
  description:
    'Sign-in issues a short-lived access token and a refresh token that rotates on every use; the session cookie rotates on sign-in.',
  status: 'todo',
  priority: 'high',
  labels: ['auth', 'backend'],
  assignee: null,
  prerequisites: [],
  metadata: { effort_level: 'medium', area: 'authentication' },
  created_at: '2026-04-17T12:00:00Z',
  updated_at: '2026-04-17T12:00:00Z',
  created_by: 'specrails',
  source: 'flow',
}
