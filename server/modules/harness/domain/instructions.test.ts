import { describe, expect, it } from 'vitest'
import { defineIntent } from '../../specs/domain/intent-card'
import { DEFAULT_SPEC_RULES, newIntent, recordDecision, type DecisionGiven, type SpecRecord } from '../../specs/domain/spec-record'
import { BUILD_INSTRUCTIONS, FILES_WITH_IT, LIVE_START_TEXT, PROOF_BAR, RAIL_START_TEXT, modeInstructions, specBriefing } from './instructions'
import { reviewSystemPrompt } from './reviewer'

const NOW = '2026-12-18T10:00:00.000Z'

describe('what the agent building a Spec is told', () => {
  it('has one call that ends the work, and nothing it must do before it', () => {
    // Whoever reads it starts then, and not once it all passes: what they find comes while it is still being put right.
    // Before the tests run: the calls of a message go one after the other, and asked for behind them it would wait for them to end.
    expect(BUILD_INSTRUCTIONS).toMatch(/write them and run them apart, with review in between, all in one message: the command that writes the last of the tests; then review, with the proof of every criterion and the decisions you have not recorded; then the command that runs them\./)
    expect(BUILD_INSTRUCTIONS).toContain('Then one call ends it: deliver, with only what is new since.')
    expect(BUILD_INSTRUCTIONS).toContain('Nothing else has to be called before it.')
    // The shape of every action that takes something is here: the agent never reads the tool's long description.
    for (const action of ['- review and deliver: {', '- prove: {', '- decide: {', '- amend: {', '- verify: ', ' stop: {']) expect(BUILD_INSTRUCTIONS, action).toContain(action)
  })

  it('shows its plan where the person follows it, without writing it more than once', () => {
    expect(BUILD_INSTRUCTIONS).toContain('send it once, beside your first action: specrails_mission plan with steps')
    expect(BUILD_INSTRUCTIONS).toContain('send now: its number')
    // The agent's own task list is shown as well: either is the plan.
    expect(BUILD_INSTRUCTIONS).toContain('Your own task list (TaskCreate/TaskUpdate, TodoWrite or update_plan) is shown as well: one of the two.')
    // Agents follow the message that starts them: live or alone it asks for the plan, and says that the Spec is there already.
    for (const start of [LIVE_START_TEXT, RAIL_START_TEXT]) {
      expect(start).toContain('send your plan once, beside your first action (specrails_mission plan, with its steps)')
      expect(start).toContain('there is no need to ask for it')
    }
  })

  it('holds the builder and the reviewer to the same words about a proof', () => {
    expect(PROOF_BAR).toContain('has to fail when its criterion is not met')
    expect(PROOF_BAR).toContain('covers every case the criterion names')
    expect(BUILD_INSTRUCTIONS).toContain(PROOF_BAR)
    for (const kind of ['full', 'check'] as const) expect(reviewSystemPrompt(kind)).toContain(PROOF_BAR)
    // A project whose tests drive no page still has its page shown to work: that is what a review sends back most.
    expect(BUILD_INSTRUCTIONS).toContain('When the tests have nothing that drives what the person uses')
    expect(BUILD_INSTRUCTIONS).toContain('with what the project already runs on: never a new dependency for it, nor a program the project does not ask for')
    // Taking the work apart to see its own proof fail costs a build more than it ever finds: the review looks at that.
    expect(BUILD_INSTRUCTIONS).toContain('You do not have to break the work to see it fail')
    // Inside an assistant's sandbox a browser may start and never open a page: the machine runs that test, its shell does not.
    expect(BUILD_INSTRUCTIONS).toContain('prove runs that test outside of it')
    // Started without them, it puts a system window in front of the person that asks for the password of their keychain.
    expect(BUILD_INSTRUCTIONS).toContain('--use-mock-keychain and --password-store=basic')
  })

  it('leaves to the delivery what the delivery does: a build does not run everything twice', () => {
    expect(BUILD_INSTRUCTIONS).toContain(`Do not run all of the project's before you deliver: deliver does, and says what fails.`)
    expect(BUILD_INSTRUCTIONS).toContain('Show each case once: by the person\'s path, and by the piece underneath only what that path does not reach')
    expect(BUILD_INSTRUCTIONS).toContain('What only some may do has a test in which somebody else tries it')
  })

  it('goes through the work as whoever will use it, and puts right what they would suffer', () => {
    expect(BUILD_INSTRUCTIONS).toMatch(/press twice, press Enter, write something and forget the button beside it, go back, reload, have it open twice.* whether a criterion names it or not/)
    // Pressing twice what brings the total and then pays would pay an amount that nobody has read yet.
    expect(BUILD_INSTRUCTIONS).toMatch(/second press of a double click falls on whatever the first one left there: it never says yes to something they have had no time to read, nor acts on what took its place/)
    // What the review leaves is put right or told, never left without a word.
    expect(BUILD_INSTRUCTIONS).toContain('put right what it marks as quick, with a test when one would have noticed, or say why it stays: left.')
    expect(BUILD_INSTRUCTIONS).toContain('left: [{ id: "R1", reason }]')
  })

  it('makes up nothing that people will read, and never says two things at once', () => {
    expect(BUILD_INSTRUCTIONS).toMatch(/Make up nothing of the real world that people will read: an address.* stays empty where it goes.* record it with beforePublishing: true/)
    expect(BUILD_INSTRUCTIONS).toContain('name that one in replaces: the Spec never says two things at once')
  })

  it('writes to the person in the language of their Spec: what starts a build is not theirs', () => {
    expect(BUILD_INSTRUCTIONS).toContain('goes in the language of the Spec, or in theirs when they write to you in another')
    expect(BUILD_INSTRUCTIONS).toContain('also the line you write between two steps. Specrails speaks to you in English whatever theirs is.')
  })

  it('asks for the word of the person before anything is published only when they are there', () => {
    expect(modeInstructions('live')).toContain('it checks everything and stops before anything is published')
    expect(modeInstructions('live')).toContain('confirmed: true')
    // Showing the work is started beside the delivery: neither waits for the other.
    expect(modeInstructions('live')).toContain('Start it with background in the same message as deliver')
    expect(modeInstructions('live')).toContain('Neither holds deliver back')
    expect(modeInstructions('alone')).not.toContain('confirmed')
    expect(modeInstructions('stopped')).toContain('Change nothing in the checkout')
  })
})

