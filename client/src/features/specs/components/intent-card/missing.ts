import type { IntentGap } from '../../lib/spec-record'

const WRITTEN_IN: Record<IntentGap, string> = { title: 'spec-intent-title', problem: 'spec-intent-problem', outcome: 'spec-intent-outcome', criteria: 'spec-intent-add-criterion', repositories: 'spec-repository' }

/** The control where what is missing is written, inside the card. */
export const whereToWrite = (gap: IntentGap): string => `[data-testid="${WRITTEN_IN[gap]}"]`
