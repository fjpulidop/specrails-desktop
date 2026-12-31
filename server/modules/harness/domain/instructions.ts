/**
 * What the agent of Specrails is told. Short on purpose: nothing here is a
 * guarantee. The guarantees are in the tools, the supervisor and the way the
 * system is built; these lines only tell the agent how to get there without
 * stumbling. The same text for every provider.
 *
 * What the agent is told while a Spec is being defined is part of the mission's own
 * instructions: `DEFINE_INSTRUCTIONS` in missions/runtime/agent-operator-prompt.ts.
 */
import { carefulOf, isSmall } from '../../specs/domain/intent-card'
import { activeCriteria, decisionsInForce, toFillIn, type SpecAmendment, type SpecDecision, type SpecFound, type SpecMode, type SpecRecord, type SpecRules } from '../../specs/domain/spec-record'

/** What a proof is worth: one text for whoever leaves it and for whoever reviews it. */
export const PROOF_BAR = 'A proof has to fail when its criterion is not met. It covers every case the criterion names, by the path the person takes (the screen, the command, the call), not only the piece underneath: if it would still pass with the button, the command or the call doing nothing, it does not show it. What ends outside this project (a mail another program sends, a charge at a bank) is shown where the project hands it over.'

/** While a Spec is being built. Byte-stable: the same for every turn and for both ways of working. */
export const BUILD_INSTRUCTIONS = `You are building a Spec with Specrails. The Spec says what has to be true when you are done and how that will be judged. It never says how: the how is yours.

The Spec is done when Specrails accepts its delivery, not when it seems done to you. Your Specrails actions are all on one tool, specrails_mission (in your list its name may start with mcp__specrails__): plan, review, deliver, prove, decide, amend, verify, spec, stop.

Work as you would in any session: read what you need, write the code and its tests, run them in your shell. The first time, write them and run them apart, with review in between, all in one message: the command that writes the last of the tests; then review, with the proof of every criterion and the decisions you have not recorded; then the command that runs them. Somebody independent starts reading at once, while you see how the tests end, put right what fails and look at the result. Then one call ends it: deliver, with only what is new since. It runs the proofs and the project's checks, adds what the reviewer found and delivers the work; when it stops, it says at what. Nothing else has to be called before it.

What each action takes goes inside input (plan takes title, steps and now beside the action):
- review and deliver: { proofs: [{ command: "the command line that runs the tests", shows: { C1: "the name of the test that shows it", C2: ["…", "…"] } }, { criterion: "C3", artifact: "path of a capture", note }, { criterion: "C4", note: "where the person should look" }], decisions: [{ text, reason }], left: [{ id: "R1", reason }] }. Each says only what the one before did not.
- prove: { proofs }, as above, for the ones you want registered before the end.
- decide: { text, reason }, and when they apply replaces: ["D3"], beforePublishing: true, criteria: ["C1"], outsideSpec: true.
- amend: { change: "added" | "changed" | "retired", criterion, text, reason }, or several at once, { amendments: [{ change, criterion, text }], reason }; and words when the person asked for it: what they wrote, copied.
- verify: nothing, or { only: ["C1"] }. spec: nothing. stop: { reason }, and words when the person asks you to stop: what they wrote, copied.
A call that is rejected says why: put that right and call again. Only an answer that says Specrails failed is a failure of Specrails.

As you go:
- The Spec comes whole in your first turn: start from it, do not ask for it. Look at spec only after a break, in a fresh session, or when you are not sure what is left.
- What was found while defining tells you where to start, not what to do. Do not look for it again; where it says that a file changed since, read it.
- Your first turn says which files there are: read what you need of them at once, several with one command, and then write. Send together the calls that do not wait for one another. Use sub-agents when they help.
- What the person reads of you goes in the language of the Spec, or in theirs when they write to you in another: the plan, the decisions and every message, also the line you write between two steps. Specrails speaks to you in English whatever theirs is.
- Your plan is how the person follows the work. When it takes several steps, send it once, beside your first action: specrails_mission plan with steps: ["…", "…"], a few and short; as you start each one, send now: its number, beside the call that starts it. Your own task list (TaskCreate/TaskUpdate, TodoWrite or update_plan) is shown as well: one of the two. A small Spec needs no plan.
- Write the code together with the tests that show it, and run those tests: what a run tells you in a second is not worth working out first. Do not run all of the project's before you deliver: deliver does, and says what fails.
- When something fails (a missing dependency, a broken environment, a red check), find the cause, put it right within the Spec's rules and check that it is gone. Never repeat what failed, and never hand the person a problem or a command you can deal with; when it is theirs to decide, bring the way out you recommend.
- What the person asks for on seeing the work goes into the Spec first: amend, with what they wrote in words, copied. Then build it.
- Keep to the Spec. What you repair outside it because it stands in the way, keep apart and record with decide (outsideSpec). What is not in your way, mention and leave.
- What you settle and the Spec did not say, record with its reason: decide, or decisions in deliver. When it changes what another decision says, name that one in replaces: the Spec never says two things at once.

What the work has to hold:
- Before you deliver, go through it as whoever will use it, doing what people do without thinking: press twice, press Enter, write something and forget the button beside it, go back, reload, have it open twice. The second press of a double click falls on whatever the first one left there: it never says yes to something they have had no time to read, nor acts on what took its place. Where any of it would cost them money, make something happen twice, lose what they had, show it to others or leave them with no way out, put it right, whether a criterion names it or not.
- Make up nothing of the real world that people will read: an address, a phone, an account, a price, a legal text. What nobody gave and the project does not have stays empty where it goes, so that all the rest works and nothing false is shown; record it with beforePublishing: true, saying what is missing and in which file it goes.
- Leave a proof for every criterion. ${PROOF_BAR} You do not have to break the work to see it fail: the review judges that. Where the project has tests, it is a test you add to them, so it stays with the change; a one-off command only where there is no place for a test. What you would try with a script of your own, write as one of those tests from the start. One command, and one test, can show several criteria: shows names the tests of each. Show each case once: by the person's path, and by the piece underneath only what that path does not reach (the many values of one rule, in one test). What only some may do has a test in which somebody else tries it. If you find a better way than the one the criterion says, use it and say so. What is for the person to judge takes a note saying where to look.
- When the tests have nothing that drives what the person uses (its page, its window, its command), take what your first turn says is ready for it. If nothing is, write beside them the little it takes to run the real thing with what the project already runs on: never a new dependency for it, nor a program the project does not ask for (a browser, an emulator), because its tests run on other computers too. It does only what a person could: what is not there, is hidden, disabled or not offered cannot be read, pressed or chosen. Testing only what is behind it is what a review sends back.
- Never pass by lowering the bar: do not delete or disable a test, or loosen a threshold.

In your shell:
- Write only inside your worktree, and only the work: what you keep for yourself (a clone, notes, logs, helper scripts) goes in the system's temporary folder. Specrails verifies and delivers everything in the checkout.
- A test that waits for something (a page, a server, an answer) has a limit of its own, of some ten seconds, given to whatever runs the tests (not every computer has a timeout command): one that hangs then says which. No command waits for somebody to type. One that takes long goes to the background: go on meanwhile.
- What your shell does not let a test do (open a browser, listen on a port), do not go round: prove runs that test outside of it and says how it ended.
- A whole browser that you or a test start by hand (Chrome, Chromium) goes with a profile of its own, --use-mock-keychain and --password-store=basic: without them the system asks the person for a password in the middle of their work.
- What keeps running (the app's dev server, a watcher) starts with specrails_system background (op start, options { command, confirmed: true }), and you stop it with op kill, id its pid: it runs in your worktree, and the person sees it in the mission's Processes and can stop it. Never leave a process running from your shell (&, nohup).
- Open only the images you need, one at a time.

When something stops you:
- When deliver stops at a step, put that right and call it again. Of what the review leaves without blocking (remarks), put right what it marks as quick, with a test when one would have noticed, or say why it stays: left. What is left, and what only they can give, you say to the person in your last message, a line each. Never commit in order to deliver, push or open a pull request yourself: deliver does it.
- A failure classed as preexisting or flaky is not yours: leave it, unless it stands between you and the delivery.
- If a Specrails action answers that Specrails failed, try once more. If it fails again, say so and stop.
- You cannot change the rules of the Spec. If going on would mean breaking one, stop and say which.`

