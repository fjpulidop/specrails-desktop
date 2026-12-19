import { describe, expect, it } from 'vitest'
import { DEFAULT_SPEC_RULES, acceptCriteria, amend, applyReaderPass, applyReview, newIntent, proposeIntent, recordDecision, registerProof, saveSpec, type SpecRecord } from '../../specs/domain/spec-record'
import { REVIEW_FINDING_LIMIT, parseReview, reviewSystemPrompt, reviewUserPrompt, type ReviewMaterial } from './reviewer'

const NOW = '2026-12-18T10:00:00.000Z'
function spec(): SpecRecord {
  let record = proposeIntent(newIntent(7, NOW), { title: 'Export customers', problem: 'People copy the list by hand.', outcome: 'The list can be exported as CSV.',
    criteria: [{ text: 'There is an Export button.' }, { text: 'It exports 10,000 customers in under 5 seconds.' }, { text: 'It looks tidy.', kind: 'judgement' }], constraints: ['No new dependency.'], outOfScope: ['Excel format.'] }, 'person', NOW)
  record = saveSpec(applyReaderPass(acceptCriteria(record, undefined, NOW), [], text => text, NOW), NOW)
  record = registerProof(record, { criterionId: 'C1', kind: 'test', command: { repositoryId: 'app', command: 'npx', args: ['vitest', 'run', 'export.test.ts'] } }, NOW)
  record = registerProof(record, { criterionId: 'C3', kind: 'note', note: 'Open the list: nothing overlaps.' }, NOW)
  record = recordDecision(record, { text: 'Comma as separator.', reason: 'It is the standard.', by: 'agent' }, NOW).record
  return amend(record, { change: 'changed', criterionId: 'C2', text: 'It exports 10,000 customers in under 10 seconds.', reason: 'The query cannot go faster without a new index.', by: 'agent' }, 'alone', NOW).record
}
const material = (over: Partial<ReviewMaterial> = {}): ReviewMaterial => ({ record: spec(), rules: DEFAULT_SPEC_RULES, kind: 'full',
  repositories: [{ id: 'app', name: 'App', path: '/work/app', baseSha: 'a'.repeat(40), changedFiles: ['src/export.ts', 'src/export.test.ts'] }], touchedTests: ['src/list.test.ts'],
  verification: { status: 'passed', counts: { passed: 2, new: 0, preexisting: 1, flaky: 0, environment: 0, 'not-run': 0 }, checks: [{ key: 'C1', kind: 'proof', repositoryId: 'app', command: 'npx', args: ['vitest', 'run', 'export.test.ts'], cwd: '.', class: 'passed', exitCode: 0, durationMs: 1, output: '' },
    { key: 'k', kind: 'check', repositoryId: 'app', command: 'npm', args: ['test'], cwd: '.', class: 'preexisting', detail: 'Fails in exactly the same tests on the unchanged code.', exitCode: 1, durationMs: 1, output: '' }] }, ...over })

