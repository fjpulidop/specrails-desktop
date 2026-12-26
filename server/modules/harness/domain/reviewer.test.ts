import { describe, expect, it } from 'vitest'
import { DEFAULT_SPEC_RULES, HARMS, acceptCriteria, amend, applyReaderPass, applyReview, leaveFindings, newIntent, proposeIntent, recordDecision, registerProof, saveSpec, type SpecRecord } from '../../specs/domain/spec-record'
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

  it('is given what was answered and decided with the person, how each criterion was to be shown, and which test shows it', () => {
    const record = spec(), criteria = record.criteria.map(criterion => criterion.id === 'C1' ? { ...criterion, shown: 'A test that clicks it.' } : criterion)
    const text = reviewUserPrompt(material({ record: { ...record, criteria, seeing: 'Customers, above the list.', openQuestions: [{ question: 'Comma or semicolon?', answer: 'Comma.' }, { question: 'Its name?', delegated: true }],
      proofs: record.proofs.map(proof => proof.criterionId === 'C1' ? { ...proof, note: 'exports the list' } : proof), decisions: [...record.decisions, { id: 'D2', text: 'The file has a header.', reason: 'Spreadsheets need it.', by: 'agent', at: NOW, defining: true }],
      marks: [{ id: 'M1', kind: 'gap', text: 'Which rows?', state: 'resolved', settled: { by: 'agent', text: 'The ones shown.', where: 'src/list.ts', at: NOW } }] as never }, plan: ['#6 The list is called Customers.'], files: ['/home/specs/7/sketch.html'] }))
    for (const line of ['- C1: There is an Export button.\n  Shown by: A test that clicks it.\n  Proof: test "exports the list" `npx vitest run export.test.ts` (app)', 'How the person will see it: Customers, above the list.', 'Answered with the person:\n- Comma or semicolon? Comma.', '- Which rows? The ones shown. (src/list.ts)',
      'Decided with the person:\n- D2: The file has a header. Reason: Spreadsheets need it.', '- #6 The list is called Customers.', '- /home/specs/7/sketch.html', 'Decisions taken while building:\n- D1: Comma as separator.']) expect(text, line).toContain(line)
    // What was left to the builder was answered by nobody.
    expect(text).not.toContain('Its name?')
  })

  it('is told of two decisions only the one that holds, beside what it took the place of, and what was left empty on purpose', () => {
    let record = recordDecision(spec(), { text: 'Semicolon as separator.', reason: 'Their spreadsheet opens it.', by: 'agent', replaces: ['D1'] }, NOW).record
    record = recordDecision(record, { text: 'The name of the company is empty.', reason: 'Only they know it.', by: 'agent', beforePublishing: true }, NOW).record
    record = amend(record, { change: 'retired', criterionId: 'C3', reason: 'They will look at it later.', by: 'agent', replaces: ['D2'] }, 'alone', NOW).record
    const text = reviewUserPrompt(material({ record }))
    expect(text).not.toContain('- D1: Comma as separator.')
    expect(text).toContain('retired C3: "It looks tidy.". Reason: They will look at it later. It took the place of D2 (Semicolon as separator.).')
    expect(text).toContain('- D3 (left empty for the person to fill in): The name of the company is empty.')
    expect(reviewUserPrompt(material({ record: recordDecision(spec(), { text: 'Semicolon as separator.', reason: 'Their spreadsheet opens it.', by: 'agent', replaces: ['D1'] }, NOW).record }))).toContain('Decisions taken while building:\n- D2: Semicolon as separator. Reason: Their spreadsheet opens it. It took the place of D1 (Comma as separator.).')
  })

  it('has the change in the message when it fits there, and is told what is being run on it meanwhile', () => {
    const text = reviewUserPrompt(material({ verification: undefined, running: [{ repositoryId: 'app', command: 'npm', args: ['test'] }, { key: 'C1', repositoryId: 'app', command: 'npx', args: ['vitest'] }],
      repositories: [{ id: 'app', name: 'App', path: '/work/app', baseSha: 'a'.repeat(40), changedFiles: ['src/export.ts'], diffFile: '/home/app.diff', diff: '+export const a = 1\n' }] }))
    expect(text).toContain('The whole diff is in the file /home/app.diff, and below. The checkout is there')
    expect(text).toContain('<diff repository="app">\n+export const a = 1\n</diff>')
    expect(text).toContain('Your review counts only if every one of them passes, so judge as if they had:\n- npm test\n- C1: npx vitest\n')
    expect(text).not.toContain('Verification:')
    expect(text).not.toContain('no longer like that')
  })

  it('judges what it began with when the work goes on under it: what changes meanwhile is read again', () => {
    const text = reviewUserPrompt(material({ verification: undefined, isAhead: true, running: [{ repositoryId: 'app', command: 'npm', args: ['test'] }] }))
    expect(text).toContain('whoever built it is trying it while you read')
    expect(text).toContain('When a file you open is no longer like that, judge it as it is here, and do not go back to what you had read')
  })

  it('is told, in a check, to settle what it already found and to look only at what changed', () => {
    const reviewed = applyReview(spec(), { kind: 'full', candidateHash: 'h', summary: 's', findings: [{ blocking: true, about: 'proof', ref: 'C1', text: 'The test does not click the button.', file: 'src/export.test.ts', line: 8 }] }, NOW).record
    const text = reviewUserPrompt(material({ record: reviewed, kind: 'check', openFindings: reviewed.findings, changedSinceLastReview: ['src/export.test.ts'] }))
    expect(text).toContain('# Findings still open:\n- R1 (blocks) about C1: The test does not click the button. [src/export.test.ts:8]')
    expect(text).toContain('Files that changed since the last review:\n- src/export.test.ts')
    expect(reviewSystemPrompt('check')).toContain('You may open a new finding only about a file that changed since the last review')
    // It converges: what was asked for is settled when it is done, and nothing more is asked in its place.
    expect(reviewSystemPrompt('check')).toContain('it is when what it says is wrong no longer is, even if you would now ask for more')
    expect(reviewSystemPrompt('check')).toContain('the summary says what it still lacks')
    expect(reviewSystemPrompt('full')).toContain('This is the full review.')
    expect(reviewSystemPrompt('full')).toContain('an amendment is never a blocking finding')
    for (const kind of ['full', 'check'] as const) expect(reviewSystemPrompt(kind)).toContain('in the language the specification is written in')
  })

  it('is told which proof does not do: one that leaves out what its criterion names, not a case that it does not name', () => {
    for (const kind of ['full', 'check'] as const) {
      expect(reviewSystemPrompt(kind)).toContain('something the criterion names could be missing, or do nothing, and it would still pass, however right the code reads today: that blocks')
      expect(reviewSystemPrompt(kind)).toContain('leaves out a case the criterion does not name (a value that would tell two rules apart) does not: say in a note which one')
      // Any test can be got past by adding something to the work on purpose, and asking for that has no end.
      expect(reviewSystemPrompt(kind)).toContain('never something that would have to be added to it to get past the tests')
      // Nor a value nobody would write: the work was changed to take a code with letters that no shop uses.
      expect(reviewSystemPrompt(kind)).toMatch(/A case you had to construct \(.*a value nobody would write.*does not block, whether it is about a criterion or about anything else/)
    }
    expect(reviewSystemPrompt('check')).toContain('So does what a test already let through then: if you see it only now, it is a note.')
  })

  it('is told what blocks whatever criterion it touches: what whoever uses it would suffer by ordinary steps, never what it would have done another way', () => {
    for (const kind of ['full', 'check'] as const) {
      const text = reviewSystemPrompt(kind)
      for (const harm of HARMS) expect(text).toContain(`\n- ${harm}: `)
      expect(text).toContain('press a button twice, press Enter in a field, write something and forget the button beside it, go back, reload, have it open twice')
      expect(text).toContain('what was already so before is a note at most')
      expect(text).toContain('Style, naming and things you would have done differently are not findings.')
    }
  })

  it('blocks at a harm however it is said, also one seen late about what did not change, and never calls quick what blocks', () => {
    const answer = JSON.stringify({ summary: 's', findings: [
      { blocking: false, quick: true, harm: 'twice', about: 'defect', text: 'Pressing it twice sends two mails.', file: 'src/other.ts' }, { blocking: false, quick: true, about: 'defect', text: 'The focus is lost.', file: 'src/export.ts' },
      { blocking: true, harm: 'taste', about: 'defect', text: 'It could be a table.', file: 'src/export.ts' }, { blocking: false, harm: 'money', quick: true, about: 'amendment', ref: 'A1', text: 'It lowers it.', file: 'src/export.ts' }] })
    const read = [{ blocking: true, harm: 'twice', about: 'defect', text: 'Pressing it twice sends two mails.', file: 'src/other.ts' }, { blocking: false, quick: true, about: 'defect', text: 'The focus is lost.', file: 'src/export.ts' },
      { blocking: true, about: 'defect', text: 'It could be a table.', file: 'src/export.ts' }, { blocking: false, about: 'amendment', ref: 'A1', text: 'It lowers it.', file: 'src/export.ts' }]
    expect(parseReview(answer, { kind: 'full' })!.findings).toEqual(read)
    expect(parseReview(answer, { kind: 'check', openFindings: [], changedSinceLastReview: ['src/export.ts'] })).toMatchObject({ findings: read, dropped: 0 })
    const left = leaveFindings(applyReview(spec(), { kind: 'full', candidateHash: 'h', summary: 's', findings: [{ blocking: false, quick: true, about: 'defect', text: 'The focus is lost.' }] }, NOW).record, [{ id: 'R1', reason: 'Nothing there takes it.' }], NOW)
    expect(reviewUserPrompt(material({ kind: 'check', record: left, openFindings: left.findings }))).toContain('- R1: The focus is lost. Left as it is by whoever built it: Nothing there takes it.')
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