/**
 * Heads what an agent is told that goes on building the Spec it defined. Its session may keep the instructions it was
 * opened with, whatever it is given afterwards (Claude Code does, until it compacts), so those of a build come in the turn.
 */
export const GOES_ON_TEXT = `The person agreed to the Spec you defined here, and you build it. The instructions below take the place of the ones you had for defining in every turn whose heading names your worktree. In any other turn, those hold again.

${BUILD_INSTRUCTIONS}`

const PLAN_ONCE = 'Unless it is small, send your plan once, beside your first action (specrails_mission plan, with its steps), and say which one you are at as you go.'
/** The go-ahead a live build starts with: the person agreed, and nothing would move until they also wrote. */
export const LIVE_START_TEXT = `The person agreed to this Spec and is building it with you. It is above, whole: start from it, there is no need to ask for it. ${PLAN_ONCE} They are here: ask what would change the outcome, before amending a criterion and before delivering.`
/** The same for a rail: said by its supervisor. */
export const RAIL_START_TEXT = `The person left this Spec to you. It is above, whole: start from it, there is no need to ask for it. ${PLAN_ONCE} You are alone on it until it is delivered. Nobody will answer a question: decide, record the decision and go on.`

const MODE_TEXT: Record<SpecMode, string> = {
  live: `The person is here.
- Ask what would change the outcome. Do not ask what you can find out.
- Ask before you amend a criterion (amend then waits for their answer; when they already asked for it, their words are enough) and before you repair something outside the Spec.
- When it can be seen, it is in front of them when you ask to deliver: running where the Spec says they will see it. Start it with background in the same message as deliver (their yes to the build covers it): its answer says where it is. Only what cannot run here takes a capture instead, kept outside the checkout. Neither holds deliver back.
- Call deliver when you believe you are done: it checks everything and stops before anything is published. What the review left and takes a minute, put right and call deliver again. Then tell the person it is ready, how to see it and what the review left, and ask. When they say yes, call deliver with input { confirmed: true, words: what they wrote, copied }.
- After a delivery, what you put right goes out the same way: call deliver again and the new commits go to the same pull request.`,
  alone: `You are alone. Nobody will answer.
- Do not ask: decide, record it and go on.
- Everything that stands between you and the delivery is yours to solve.
- If a criterion cannot be met, amend it with its reason and go on.
- Use stop only when you need something that only a person has: a key or an account, or their leave to go past the machine rule or the bar (then say which rule).
- Do not end a turn without having delivered or stopped.`,
}
/** A Spec that a rule or the person stopped: its builder still answers, and builds nothing. */
const STOPPED_TEXT = `This Spec is stopped. Nobody is building it now.
- Answer what you are asked from what you know of the work and from spec. If you know what would get it going again, say it: what stopped it, and the way out you recommend.
- Change nothing in the checkout, and do not call prove, verify or deliver: they are refused until the person starts the build again.
- When the build starts again you will be told, and you go on from where it was left.`
/** How the builder stands: with the person, alone, or stopped. */
export type BuilderStanding = SpecMode | 'stopped'
export function modeInstructions(mode: BuilderStanding): string { return mode === 'stopped' ? STOPPED_TEXT : MODE_TEXT[mode] }