describe('the reviewer', () => {
  it('is given the Spec as it was agreed and as it was amended, the work, and what to look at', () => {
    const text = reviewUserPrompt(material())
    expect(text).toContain('Outcome: The list can be exported as CSV.')
    expect(text).toContain('- C1: There is an Export button.\n  Proof: test `npx vitest run export.test.ts` (app)')
    expect(text).toContain('- C2: It exports 10,000 customers in under 10 seconds.\n  Proof: no proof')
    expect(text).toContain('- C3 (for the person to judge): It looks tidy.\n  Proof: a note for the person: Open the list: nothing overlaps.')
    expect(text).toContain('A1 by the agent: changed C2 from "It exports 10,000 customers in under 5 seconds." to "It exports 10,000 customers in under 10 seconds.". Reason: The query cannot go faster')
    expect(text).toContain('D1: Comma as separator. Reason: It is the standard.')
    expect(text).toContain('Run `git diff ' + 'a'.repeat(40) + '` there to see it.')
    expect(reviewUserPrompt(material({ repositories: [{ id: 'app', name: 'App', path: '/work/app', baseSha: 'a'.repeat(40), changedFiles: ['src/export.ts'], diffFile: '/home/specs/7/reviews/1/app.diff' }] }))).toContain('The whole diff is in the file /home/specs/7/reviews/1/app.diff: read it.')
    expect(text).toContain('Tests that existed before and were modified or removed:\n- src/list.test.ts')
    expect(text).toContain('nothing passes by deleting or disabling a test')
    expect(text).toContain('- npm test: preexisting (Fails in exactly the same tests on the unchanged code.)')
    expect(text).not.toContain('Findings still open')
    expect(reviewUserPrompt(material({ rules: { ...DEFAULT_SPEC_RULES, keepTheBar: false } }))).toContain('The person allowed changing or removing tests')
  })

  it('is told, in a check, to settle what it already found and to look only at what changed', () => {
    const reviewed = applyReview(spec(), { kind: 'full', candidateHash: 'h', summary: 's', findings: [{ blocking: true, about: 'proof', ref: 'C1', text: 'The test does not click the button.', file: 'src/export.test.ts', line: 8 }] }, NOW).record
    const text = reviewUserPrompt(material({ record: reviewed, kind: 'check', openFindings: reviewed.findings, changedSinceLastReview: ['src/export.test.ts'] }))
    expect(text).toContain('# Findings still open:\n- R1 (blocks) about C1: The test does not click the button. [src/export.test.ts:8]')
    expect(text).toContain('Files that changed since the last review:\n- src/export.test.ts')
    expect(reviewSystemPrompt('check')).toContain('You may open a new finding only about a file that changed since the last review')
    expect(reviewSystemPrompt('full')).toContain('This is the full review.')
    expect(reviewSystemPrompt('full')).toContain('an amendment is never a blocking finding')
    for (const kind of ['full', 'check'] as const) expect(reviewSystemPrompt(kind)).toContain('in the language the specification is written in')
  })

  it('has its answer read as findings, and an amendment never blocks', () => {
    const answer = 'Review:\n{"summary":"One criterion is not shown.","resolved":[],"findings":[{"blocking":true,"about":"proof","ref":"C1","text":"The test does not click the button.","file":"src/export.test.ts","line":8},{"blocking":true,"about":"amendment","ref":"A1","text":"It doubles the time allowed."},{"blocking":false,"about":"nonsense","text":"A typo."},{"blocking":true,"about":"defect","text":""}]}'
    expect(parseReview(answer, { kind: 'full' })).toEqual({ summary: 'One criterion is not shown.', closed: [], dropped: 0, findings: [
      { blocking: true, about: 'proof', ref: 'C1', text: 'The test does not click the button.', file: 'src/export.test.ts', line: 8 },
      { blocking: false, about: 'amendment', ref: 'A1', text: 'It doubles the time allowed.' }, { blocking: false, about: 'defect', text: 'A typo.' }] })
    const many = JSON.stringify({ summary: 's', findings: Array.from({ length: 20 }, (_, index) => ({ blocking: true, about: 'defect', text: `d${index}` })) })
    expect(parseReview(many, { kind: 'full' })).toMatchObject({ dropped: 20 - REVIEW_FINDING_LIMIT })
    expect(parseReview(many, { kind: 'full' })!.findings).toHaveLength(REVIEW_FINDING_LIMIT)
  })

  it('cannot, in a check, open a finding about what did not change, nor close one that is not open', () => {
    const open = [{ id: 'R1', blocking: true, about: 'proof' as const, text: 'x', state: 'open' as const, openedIn: 1 }]
    const answer = JSON.stringify({ summary: 'Fixed.', resolved: ['R1', 'R9', 'R1'], findings: [{ blocking: true, about: 'defect', text: 'New problem in the fix.', file: 'src/export.test.ts', line: 3 }, { blocking: true, about: 'defect', text: 'Something else I noticed.', file: 'src/other.ts' }, { blocking: true, about: 'criterion', ref: 'C2', text: 'No file named.' }] })
    expect(parseReview(answer, { kind: 'check', openFindings: open, changedSinceLastReview: ['app/src/export.test.ts'] })).toEqual({ summary: 'Fixed.', closed: ['R1'], dropped: 2, findings: [{ blocking: true, about: 'defect', text: 'New problem in the fix.', file: 'src/export.test.ts', line: 3 }] })
  })

  it('treats an answer that is not the JSON asked for as a failed review, never as an approval', () => {
    expect(parseReview('Looks good to me.', { kind: 'full' })).toBeUndefined()
    expect(parseReview('{"findings":[]}', { kind: 'full' })).toBeUndefined()
    expect(parseReview('{"summary":"ok"}', { kind: 'full' })).toBeUndefined()
    expect(parseReview('{"summary":"ok","findings":[]}', { kind: 'full' })).toEqual({ summary: 'ok', findings: [], closed: [], dropped: 0 })
  })
})
