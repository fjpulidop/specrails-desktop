/**
 * DOM selectors used by the tour orchestrator. One exported constant per
 * selector so the orchestrator can resolve each to exactly one element.
 */

const TOUR_SELECTORS = {
  /** The Board's "+": a new conversation in the project (`SpecsBoard`). */
  addSpecButton: '[data-tour="add-spec-btn"]',
  /** The composer of the tour's conversation (fake, in `TourOverlay`). */
  missionComposer: '[data-tour="mission-composer"]',
  /** Its send button. */
  missionSend: '[data-tour="mission-send"]',
  /** "Save as Spec" on the Spec panel beside the conversation. */
  saveSpecButton: '[data-tour="save-spec-btn"]',
  /** "Build alone, on a rail" once the Spec is saved. */
  buildAloneButton: '[data-tour="build-alone-btn"]',
  /** The REAL new-spec card rendered inside the Specs column (id 9999). */
  newSpecCard: '[data-ticket-id="9999"]',
  /** The fake rail row the saved Spec is built on. */
  tourRailRow: '[data-tour="tour-rail-row"]',
} as const

export type TourSelectorKey = keyof typeof TOUR_SELECTORS

/** Resolve a tour selector to a single DOM element or null if not present. */
export function findTourElement(key: TourSelectorKey): Element | null {
  const selector = TOUR_SELECTORS[key]
  const matches = document.querySelectorAll(selector)
  if (matches.length !== 1) return null
  return matches[0]
}

/** How far below the top of the Board's rails section the tour's rail row sits (clears the section header). */
export const RAIL_ROW_OFFSET = 74