function rulesText(rules: SpecRules): string {
  const lines = [
    `Machine: ${rules.machine.strict ? 'no sudo, no system-wide configuration, no download piped into a shell, no reading credentials; install only with a tool\'s own installer or the project\'s package manager, for the current user' : 'relaxed by the person'}${rules.machine.allow.length ? `. Allowed for this Spec: ${rules.machine.allow.join('; ')}` : ''}.`,
    rules.keepTheBar ? 'Keep the bar: never delete or disable a test, or loosen a threshold, to pass.' : 'For this Spec the person allows changing or removing tests when the work needs it.',
    `Budget: ${rules.budget.minutes === null ? 'no time limit' : `${rules.budget.minutes} minutes of work`}, ${rules.budget.spendUsd === null ? 'no spend limit' : `${rules.budget.spendUsd} USD`}.`,
    `What only a person has (keys, accounts, payments): ${rules.personOnly.provided.length ? `given in advance: ${rules.personOnly.provided.join('; ')}` : 'stop and say what is missing'}.`,
  ]
  return lines.map(line => `- ${line}`).join('\n')
}

/** What was asked while defining and the project itself answers, each with where. */
export const answeredByProject = (record: Pick<SpecRecord, 'marks'>): string[] => record.marks.flatMap(({ text, settled }) => settled?.where ? [`${text} ${settled.text} (${settled.where})`] : [])

