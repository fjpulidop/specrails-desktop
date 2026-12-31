import { describe, expect, it } from 'vitest'
import { DEFAULT_SPEC_RULES, SpecRecordError, acceptCriteria, activeCriteria, amend, changeIntentItem, answerMark, applyReaderPass, applyReview, boardStatus, closeSpec, decideAmendment, decisionsInForce, deliveryGaps, discardSpec, dismissMark, effectiveRules, fillIn, followCardMove, restoreSpec,
  intentFromLegacy, leaveFindings, markDelivered, markProofsPassed, mechanicalProblems, newIntent, nextReview, openFindings, proposeIntent, readerScope, recordDecision, registerProof, repositoriesToName, resolveRepositories, saveSpec, setRepositories, setRule, startBuilding, stopBuilding, toFillIn,
  type SpecDecision, type SpecRecord } from './spec-record'
import { renderSpecMarkdown } from './spec-markdown'

const T0 = '2026-12-18T10:00:00.000Z', T1 = '2026-12-18T11:00:00.000Z'
const hash = (text: string): string => 'h' + text.length + ':' + text
function code(run: () => unknown): string { try { run() } catch (error) { if (error instanceof SpecRecordError) return error.code; throw error } return 'no error' }

function intent(): SpecRecord {
  return proposeIntent(newIntent(7, T0), { title: 'Export customers', problem: 'People copy the list by hand.', outcome: 'The list can be exported as CSV.',
    criteria: [{ text: 'There is an Export button in the list.' }, { text: 'The CSV has the visible columns and respects the filters.' }, { text: 'It looks tidy.', kind: 'judgement' }],
    constraints: ['No new dependency.'], outOfScope: ['Excel format.'] }, 'agent', T0)
}
function saved(): SpecRecord {
  const read = applyReaderPass(acceptCriteria(intent(), undefined, T0), [], hash, T0)
  return saveSpec(read, T1)
}

