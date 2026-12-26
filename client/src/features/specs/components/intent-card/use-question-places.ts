import { useCallback, useState } from 'react'
import { isAside, stopsAll, type AskedQuestion } from '../../lib/intent-card'
import type { SpecRecord } from '../../lib/spec-record'

/** The questions of an Intent, by where its card shows them. `theirs`: for the person to decide. `aside`: what is done if they say nothing. */
export interface QuestionPlaces { theirs: AskedQuestion[]; aside: AskedQuestion[] }

/**
 * Where each question goes, for one Intent or for every step of a plan. While the card is open it stays where it was shown
 * first, so that answering it never takes it from under their hand. One that everything waits for is always theirs to decide.
 */
export function useQuestionPlaces(): (record: SpecRecord) => QuestionPlaces {
  const [first] = useState(() => new Map<string, boolean>())
  return useCallback((record) => {
    const places: QuestionPlaces = { theirs: [], aside: [] }
    record.openQuestions.forEach((question, position) => {
      const key = `${record.id}:${question.question}`, aside = !stopsAll(question) && (first.get(key) ?? isAside(question))
      first.set(key, aside)
      places[aside ? 'aside' : 'theirs'].push({ question, position })
    })
    return places
  }, [first])
}