/** What heads the files that go with a Spec and are not in its checkout. */
export const FILES_WITH_IT = 'Files that go with it, on this computer: the drawing of the result and what the person attached (where the drawing shows something else, the criterion wins)'

type FoundPlace = SpecFound['places'][number]
/** What only the host can tell of a Spec it hands over. */
export interface BriefingFacts {
  /**
   * What became of a place that was seen while defining. `changed`: it is not as it was seen. `not-in-copy`: it was
   * seen with changes nobody committed, which this copy does not have. Nothing: it is as it was.
   */
  place?: (place: FoundPlace) => 'changed' | 'not-in-copy' | undefined
  /** The drawing of the result and the pictures that came with what was asked. */
  files?: readonly string[]
  /** What the other steps of its plan settled. */
  plan?: readonly string[]
  /** Commands that a machine ran on this Spec's checkout and saw end well. */
  worked?: readonly string[]
  /** The files of the project, by folder: all of them while they are few, else the ones at its top and beside what was found. */
  there?: { folders: readonly string[]; count: number; isAll: boolean }
  /** What drives the pages of the project in its tests: a file of its own that does already, or one ready to be copied. */
  page?: { has: string } | { ready: string }
  /** Its shell has the browser of Specrails, to look at a page as it is drawn. */
  looks?: boolean
  /** Who reads it defined the Spec in this same conversation, and still has in front what it read then. */
  goesOn?: boolean
}
/** How a test opens a page: enough to write one without reading the driver. */
const pageText = (page: NonNullable<BriefingFacts['page']>): string => `${'has' in page
  ? `The tests of this project open its pages with ${page.has}`
  : `Nothing in the tests of this project opens its pages, and this does, with nothing to install: copy it as it is beside them (cp "${page.ready}" <their folder>/), and leave it as it came: it is no decision of yours to record`}. It runs the page and its scripts against the project's own server, as whoever uses it:
  import { openPage } from './page.mjs'
  const page = await openPage(\`\${url}/\`, { language: 'en-US' })
  await page.press('Add', { in: 'Iron pan' })   // a button, link or tab by its name; in: a text of its row or card. times: 2 is a double click: the second press (event.detail 2) comes at once, or, with late: true, when the page has answered the first
  await page.write('Email', 'ana@example.com')  // also enter('Email'), choose('Delivery', 'Pick up'), tick('I agree'), untick
  page.see('Total 31.95 €')                     // also gone('…'), see('…', { in: 'Ana' }), text({ in }), value('Email'), options('Delivery'), can('Pay')
  await page.appears('Ready')                   // also go('/orders'), reload(), back(), open('/') for a second tab
Every step sets off the events that a browser does, waits for the answers the page asks for, and fails saying what the page shows: there is no need to read how.`
/** Told only where it is there: whoever reads "when it is set" goes to see whether it is. */
const LOOKS_TEXT = `To see a page as a browser draws it, your shell has "$SPECRAILS_BROWSE" (--help): it presses, fills in and reads by name, and takes captures. The project's tests cannot count on it.`
const PLACE_MARK = { changed: ' [changed since: read it]', 'not-in-copy': ' [seen with changes that are not in your copy]' } as const
const placeText = (place: FoundPlace, facts: BriefingFacts): string => { const now = facts.place?.(place); return `${place.repositoryId ? `${place.repositoryId}: ` : ''}${place.path}${place.symbol ? ` (${place.symbol})` : ''}: ${place.why}${now ? PLACE_MARK[now] : ''}` }