describe('an Intent', () => {
  it('numbers its criteria and waits for the person to accept the agent’s wording', () => {
    const record = intent()
    expect(record.criteria.map(criterion => [criterion.id, criterion.kind, criterion.accepted])).toEqual([['C1', 'checkable', false], ['C2', 'checkable', false], ['C3', 'judgement', false]])
    expect(mechanicalProblems(record)).toEqual(['The person has not accepted C1, C2, C3.'])
    expect(mechanicalProblems(acceptCriteria(record, ['C1', 'C2', 'C3'], T0))).toEqual([])
    // What the person writes is accepted as written.
    expect(proposeIntent(newIntent(1, T0), { criteria: [{ text: 'Mine.' }] }, 'person', T0).criteria[0]).toMatchObject({ accepted: true, proposedBy: 'person' })
  })

  it('keeps a criterion’s id when it is reworded, and never reuses one that was dropped', () => {
    const accepted = acceptCriteria(intent(), undefined, T0)
    const reworded = proposeIntent(accepted, { criteria: [{ id: 'C1', text: 'There is an Export button above the list.' }, { id: 'C3', text: 'It looks tidy.' }, { text: 'It exports 10,000 customers in under 5 seconds.' }] }, 'agent', T1)
    expect(reworded.criteria.map(criterion => [criterion.id, criterion.accepted])).toEqual([['C1', false], ['C3', true], ['C4', false]])
    expect(code(() => proposeIntent(accepted, { criteria: [{ id: 'C9', text: 'Nope.' }] }, 'agent', T1))).toBe('unknown-criterion')
  })

  it('keeps a criterion that comes back word for word without its id, with the person’s acceptance', () => {
    // What a real agent did to add two criteria: it sent the whole list again, same wording, no ids.
    const accepted = acceptCriteria(intent(), undefined, T0)
    const resent = proposeIntent(accepted, { criteria: [{ text: 'There is an Export button in the list.' }, { text: 'The CSV has the visible columns and respects the filters.' }, { text: 'It looks tidy.', kind: 'judgement' }, { text: 'An empty list exports only the header.' }] }, 'agent', T1)
    expect(resent.criteria.map(criterion => [criterion.id, criterion.accepted])).toEqual([['C1', true], ['C2', true], ['C3', true], ['C4', false]])
    // A reworded one without an id is a new criterion; the one it replaced is dropped.
    const reworded = proposeIntent(accepted, { criteria: [{ text: 'There is an Export button in the list.' }, { text: 'The CSV has every visible column.' }, { text: 'It looks tidy.' }] }, 'agent', T1)
    expect(reworded.criteria.map(criterion => [criterion.id, criterion.accepted])).toEqual([['C1', true], ['C4', false], ['C3', true]])
    // The same wording twice is two criteria only once: the second is new, and an id named elsewhere is not taken twice.
    const twice = proposeIntent(accepted, { criteria: [{ id: 'C1', text: 'There is an Export button in the list.' }, { text: 'There is an Export button in the list.' }] }, 'agent', T1)
    expect(twice.criteria.map(criterion => criterion.id)).toEqual(['C1', 'C4'])
  })

  it('changes one part of an Intent and leaves every other part as it is written', () => {
    // A phone reads the texts with the machine's paths taken out: it sends only what the person changed there.
    const written = proposeIntent(acceptCriteria(intent(), undefined, T0), { criteria: [{ id: 'C1', text: 'The file /Users/ana/exports/customers.csv is written.' }, { id: 'C2', text: 'The CSV has the visible columns and respects the filters.' }, { id: 'C3', text: 'It looks tidy.' }], openQuestions: [{ question: 'Is /var/tmp fine for the draft?' }, { question: 'Comma or semicolon?' }] }, 'person', T0)
    const answered = changeIntentItem(written, { question: 1, answer: 'Semicolon.' }, 'person', T1)
    expect(answered.openQuestions).toEqual([{ question: 'Is /var/tmp fine for the draft?' }, { question: 'Comma or semicolon?', answer: 'Semicolon.' }])
    expect(changeIntentItem(written, { question: 0, delegated: true }, 'person', T1).openQuestions[0]).toEqual({ question: 'Is /var/tmp fine for the draft?', delegated: true })
    const reworded = changeIntentItem(written, { criterion: 'C2', text: 'The CSV has every column.', kind: 'judgement' }, 'person', T1)
    expect(reworded.criteria.map(criterion => [criterion.id, criterion.text, criterion.kind])).toEqual([['C1', 'The file /Users/ana/exports/customers.csv is written.', 'checkable'], ['C2', 'The CSV has every column.', 'judgement'], ['C3', 'It looks tidy.', 'judgement']])
    // Only its kind, only its text, one more, one less: the others never move.
    expect(changeIntentItem(written, { criterion: 'C3', kind: 'checkable' }, 'person', T1).criteria[2]).toMatchObject({ id: 'C3', text: 'It looks tidy.', kind: 'checkable' })
    expect(changeIntentItem(written, { text: 'An empty list exports only the header.' }, 'agent', T1).criteria.map(criterion => [criterion.id, criterion.accepted])).toEqual([['C1', true], ['C2', true], ['C3', true], ['C4', false]])
    expect(changeIntentItem(written, { criterion: 'C1', remove: true }, 'person', T1).criteria.map(criterion => criterion.id)).toEqual(['C2', 'C3'])
    expect(changeIntentItem(written, { criterion: 'C1', remove: true }, 'person', T1).openQuestions).toEqual(written.openQuestions)
    // What cannot be read says how to send it; a saved Spec changes through amendments.
    expect(code(() => changeIntentItem(written, { criterion: 'C9', text: 'x' }, 'person', T1))).toBe('unknown-criterion')
    expect(code(() => changeIntentItem(written, { question: 5, answer: 'x' }, 'person', T1))).toBe('missing-field')
    expect(code(() => changeIntentItem(written, { criterion: 'C1' }, 'person', T1))).toBe('missing-field')
    expect(code(() => changeIntentItem(written, {}, 'person', T1))).toBe('missing-field')
    expect(code(() => changeIntentItem(written, 'C1', 'person', T1))).toBe('missing-field')
    expect(code(() => changeIntentItem(saved(), { criterion: 'C1', text: 'x' }, 'person', T1))).toBe('not-an-intent')
  })

  it('reads the options of a question and how a criterion will be shown, within what a person can take in', () => {
    const loose = (input: unknown): SpecRecord => proposeIntent(newIntent(1, T0), input as Parameters<typeof proposeIntent>[1], 'agent', T0)
    expect(loose({ openQuestions: [{ question: 'Comma or semicolon?', options: ['Comma', { text: 'Semicolon', recommended: true, criteria: 'Semicolons.' }, { text: 'Tab', recommended: true }, 'Comma'], changes: 'Who can open it.' }] }).openQuestions)
      .toEqual([{ question: 'Comma or semicolon?', options: [{ text: 'Comma' }, { text: 'Semicolon', recommended: true, criteria: [{ text: 'Semicolons.' }] }, { text: 'Tab' }], changes: 'Who can open it.' }])
    // One option is nothing to choose from; more than four are too many.
    expect(loose({ openQuestions: [{ question: 'Comma?', options: ['Comma'] }] }).openQuestions).toEqual([{ question: 'Comma?' }])
    expect(code(() => loose({ openQuestions: [{ question: 'Which?', options: ['a', 'b', 'c', 'd', 'e'] }] }))).toBe('too-many')
    expect(code(() => loose({ openQuestions: [{ question: 'Which?', options: 'a or b' }] }))).toBe('missing-field')
    // What only Specrails writes is not taken from whoever sends the question.
    expect(loose({ openQuestions: [{ question: 'Comma?', answer: 'Yes', settledBy: 'person', said: { text: 'yes' }, wrote: [] }] }).openQuestions).toEqual([{ question: 'Comma?', answer: 'Yes' }])
    expect(loose({ criteria: [{ text: 'It exports.', shown: ' A test. ' }, { text: 'It is tidy.', shown: '' }] }).criteria.map(criterion => criterion.shown)).toEqual(['A test.', undefined])
    expect(code(() => loose({ criteria: [{ text: 'It exports.', shown: 'x'.repeat(301) }] }))).toBe('too-long')
  })

  it('says what is missing', () => {
    expect(mechanicalProblems(newIntent(1, T0))).toEqual(['It has no title.', 'It does not say what problem it solves.', 'It does not say what will be true when it is done.', 'It has no acceptance criterion: at least one is needed.'])
    const asked = proposeIntent(acceptCriteria(intent(), undefined, T0), { openQuestions: [{ question: 'Comma or semicolon?' }, { question: 'Which encoding?', delegated: true }, { question: 'All columns?', answer: 'Only the visible ones.' }] }, 'agent', T0)
    expect(mechanicalProblems(asked)).toEqual(['1 open question is neither answered nor delegated.'])
  })

  it('reads a criterion or an open question as a sentence or as an object, and says how to send what it cannot read', () => {
    // What a real agent sent the first time it defined an Intent: questions as plain sentences, then as { text }.
    const loose = (input: unknown): SpecRecord => proposeIntent(newIntent(1, T0), input as Parameters<typeof proposeIntent>[1], 'agent', T0)
    expect(loose({ openQuestions: ['Comma or semicolon?', { text: 'Which encoding?' }, { question: 'All columns?', answer: 'Only the visible ones.' }, { question: 'Header row?', answer: null, delegated: true }] }).openQuestions)
      .toEqual([{ question: 'Comma or semicolon?' }, { question: 'Which encoding?' }, { question: 'All columns?', answer: 'Only the visible ones.' }, { question: 'Header row?', delegated: true }])
    expect(loose({ openQuestions: 'Only one question?' }).openQuestions).toEqual([{ question: 'Only one question?' }])
    expect(loose({ criteria: ['There is an Export button.', { text: 'It looks tidy.', kind: 'judgement' }, { text: 'It is fast.', kind: 'observable' }] }).criteria.map(criterion => [criterion.id, criterion.text, criterion.kind]))
      .toEqual([['C1', 'There is an Export button.', 'checkable'], ['C2', 'It looks tidy.', 'judgement'], ['C3', 'It is fast.', 'checkable']])
    expect(loose({ constraints: 'No new dependency.', outOfScope: ['Excel format.'] })).toMatchObject({ constraints: ['No new dependency.'], outOfScope: ['Excel format.'] })
    // A form nobody can read is refused with the way to send it.
    const refusal = (input: unknown): string => { try { loose(input) } catch (error) { return (error as Error).message } return 'no error' }
    expect(refusal({ openQuestions: [{ ask: 'What?' }] })).toBe('An open question is sent as a sentence, or as { question, options?: [{ text, recommended?: true, criteria?, drop?, outcome?, seeing? }], changes?, answer?, delegated? }.')
    expect(refusal({ openQuestions: [42] })).toBe('An open question is sent as a sentence, or as { question, options?: [{ text, recommended?: true, criteria?, drop?, outcome?, seeing? }], changes?, answer?, delegated? }.')
    expect(refusal({ openQuestions: { question: 'Not a list' } })).toBe('The open questions must be a list. An open question is sent as a sentence, or as { question, options?: [{ text, recommended?: true, criteria?, drop?, outcome?, seeing? }], changes?, answer?, delegated? }.')
    expect(refusal({ criteria: [{ wording: 'A button.' }] })).toBe('A criterion is sent as a sentence, or as { id?, text, shown?, kind?: checkable | judgement, answers?: [reader\'s mark ids it answers] }.')
    expect(refusal({ criteria: { text: 'Not a list' } })).toBe('The criteria must be a list. A criterion is sent as a sentence, or as { id?, text, shown?, kind?: checkable | judgement, answers?: [reader\'s mark ids it answers] }.')
    expect(refusal({ constraints: 7 })).toBe('The constraints must be a list of lines')
  })

  it('is read once in full, and afterwards only where it changed', () => {
    const accepted = acceptCriteria(intent(), undefined, T0)
    expect(readerScope(accepted, hash)).toEqual({ full: true, body: true, criteria: ['C1', 'C2', 'C3'] })
    const marked = applyReaderPass(accepted, [{ about: 'criterion', criterionId: 'C3', text: '"tidy" cannot be observed.', suggestion: 'Columns are aligned and nothing overlaps at 1280 px.' }, { about: 'coverage', text: 'Nothing says what happens with an empty list.' }], hash, T0)
    expect(marked.marks.map(mark => [mark.id, mark.state])).toEqual([['M1', 'open'], ['M2', 'open']])
    expect(readerScope(marked, hash)).toEqual({ full: false, body: false, criteria: [] })
    expect(code(() => saveSpec(marked, T1))).toBe('not-sufficient')
    // Rewording the criterion resolves its mark and puts only that criterion back in front of the reader.
    const reworded = proposeIntent(marked, { criteria: [{ id: 'C1', text: marked.criteria[0]!.text }, { id: 'C2', text: marked.criteria[1]!.text }, { id: 'C3', text: 'Columns are aligned at 1280 px.', kind: 'checkable' }] }, 'person', T1)
    expect(reworded.marks.map(mark => mark.state)).toEqual(['resolved', 'open'])
    expect(readerScope(reworded, hash)).toEqual({ full: false, body: false, criteria: ['C3'] })
    // A criterion that is added or dropped reopens the question of coverage, so the body is read again.
    const fewer = proposeIntent(applyReaderPass(reworded, [], hash, T1), { criteria: [{ id: 'C1', text: marked.criteria[0]!.text }, { id: 'C3', text: 'Columns are aligned at 1280 px.' }] }, 'person', T1)
    expect(readerScope(fewer, hash)).toEqual({ full: false, body: true, criteria: [] })
    // The other mark is dismissed by the person: it stays written and no longer blocks.
    const dismissed = dismissMark(applyReaderPass(reworded, [], hash, T1), 'M2', T1)
    expect(saveSpec(dismissed, T1)).toMatchObject({ state: 'saved', savedAt: T1 })
    expect(dismissed.marks[1]).toMatchObject({ state: 'dismissed', dismissedAt: T1 })
  })

  it('lets the person answer a question the reader asked, or leave it to the agent, as a settled open question', () => {
    const marked = applyReaderPass(acceptCriteria(intent(), undefined, T0), [{ about: 'question', text: 'Which key stores the best time?' }, { about: 'question', text: 'Is the list sorted?' }, { about: 'criterion', criterionId: 'C3', text: '"tidy" cannot be observed.' }], hash, T0)
    const answered = answerMark(marked, 'M1', { answer: '  best-time  ' }, T1)
    const delegated = answerMark(answered, 'M2', { delegated: true }, T1)
    expect(delegated.openQuestions).toEqual([{ question: 'Which key stores the best time?', answer: 'best-time' }, { question: 'Is the list sorted?', delegated: true }])
    expect(delegated.marks.map(mark => [mark.id, mark.state])).toEqual([['M1', 'resolved'], ['M2', 'resolved'], ['M3', 'open']])
    expect(mechanicalProblems(delegated)).toEqual([])
    // Only an open question of the reader, with an answer, on an Intent.
    expect(code(() => answerMark(delegated, 'M3', { answer: 'x' }, T1))).toBe('invalid-state')
    expect(code(() => answerMark(delegated, 'M1', { answer: 'again' }, T1))).toBe('invalid-state')
    expect(code(() => answerMark(delegated, 'M9', { answer: 'x' }, T1))).toBe('unknown-mark')
    expect(code(() => answerMark(marked, 'M1', { answer: '   ' }, T1))).toBe('missing-field')
    expect(code(() => answerMark(saved(), 'M1', { answer: 'x' }, T1))).toBe('not-an-intent')
  })

  it('settles a mark with the criterion the agent adds or rewords for it, which still waits for the person', () => {
    const accepted = acceptCriteria(intent(), undefined, T0)
    const marked = applyReaderPass(accepted, [{ about: 'coverage', text: 'Nothing says what happens with an empty list.' }, { about: 'question', text: 'Which key stores the best time?' }, { about: 'criterion', criterionId: 'C3', text: '"tidy" cannot be observed.' }], hash, T0)
    const kept = marked.criteria.map(criterion => ({ id: criterion.id, text: criterion.text }))
    // A new criterion answers the coverage mark: the mark is settled, the wording is the agent's and waits.
    const added = proposeIntent(marked, { criteria: [...kept, { text: 'An empty list shows "Nothing yet".', answers: ['M1'] }] }, 'agent', T1)
    expect(added.marks.map(mark => [mark.id, mark.state, mark.answeredBy])).toEqual([['M1', 'resolved', 'C4'], ['M2', 'open', undefined], ['M3', 'open', undefined]])
    expect(added.criteria.find(criterion => criterion.id === 'C4')).toMatchObject({ accepted: false, proposedBy: 'agent' })
    // One reworded criterion answers a mark of another kind too, as one item.
    const reworded = changeIntentItem(added, { criterion: 'C2', text: 'The best time is kept apart from the score records.', answers: 'M2' }, 'agent', T1)
    expect(reworded.marks.find(mark => mark.id === 'M2')).toMatchObject({ state: 'resolved', answeredBy: 'C2' })
    // A criterion this change leaves as it was answers nothing: the person judges and dismisses.
    expect(code(() => proposeIntent(reworded, { criteria: reworded.criteria.map(criterion => criterion.id === 'C1' ? { id: 'C1', text: criterion.text, answers: ['M3'] } : { id: criterion.id, text: criterion.text }) }, 'agent', T1))).toBe('invalid-state')
    expect(code(() => changeIntentItem(reworded, { text: 'Anything else.', answers: ['M9'] }, 'agent', T1))).toBe('unknown-mark')
    // Nothing else moves: the reworded criterion's own marks resolve as before.
    expect(reworded.marks.find(mark => mark.id === 'M3')!.state).toBe('open')
  })

  it('cannot be saved without having been read, nor built before it is saved', () => {
    const accepted = acceptCriteria(intent(), undefined, T0)
    expect(code(() => saveSpec(accepted, T1))).toBe('not-sufficient')
    expect(code(() => startBuilding(accepted, 'live', T1))).toBe('not-saved')
    expect(code(() => recordDecision(accepted, { text: 'x', reason: 'y', by: 'agent' }, T1))).toBe('not-saved')
  })

  it('comes out of a card from before criteria existed', () => {
    const record = intentFromLegacy(12, T0, { title: 'Old spec', description: 'Long text.', intent: { problem: 'P', outcome: 'O', successSignals: ['Users export.'], constraints: ['Keep API.'] }, nonGoals: ['No Excel.'] })
    expect(record).toMatchObject({ id: 12, state: 'intent', problem: 'P', outcome: 'O', constraints: ['Keep API.'], outOfScope: ['No Excel.'] })
    expect(record.criteria).toEqual([{ id: 'C1', text: 'Users export.', kind: 'checkable', accepted: false, proposedBy: 'agent' }])
  })
})