describe('the Spec as its builder first reads it', () => {
  const spec = (): SpecRecord => {
    let record = defineIntent(newIntent(7, NOW), {
      title: 'Export customers', problem: 'People copy the list by hand.', outcome: 'The list can be exported.',
      criteria: [{ text: 'There is an Export button.', shown: 'A test that clicks it.' }, { text: 'It looks tidy.', kind: 'judgement' }],
      constraints: ['No new dependency.'], outOfScope: ['Excel format.'], seeing: 'Customers, the button above the list.',
      openQuestions: [{ question: 'Comma or semicolon?', answer: 'Comma.' }, { question: 'What is the file called?', delegated: true }],
      decisions: [{ text: 'The file has a header.', reason: 'Spreadsheets need it.', otherwise: { text: 'Without a header.', careful: 'Old exports had none.' } }],
      found: { places: [{ path: 'src/list.ts', symbol: 'visibleRows', why: 'the rows it shows' }, { path: 'src/report.ts', why: 'writes files already' }], today: 'The list cannot be exported.', reuse: ['writeFile() in src/report.ts'], commands: ['npm test'], discarded: ['src/old.ts: nobody calls it'] },
    }, 'agent', NOW)
    record = { ...record, marks: [{ id: 'M1', kind: 'gap', text: 'Which rows?', state: 'resolved', settled: { by: 'agent', text: 'The ones shown.', where: 'src/list.ts', at: NOW } }] as SpecRecord['marks'] }
    return record
  }

  it('carries all that defining it left: nothing has to be asked for, looked for or decided again', () => {
    const text = specBriefing(spec(), DEFAULT_SPEC_RULES, { files: ['/home/specs/7/sketch.html'], plan: ['#6 The list is called Customers.'], place: place => place.path === 'src/list.ts' ? 'changed' : place.path === 'src/report.ts' ? 'not-in-copy' : undefined })
    for (const line of ['# The Spec you are building (7)', '- C1: There is an Export button.\n  Shown by: A test that clicks it.', '- C2 (for the person to judge): It looks tidy.', '- No new dependency.', '- Excel format.', 'How the person will see it: Customers, the button above the list.',
      '- D1: The file has a header. Why: Spreadsheets need it.', '- Comma or semicolon? Comma.', '- Which rows? The ones shown. (src/list.ts)', 'Left for you to decide (record each):\n- What is the file called?', '- #6 The list is called Customers.',
      '- src/list.ts (visibleRows): the rows it shows [changed since: read it]', '- src/report.ts: writes files already [seen with changes that are not in your copy]', 'How it works today: The list cannot be exported.', '- writeFile() in src/report.ts', 'The commands of the project, as its files name them (nobody has tried them):\n- npm test', '- src/old.ts: nobody calls it',
      `${FILES_WITH_IT}:\n- /home/specs/7/sketch.html`, 'Keep the bar']) expect(text, line).toContain(line)
  })

  it('says only what is no longer as they saw it to whoever defined it here and goes on', () => {
    const text = specBriefing(spec(), DEFAULT_SPEC_RULES, { goesOn: true, place: place => place.path === 'src/list.ts' ? 'changed' : undefined })
    expect(text).toContain('You defined this Spec here')
    expect(text).toContain('Not as you saw it:\n- src/list.ts (visibleRows): the rows it shows [changed since: read it]')
    for (const known of ['src/report.ts', 'How it works today', 'npm test']) expect(text).not.toContain(known)
    // What was agreed goes whole all the same: the person may have changed its words since.
    for (const line of ['- C1: There is an Export button.', '- D1: The file has a header.', '- Comma or semicolon? Comma.', 'Keep the bar']) expect(text).toContain(line)
  })

  it('calls seen to work only what a machine ran and saw end well', () => {
    const { found } = spec(), record = { ...spec(), found: { ...found!, commands: ['npm test', 'npm run lint'] } }
    expect(specBriefing(record, DEFAULT_SPEC_RULES)).not.toContain('seen to work')
    const text = specBriefing(record, DEFAULT_SPEC_RULES, { worked: ['npm test'] })
    expect(text).toContain('(nobody has tried them):\n- npm run lint\n')
    expect(text).toContain('Commands seen to work here:\n- npm test\n')
  })

  it('tells what was decided while building and holds, and what is still empty, never what was replaced', () => {
    const decide = (record: SpecRecord, given: Omit<DecisionGiven, 'by'>): SpecRecord => recordDecision(record, { ...given, by: 'agent' }, NOW).record
    const sent = decide({ ...spec(), state: 'building' }, { text: 'It is sent by mail.', reason: 'The shop does.' })
    const empty = decide(sent, { text: 'The address of the office is empty in config/office.json.', reason: 'Nobody gave it.', beforePublishing: true })
    const text = specBriefing(decide(empty, { text: 'It is downloaded.', reason: 'There is no mail here.', replaces: ['D2'] }), DEFAULT_SPEC_RULES)
    expect(text).toContain('Decided while building:\n- D4: It is downloaded. Why: There is no mail here.')
    expect(text).toContain('Left empty for the person to give, before it is published:\n- D3: The address of the office is empty in config/office.json.')
    expect(text).not.toContain('It is sent by mail.')
  })

  it('says how a test opens the pages of the project, and with what', () => {
    const ready = specBriefing(spec(), DEFAULT_SPEC_RULES, { page: { ready: '/home/browser-tool/page.mjs' } })
    expect(ready).toContain('cp "/home/browser-tool/page.mjs" <their folder>/')
    expect(specBriefing(spec(), DEFAULT_SPEC_RULES, { page: { has: 'test/page.mjs' } })).toContain('The tests of this project open its pages with test/page.mjs. It runs the page')
    for (const does of ["press('Add', { in: 'Iron pan' })", 'times: 2 is a double click', "enter('Email')", 'page.see(', "appears('Ready')"]) expect(ready, does).toContain(does)
    expect(specBriefing(spec(), DEFAULT_SPEC_RULES)).not.toContain('page.mjs')
    // The browser of Specrails is told only where the shell has it: told as something that may be there, it is looked for.
    expect(specBriefing(spec(), DEFAULT_SPEC_RULES, { looks: true })).toContain('your shell has "$SPECRAILS_BROWSE" (--help)')
    for (const text of [BUILD_INSTRUCTIONS, specBriefing(spec(), DEFAULT_SPEC_RULES)]) expect(text).not.toContain('SPECRAILS_BROWSE')
  })

  it('says which files there are, all of them while they are few: whoever starts reads what they need at once', () => {
    const there = { folders: ['at the top: package.json', 'src: cart.js, money.js'], count: 3, isAll: true }
    expect(specBriefing(spec(), DEFAULT_SPEC_RULES, { there })).toContain('The files of the project, all 3 of them:\n- at the top: package.json\n- src: cart.js, money.js')
    expect(specBriefing(spec(), DEFAULT_SPEC_RULES, { there: { ...there, count: 4000, isAll: false } })).toContain('Of the 4000 files of the project, the ones at its top and beside what was found:\n- at the top')
    // Whoever defined it here has seen them.
    expect(specBriefing(spec(), DEFAULT_SPEC_RULES, { there, goesOn: true })).not.toContain('files of the project')
  })

  it('leaves out every heading it has nothing under', () => {
    const plain = specBriefing(defineIntent(newIntent(8, NOW), { title: 'T', problem: 'P', outcome: 'O', criteria: [{ text: 'It works.' }] }, 'agent', NOW), DEFAULT_SPEC_RULES)
    expect(plain.match(/^[^\n-].*:$/gm)).toEqual(['Criteria:', 'Rules:'])
    expect(plain).not.toMatch(/undefined|null/)
  })
})