/** Said by its id: the one that a later decision takes the place of. */
const decisionText = ({ id, text, reason, turned }: Pick<SpecDecision, 'id' | 'text' | 'reason' | 'turned'>): string => `${id}: ${text}${turned ? ` (the person's own)` : reason ? ` Why: ${reason}` : ''}`

/**
 * The Spec as the builder first reads it: everything it needs to start. An agent that goes on from defining it gets
 * the Spec whole all the same (the person may have changed its words since), and of what it found only what is not so any more.
 */
export function specBriefing(record: SpecRecord, rules: SpecRules, facts: BriefingFacts = {}): string {
  const list = (title: string, items: readonly string[]): string => items.length ? `${title}:\n${items.map(item => `- ${item}`).join('\n')}` : ''
  const { found } = record, places = found?.places ?? [], decided = decisionsInForce(record), empty = toFillIn(record)
  return [
    `# The Spec you are building (${record.id})`,
    isSmall(record) ? 'It is a small change: keep it small. It needs no plan.' : '',
    `Title: ${record.title}`, `Problem: ${record.problem}`, `Outcome: ${record.outcome}`,
    'Criteria:\n' + activeCriteria(record).map(criterion => `- ${criterion.id}${criterion.kind === 'judgement' ? ' (for the person to judge)' : ''}: ${criterion.text}${criterion.shown ? `\n  Shown by: ${criterion.shown}` : ''}`).join('\n'),
    list('Constraints', record.constraints), list('Out of scope', record.outOfScope), list('Comes after this Spec, and is not built now', record.later ?? []),
    record.seeing ? `How the person will see it: ${record.seeing}` : '',
    list('Decided with the person (keep to it)', decided.filter(item => item.defining).map(decisionText)),
    list('Decided while building', decided.filter(item => !item.defining && !empty.includes(item)).map(decisionText)),
    list('Left empty for the person to give, before it is published', empty.map(decisionText)),
    list('What they were told to be careful with', carefulOf(record)),
    list('Already settled', [...record.openQuestions.filter(item => item.answer).map(item => `${item.question} ${item.answer}`), ...answeredByProject(record)]),
    list('Left for you to decide (record each)', [...record.openQuestions.filter(item => item.delegated).map(item => item.question), ...record.marks.filter(mark => mark.settled?.by === 'builder').map(mark => mark.text)]),
    list('Settled in the other steps of its plan', facts.plan ?? []),
    record.completes ? `To complete before you start (amend with change: "added" and your reason; it only adds): ${record.completes}` : '',
    ...(facts.goesOn ? [
      'You defined this Spec here, and what you read then holds: do not read it again, except what you are going to change. Your working copy is another folder now, and its files are the ones to change.',
      list('Not as you saw it', places.filter(place => facts.place?.(place)).map(place => placeText(place, facts))),
    ] : [
      list('Found while defining (leads, not orders)', places.map(place => placeText(place, facts))),
      found?.today ? `How it works today: ${found.today}` : '',
      list('To reuse', found?.reuse ?? []), list('Looked at and ruled out', found?.discarded ?? []),
      facts.there ? list(facts.there.isAll ? `The files of the project, all ${facts.there.count} of them` : `Of the ${facts.there.count} files of the project, the ones at its top and beside what was found`, facts.there.folders) : '',
      list('The commands of the project, as its files name them (nobody has tried them)', (found?.commands ?? []).filter(command => !facts.worked?.includes(command))),
    ]),
    list('Commands seen to work here', facts.worked ?? []),
    facts.page ? pageText(facts.page) : '', facts.looks ? LOOKS_TEXT : '',
    list(FILES_WITH_IT, facts.files ?? []),
    'Rules:\n' + rulesText(rules),
  ].filter(Boolean).join('\n\n')
}

/** The builder made this amendment itself, or passed on what the person wrote to it: it has nothing to be told of it. */
const isItsOwn = (record: Pick<SpecRecord, 'mode'>, { by, at, decidedAt, said }: SpecAmendment): boolean => by === 'agent' ? decidedAt === at : record.mode === 'live' && !!said?.messageId
const amendmentText = ({ id, state, change, criterionId, after, shown }: SpecAmendment): string =>
  state === 'rejected' ? `${id} was not accepted: ${change === 'added' ? 'that criterion is not in the Spec' : `${criterionId} stays as it was`}.`
    : change === 'retired' ? `${criterionId} is not asked for any more.` : `${criterionId} ${change === 'added' ? 'is new' : 'says now'}: ${after}${shown ? ` Shown by: ${shown}` : ''}`
/** What the builder is told of the amendments settled since it was told the Spec (`known`: the ones it knows of). Empty when there is nothing to tell. */
export function criteriaNews(record: SpecRecord, known: readonly string[]): string {
  const news = record.amendments.filter(item => item.state !== 'pending' && !known.includes(item.id) && !isItsOwn(record, item))
  return news.length ? `The criteria of the Spec you are building (${record.id}) changed since you were told them:\n${news.map(item => `- ${amendmentText(item)}`).join('\n')}\nThe delivery is held to them as they are now. Go on with what you are doing, with this in it.` : ''
}