describe('the repositories a Spec is built in', () => {
  const REPOS = [{ id: 'r-app', name: 'App' }, { id: 'r-api', name: 'Api' }]
  it('are named by name or id, in any case, each once; a name the project lacks is refused with the ones it has', () => {
    expect(resolveRepositories(['api', 'R-APP', 'Api'], REPOS)).toEqual(['r-api', 'r-app'])
    expect(resolveRepositories('App', REPOS)).toEqual(['r-app'])
    expect(code(() => resolveRepositories(['Web'], REPOS))).toBe('not-a-repository')
    expect(code(() => resolveRepositories(3, REPOS))).toBe('missing-field')
  })

  it('have to be named only in a project with several, and are changed by the person until the work starts', () => {
    expect([repositoriesToName(undefined), repositoriesToName([REPOS[0]!]), repositoriesToName(REPOS)]).toEqual([false, false, true])
    expect(mechanicalProblems(saved())).not.toContainEqual(expect.stringContaining('repositories'))
    expect(setRepositories(saved(), ['r-api'], T1)).toMatchObject({ repositoryIds: ['r-api'], updatedAt: T1 })
    expect(code(() => setRepositories(saved(), [], T1))).toBe('missing-field')
    const building = startBuilding(saved(), 'live', T1)
    expect(code(() => setRepositories(building, ['r-api'], T1))).toBe('invalid-state')
  })
})

describe('a saved Spec', () => {
  it('no longer takes a new wording: only amendments', () => {
    expect(code(() => proposeIntent(saved(), { title: 'Other' }, 'person', T1))).toBe('not-an-intent')
  })

  it('records decisions with a stable id and refuses one without its reason', () => {
    const first = recordDecision(saved(), { text: 'Comma as separator.', reason: 'It is the standard.', by: 'agent', criteria: ['C2'] }, T1)
    expect(first.decision).toMatchObject({ id: 'D1', by: 'agent', criteria: ['C2'] })
    expect(recordDecision(first.record, { text: 'UTF-8 with BOM.', reason: 'Excel opens it.', by: 'agent' }, T1).decision.id).toBe('D2')
    expect(code(() => recordDecision(saved(), { text: 'x', reason: ' ', by: 'agent' }, T1))).toBe('reason-required')
    expect(code(() => recordDecision(saved(), { text: 'x', reason: 'y', by: 'agent', criteria: ['C9'] }, T1))).toBe('unknown-criterion')
  })

  /** With what the agent decided while it was defined, and the person agreed to; `turned`: their own way instead. */
  const agreed = (mode: 'live' | 'alone', turned = false): SpecRecord => {
    const defined: SpecDecision = { id: 'D1', text: 'The file is called customers.csv.', reason: 'Short.', at: T0, by: 'agent', defining: true, ...(turned ? { turned: { text: 'It has the date in its name.', reason: '', at: T0 } } : {}) }
    return startBuilding({ ...saved(), decisions: [defined], counters: { ...saved().counters, D: 1 } }, mode, T1)
  }
  const words = { text: 'better with the date in the name', at: T1, messageId: 'm1' }

  it('lets a decision take the place of an earlier one, which stays written and holds no more', () => {
    const first = recordDecision(agreed('alone'), { text: 'The separator is a comma.', reason: 'The usual one.', by: 'agent' }, T1).record
    const { record, decision } = recordDecision(first, { text: 'The separator is a semicolon.', reason: 'Their spreadsheet opens it like that.', by: 'agent', replaces: ['D2'] }, T1)
    expect(decision).toMatchObject({ id: 'D3', replaces: ['D2'] })
    expect(record.decisions.map(item => [item.id, item.replacedBy])).toEqual([['D1', undefined], ['D2', 'D3'], ['D3', undefined]])
    expect(decisionsInForce(record).map(item => item.id)).toEqual(['D1', 'D3'])
    // The one that holds is the one to name, and only one there is.
    expect(code(() => recordDecision(record, { text: 'A tab.', reason: 'Shorter.', by: 'agent', replaces: ['D2'] }, T1))).toBe('invalid-state')
    expect(code(() => recordDecision(record, { text: 'A tab.', reason: 'Shorter.', by: 'agent', replaces: ['D9'] }, T1))).toBe('unknown-decision')
    expect(renderSpecMarkdown(record, DEFAULT_SPEC_RULES)).toContain('~~The separator is a comma.~~ _(replaced by D3)_')
  })

  it('replaces what they agreed to with their words while they are present, and what is their own never without them', () => {
    const other = { text: 'Its name has the date.', reason: 'Two exports in a day.', by: 'agent' as const, replaces: ['D1'] }
    expect(code(() => recordDecision(agreed('live'), other, T1))).toBe('person-only')
    expect(recordDecision(agreed('live'), { ...other, by: 'person', said: words }, T1)).toMatchObject({ decision: { by: 'person', said: words }, record: { decisions: [{ replacedBy: 'D2' }, {}] } })
    // Alone nobody can be asked: it is replaced with its reason, as a criterion is amended, unless it is theirs.
    expect(recordDecision(agreed('alone'), other, T1).record.decisions[0]!.replacedBy).toBe('D2')
    expect(code(() => recordDecision(agreed('alone', true), other, T1))).toBe('person-only')
  })

  it('takes a decision away with the amendment that undoes it, once that applies', () => {
    const asked = { change: 'changed' as const, criterionId: 'C1', text: 'The Export button asks for the name of the file.', reason: 'They want to choose it.', replaces: ['D1'] }
    const waiting = amend(agreed('live'), { ...asked, by: 'agent' }, 'live', T1)
    expect([waiting.amendment.replaces, waiting.record.decisions[0]!.replacedBy]).toEqual([['D1'], undefined])
    expect(decideAmendment(waiting.record, 'A1', false, T1).decisions[0]!.replacedBy).toBeUndefined()
    expect(decideAmendment(waiting.record, 'A1', true, T1).decisions[0]!.replacedBy).toBe('A1')
    expect(amend(agreed('live'), { ...asked, by: 'person', said: words }, 'live', T1).record.decisions[0]!.replacedBy).toBe('A1')
    expect(code(() => amend(agreed('alone', true), { ...asked, by: 'agent' }, 'alone', T1))).toBe('person-only')
  })

  it('keeps what was left empty for the person to fill in before it is published', () => {
    const empty = recordDecision(agreed('alone'), { text: 'The page leaves the phone of the shop empty (config/shop.json, phone).', reason: 'Only they know it.', by: 'agent', beforePublishing: true }, T1).record
    expect(toFillIn(empty).map(item => item.id)).toEqual(['D2'])
    // They fill it in themselves, or whoever builds it writes what they gave.
    const filled = fillIn(empty, 'D2', true, T1)
    expect([toFillIn(filled), filled.decisions[1]!.filledIn]).toEqual([[], { at: T1 }])
    expect(toFillIn(fillIn(filled, 'D2', false, T1)).map(item => item.id)).toEqual(['D2'])
    expect(toFillIn(recordDecision(empty, { text: 'The phone is the one they gave.', reason: 'They wrote it.', by: 'person', said: words, replaces: ['D2'] }, T1).record)).toEqual([])
    expect(code(() => fillIn(empty, 'D1', true, T1))).toBe('unknown-decision')
    expect(renderSpecMarkdown(empty, DEFAULT_SPEC_RULES)).toContain('## To fill in before it is published\n\n- **D2** The page leaves the phone')
  })

  it('stops at whatever its user would suffer, and keeps why something that takes a minute was left', () => {
    const finding = { blocking: false, about: 'defect' as const, text: 'Pressing Export twice sends two mails.' }
    const { record, round } = applyReview(saved(), { kind: 'full', candidateHash: 'aa', summary: 'Almost.', findings: [{ ...finding, harm: 'twice' }, { ...finding, text: 'The empty list says nothing.', quick: true }] }, T1)
    expect(round.approved).toBe(false)
    expect(openFindings(record, true)).toMatchObject([{ id: 'R1', harm: 'twice' }])
    const left = leaveFindings(record, [{ id: 'R2', reason: 'The outcome says that it stays blank.' }], T1)
    expect(left.findings[1]).toMatchObject({ quick: true, left: 'The outcome says that it stays blank.', state: 'open' })
    expect(code(() => leaveFindings(record, [{ id: 'R1', reason: 'Nobody presses twice.' }], T1))).toBe('invalid-state')
    expect(code(() => leaveFindings(record, [{ id: 'R7', reason: 'No.' }], T1))).toBe('unknown-finding')
    expect(code(() => leaveFindings(record, [{ id: 'R2', reason: ' ' }], T1))).toBe('reason-required')
  })

  it('applies an amendment at once when the agent is alone, and waits for the person when it is not', () => {
    const alone = amend(saved(), { change: 'changed', criterionId: 'C2', text: 'The CSV has every column.', reason: 'Visible columns are not known server-side.', by: 'agent' }, 'alone', T1)
    expect(alone.amendment).toMatchObject({ id: 'A1', state: 'applied', before: 'The CSV has the visible columns and respects the filters.', after: 'The CSV has every column.' })
    expect(alone.record.criteria[1]!.text).toBe('The CSV has every column.')
    const live = amend(saved(), { change: 'added', text: 'It exports 10,000 customers in under 10 seconds.', reason: 'Size was not covered.', by: 'agent' }, 'live', T1)
    expect(live.amendment).toMatchObject({ id: 'A1', criterionId: 'C4', state: 'pending' })
    expect(live.record.criteria.map(criterion => criterion.id)).toEqual(['C1', 'C2', 'C3'])
    expect(decideAmendment(live.record, 'A1', true, T1).criteria.map(criterion => criterion.id)).toEqual(['C1', 'C2', 'C3', 'C4'])
    expect(decideAmendment(live.record, 'A1', false, T1)).toMatchObject({ amendments: [{ state: 'rejected' }] })
    // The person's own amendment needs nobody's answer.
    expect(amend(saved(), { change: 'retired', criterionId: 'C3', reason: 'Not needed.', by: 'person' }, 'live', T1).amendment.state).toBe('applied')
  })

  it('takes what the person asked for in their words at once, with how it will be shown', () => {
    const said = { text: 'Put the date in the name of the file', at: T1, messageId: '31' }
    const asked = amend(saved(), { change: 'added', text: 'The file name has the date.', shown: 'A test on the name.', reason: 'They asked on seeing it.', by: 'person', said }, 'live', T1)
    expect(asked.amendment).toMatchObject({ state: 'applied', by: 'person', shown: 'A test on the name.', said })
    expect(asked.record.criteria.at(-1)).toMatchObject({ id: 'C4', accepted: true, proposedBy: 'person', shown: 'A test on the name.' })
    // Asked by the agent, how it is shown waits with the rest; a criterion that says nothing of it keeps what it had.
    const pending = amend(asked.record, { change: 'changed', criterionId: 'C4', text: 'The file name starts with the date.', shown: 'By hand.', reason: 'r', by: 'agent' }, 'live', T1)
    expect(pending.record.criteria.at(-1)).toMatchObject({ text: 'The file name has the date.', shown: 'A test on the name.' })
    expect(decideAmendment(pending.record, pending.amendment.id, true, T1).criteria.at(-1)).toMatchObject({ text: 'The file name starts with the date.', shown: 'By hand.' })
    expect(amend(asked.record, { change: 'changed', criterionId: 'C4', text: 'The file name ends with the date.', reason: 'r', by: 'person' }, 'live', T1).record.criteria.at(-1)).toMatchObject({ shown: 'A test on the name.' })
  })

  it('forgets that its building could not start once it starts', () => {
    const waiting: SpecRecord = { ...saved(), notStarted: { mode: 'live', reason: 'There is no room on the disk.', at: T1 } }
    expect(startBuilding(waiting, 'live', T1)).not.toHaveProperty('notStarted')
  })

  it('refuses an amendment without a reason, of an unknown criterion, or that leaves no criterion', () => {
    expect(code(() => amend(saved(), { change: 'retired', criterionId: 'C1', reason: '', by: 'agent' }, 'alone', T1))).toBe('reason-required')
    expect(code(() => amend(saved(), { change: 'changed', criterionId: 'C8', text: 'x', reason: 'y', by: 'agent' }, 'alone', T1))).toBe('unknown-criterion')
    let record = saved()
    record = amend(record, { change: 'retired', criterionId: 'C1', reason: 'r', by: 'agent' }, 'alone', T1).record
    record = amend(record, { change: 'retired', criterionId: 'C2', reason: 'r', by: 'agent' }, 'alone', T1).record
    expect(activeCriteria(record).map(criterion => criterion.id)).toEqual(['C3'])
    expect(code(() => amend(record, { change: 'retired', criterionId: 'C3', reason: 'r', by: 'agent' }, 'alone', T1))).toBe('last-criterion')
    // A retired criterion keeps its id; the next one added does not take it.
    expect(amend(record, { change: 'added', text: 'New one.', reason: 'r', by: 'agent' }, 'alone', T1).amendment.criterionId).toBe('C4')
  })

  it('takes the proof that fits each kind of criterion', () => {
    const command = { repositoryId: 'app', command: 'npx', args: ['vitest', 'run', 'export.test.ts'] }
    const proven = registerProof(saved(), { criterionId: 'C1', kind: 'test', command }, T1)
    expect(proven.proofs).toEqual([{ criterionId: 'C1', kind: 'test', command, registeredAt: T1 }])
    expect(code(() => registerProof(saved(), { criterionId: 'C1', kind: 'note', note: 'Look at it.' }, T1))).toBe('proof-mismatch')
    expect(code(() => registerProof(saved(), { criterionId: 'C3', kind: 'test', command }, T1))).toBe('proof-mismatch')
    expect(code(() => registerProof(saved(), { criterionId: 'C1', kind: 'test' }, T1))).toBe('missing-field')
    expect(code(() => registerProof(saved(), { criterionId: 'C9', kind: 'test', command }, T1))).toBe('unknown-criterion')
    expect(registerProof(saved(), { criterionId: 'C3', kind: 'note', note: 'Open the list; nothing should overlap.' }, T1).proofs[0]).toMatchObject({ kind: 'note' })
    // A proof of a criterion whose wording changes has to be shown again.
    const passed = markProofsPassed(proven, ['C1'], 'hash-1', T1)
    expect(passed.proofs[0]).toMatchObject({ passedOn: 'hash-1' })
    expect(amend(passed, { change: 'changed', criterionId: 'C1', text: 'Other.', reason: 'r', by: 'person' }, 'live', T1).record.proofs[0]!.passedOn).toBeUndefined()
  })

  it('lists what stands between it and a delivery, in the gate’s order', () => {
    const command = { repositoryId: 'app', command: 'npm', args: ['test'] }
    let record = saved()
    expect(deliveryGaps(record, 'h1', undefined).map(gap => gap.kind)).toEqual(['proof', 'verification', 'review'])
    record = registerProof(registerProof(registerProof(record, { criterionId: 'C1', kind: 'test', command }, T1), { criterionId: 'C2', kind: 'test', command }, T1), { criterionId: 'C3', kind: 'note', note: 'Look.' }, T1)
    expect(deliveryGaps(record, 'h1', { candidateHash: 'h0', deliverable: true, status: 'passed' }).map(gap => gap.kind)).toEqual(['verification', 'review'])
    expect(deliveryGaps(record, 'h1', { candidateHash: 'h1', deliverable: false, status: 'failed' })[0]).toMatchObject({ kind: 'verification', text: expect.stringContaining('failed') })
    const reviewed = applyReview(record, { kind: 'full', candidateHash: 'h1', summary: 'One problem.', findings: [{ blocking: true, about: 'proof', ref: 'C2', text: 'The test does not check the filters.', file: 'export.test.ts', line: 12 }, { blocking: false, about: 'defect', text: 'A typo.' }] }, T1)
    expect(reviewed.round).toMatchObject({ round: 1, approved: false })
    expect(deliveryGaps(reviewed.record, 'h1', { candidateHash: 'h1', deliverable: true, status: 'passed' })).toEqual([{ kind: 'findings', refs: ['R1'], text: 'R1 is a review finding that blocks.' }])
    const checked = applyReview(reviewed.record, { kind: 'check', candidateHash: 'h2', summary: 'Fixed.', findings: [], closed: ['R1'] }, T1)
    expect(checked.round.approved).toBe(true)
    expect(openFindings(checked.record).map(finding => finding.id)).toEqual(['R2'])
    expect(deliveryGaps(checked.record, 'h2', { candidateHash: 'h2', deliverable: true, status: 'passed' })).toEqual([])
    // Content that moves after the review needs to be looked at again.
    expect(deliveryGaps(checked.record, 'h3', { candidateHash: 'h3', deliverable: true, status: 'passed' }).map(gap => gap.kind)).toEqual(['review'])
    const pending = amend(checked.record, { change: 'added', text: 'More.', reason: 'r', by: 'agent' }, 'live', T1).record
    expect(deliveryGaps(pending, 'h2', { candidateHash: 'h2', deliverable: true, status: 'passed' }).map(gap => gap.kind)).toEqual(['amendment'])
  })

  it('gets one full review and then at most two that only check', () => {
    let record = saved()
    expect(nextReview(record)).toBe('full')
    record = applyReview(record, { kind: 'full', candidateHash: 'h', summary: 's', findings: [{ blocking: true, about: 'defect', text: 'x' }] }, T1).record
    expect(nextReview(record)).toBe('check')
    record = applyReview(record, { kind: 'check', candidateHash: 'h', summary: 's', findings: [] }, T1).record
    expect(nextReview(record)).toBe('check')
    record = applyReview(record, { kind: 'check', candidateHash: 'h', summary: 's', findings: [] }, T1).record
    expect(nextReview(record)).toBe('exhausted')
    // A new full review, which only the person asks for, opens two more checks.
    record = applyReview(record, { kind: 'full', candidateHash: 'h', summary: 's', findings: [] }, T1).record
    expect(nextReview(record)).toBe('check')
  })

  it('carries the project’s rules, and the person can change any of them for it', () => {
    const record = saved()
    expect(effectiveRules(DEFAULT_SPEC_RULES, record.rules)).toEqual(DEFAULT_SPEC_RULES)
    const longer = setRule(record, 'budget', { minutes: 600, spendUsd: 30 }, T1)
    expect(effectiveRules(DEFAULT_SPEC_RULES, longer.rules).budget).toEqual({ minutes: 600, spendUsd: 30 })
    expect(longer.ruleChanges).toEqual([{ at: T1, rule: 'budget', value: { minutes: 600, spendUsd: 30 } }])
    expect(effectiveRules(DEFAULT_SPEC_RULES, setRule(longer, 'noProgress', null, T1).rules).noProgress).toBeNull()
    expect(effectiveRules(DEFAULT_SPEC_RULES, setRule(longer, 'budget', undefined, T1).rules).budget).toEqual(DEFAULT_SPEC_RULES.budget)
    expect(code(() => setRule(record, 'budget', { minutes: -1, spendUsd: null }, T1))).toBe('invalid-rule')
    expect(code(() => setRule(record, 'noProgress', { warnAt: 4, stopAt: 2 }, T1))).toBe('invalid-rule')
    expect(code(() => setRule(record, 'speed', true, T1))).toBe('unknown-rule')
  })

  it('moves from saved to built, stopped, delivered and closed, and shows on the board accordingly', () => {
    let record = saved()
    expect(boardStatus(intent().state)).toBe('draft')
    expect(boardStatus(record.state)).toBe('todo')
    record = startBuilding(record, 'alone', T1, 'conversation-1')
    expect(record).toMatchObject({ state: 'building', mode: 'alone', conversationId: 'conversation-1' })
    record = stopBuilding(record, { rule: 'budget', reason: 'Four hours of work were used.' }, T1)
    expect(record).toMatchObject({ state: 'stopped', stop: { rule: 'budget' } })
    expect(boardStatus(record.state)).toBe('in_progress')
    record = startBuilding(record, 'live', T1)
    expect(record.stop).toBeUndefined()
    record = markDelivered(record, { branch: 'spec/7', prUrl: 'https://example.test/pr/1', commit: 'abc' }, T1)
    expect(record).toMatchObject({ state: 'delivered', delivery: { commits: ['abc'], prUrl: 'https://example.test/pr/1' } })
    // Delivering again after more work adds to the same delivery.
    record = markDelivered(startBuilding(record, 'alone', T1), { commit: 'def' }, T1)
    expect(record).toMatchObject({ state: 'delivered', delivery: { commits: ['abc', 'def'], prUrl: 'https://example.test/pr/1' } })
    expect(boardStatus(record.state)).toBe('on_review')
    expect(closeSpec(record, T1).state).toBe('closed')
    expect(code(() => closeSpec(saved(), T1))).toBe('invalid-state')
    expect(code(() => stopBuilding(saved(), { rule: 'person', reason: 'x' }, T1))).toBe('not-building')
  })

  it('is discarded and taken up again where it was: saved if it had been, an Intent otherwise', () => {
    const stopped = stopBuilding(startBuilding(saved(), 'alone', T1), { rule: 'budget', reason: 'Out of time.' }, T1)
    const restored = restoreSpec(discardSpec(stopped, T1), T1)
    expect(restored).toMatchObject({ state: 'saved', criteria: stopped.criteria, mode: 'alone' })
    expect(restored.stop).toBeUndefined()
    // The yes it had was to a building they gave up: it is not one to building it now.
    const agreed: SpecRecord = { ...stopped, agreed: { at: T1, via: 'app', then: 'alone' }, notStarted: { mode: 'alone', reason: 'x', at: T1 } }, back = restoreSpec(discardSpec(agreed, T1), T1)
    expect([back.agreed, back.notStarted, back.savedAt]).toEqual([undefined, undefined, stopped.savedAt])
    expect(restoreSpec(discardSpec(intent(), T1), T1).state).toBe('intent')
    expect(code(() => restoreSpec(saved(), T1))).toBe('invalid-state')
    expect(code(() => discardSpec(closeSpec(markDelivered(startBuilding(saved(), 'live', T1), { prUrl: 'https://example.test/pr/1' }, T1), T1), T1))).toBe('invalid-state')
  })

  it('follows its card only where a move by hand means something for it', () => {
    const building = startBuilding(saved(), 'live', T1), delivered = markDelivered(building, { prUrl: 'https://example.test/pr/1' }, T1)
    // Where the Spec already is: nothing to do.
    expect(followCardMove(building, 'in_progress', T1)).toBe(building)
    expect(followCardMove(building, 'cancelled', T1).state).toBe('discarded')
    expect(followCardMove(delivered, 'done', T1).state).toBe('closed')
    expect(followCardMove(discardSpec(building, T1), 'todo', T1).state).toBe('saved')
    // Back where its work was, as undoing the move leaves it: a Spec that had stopped is stopped again, with why.
    const stopped = stopBuilding(building, { rule: 'budget', reason: 'Out of time.' }, T1)
    expect(followCardMove(discardSpec(stopped, T1), 'in_progress', T1)).toEqual(stopped)
    expect(followCardMove(discardSpec(stopped, T1), 'todo', T1).state).toBe('saved')
    expect(followCardMove(discardSpec(building, T1), 'in_progress', T1).state).toBe('saved')
    // A Spec is not closed before it is delivered, and its column is not chosen by hand.
    expect(code(() => followCardMove(building, 'done', T1))).toBe('invalid-state')
    expect(code(() => followCardMove(building, 'todo', T1))).toBe('invalid-state')
    expect(code(() => followCardMove(saved(), 'in_progress', T1))).toBe('invalid-state')
  })

  it('reads as a document', () => {
    let record = registerProof(saved(), { criterionId: 'C1', kind: 'test', command: { repositoryId: 'app', command: 'npm', args: ['test'] } }, T1)
    record = recordDecision(record, { text: 'Comma as separator.', reason: 'It is the standard.', by: 'agent' }, T1).record
    record = amend(record, { change: 'retired', criterionId: 'C3', reason: 'Not needed.', by: 'person' }, 'live', T1).record
    const text = renderSpecMarkdown(setRule(record, 'budget', { minutes: 60, spendUsd: null }, T1), DEFAULT_SPEC_RULES)
    expect(text).toContain('# Export customers')
    expect(text).toContain('- **C1** There is an Export button in the list. _(proof: test `npm test`)_')
    expect(text).toContain('~~It looks tidy.~~')
    expect(text).toContain('- **D1** Comma as separator.')
    expect(text).toContain('- **A1** retired C3')
    expect(text).toContain('Budget: 60 minutes, no spend limit (changed for this Spec)')
  })
})
