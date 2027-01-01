# harness

What stands around the agent that defines and builds a Spec: the checks that are
Specrails' own and not the agent's, and the tools the agent calls to reach them.

- [Defining an Intent](#defining-an-intent), below: its files and how it is read.
- [The person's yes](#the-persons-yes), below: agreeing to it, starting it and taking it back.
- [With nobody there](#with-nobody-there), below: what a Spec built alone waits for, and who ends it.
- [runtime/auto-check-service.ts](runtime/auto-check-service.ts): Auto Check, the readings
  settled for the person up to the save. It runs here, one per Spec, and writes each step
  in the record (`autoCheck`). A change that is not its own stops it. The rules of what it
  settles are in [`../specs/domain/auto-check.ts`](../specs/domain/auto-check.ts).
- [runtime/plan-auto-check-service.ts](runtime/plan-auto-check-service.ts): the same for a
  whole plan, one Intent after another. One that needs the person is left and the next goes
  on; the person, or a failure of Specrails, ends it. How far it is lives in memory
  ([runtime/plan-auto-check-runs.ts](runtime/plan-auto-check-runs.ts)) and is shown with the chain.
- [runtime/build-service.ts](runtime/build-service.ts): what the agent asks for while
  it builds. `specState` (the Spec and what stands between it and a delivery),
  `decide` (one can take the place of earlier ones, and say that something only the person can give
  stays empty: `markFilledIn` is theirs), `leaveRemarks`, `amendByAgent` (all that one message asks for, or none of it), `prove` (proofs are
  run first, a command once however many criteria it shows; one that does not pass is not
  registered) and `verify`, which can register in its own run
  the proofs it is given. What it is given and does not pass is kept (`keepGiven`) and runs with the
  next delivery, unless its criterion reads otherwise by then. A verification leaves out the proofs whose command came from
  elsewhere and is [not accepted here](../accepted-commands/README.md): their criteria are not proved.
- [runtime/build-input.ts](runtime/build-input.ts): what the routes of a build take in and give back,
  between their JSON and the build.
- [runtime/launch-commands.ts](runtime/launch-commands.ts): the commands from elsewhere that
  building a Spec or a chain would use, for the person to read before launching it, and accepting them.
- [domain/reviewer.ts](domain/reviewer.ts): the independent review. Pure: what the
  reviewer is told (the Spec as agreed and as amended, the work, the tests that
  existed and were touched, the verification) and how its answer is read. Two things block: what whoever
  uses the work would suffer (`HARMS`: money, something done twice, data lost or shown to whom it must not, no way
  out, something of the real world made up), whatever criterion it touches or none, and a Spec that is not met.
  Everything else is a remark, and `quick` marks the ones that whoever built it puts right in minutes without asking.
  One full review, then rounds that only check, and read only what changed since: a new finding then counts only when it names
  a file that changed since, or a criterion that was added, changed or shown for the first time since. An amendment never blocks.
- [runtime/agent-run.ts](runtime/agent-run.ts): one agent, one task, one answer. A Core
  session of its own, opened, given a single prompt, awaited and closed. Read-only
  the way each driver allows: only the reading tools where tools can be filtered, a
  read-only sandbox otherwise; never sub-agents or connectors.
- [runtime/review-service.ts](runtime/review-service.ts): runs the review that comes
  next and writes its findings into the Spec. The diff is handed over as a file in
  the Spec's folder, and in the reviewer's first message while it is short, with every line
  of the short files it changes and the whole of each function it touches in the long ones: what
  is wrong is often right beside the change. So the reviewer needs no shell and opens little
  else. An answer that is not the JSON asked for is asked for once
  more, and then it is Specrails that failed. `reviewBeside` reads while the machine verifies
  that same content: nothing of it is written until the verification says that everything
  passed, and it is dropped when something did not or the content changed. `reviewAhead` reads before that, while
  whoever built the work still tries it (below).
- [runtime/deliver-service.ts](runtime/deliver-service.ts): the gate. In order: every
  criterion has its proof, the content passes verification, an independent review
  approves it, and only then the commit, the push and a draft pull request whose
  description Specrails writes from the Spec
  ([`../specs/domain/spec-delivery.ts`](../specs/domain/spec-delivery.ts)). It takes the proofs
  that are still to be registered, and runs them in that same verification. It stops at
  the first step that fails and says exactly what. With the person present it stops before
  publishing: their yes counts with what they wrote after being asked, and for the content they had in front then:
  the one they were asked about, or what became of it since when its agent had told them by the time they wrote
  (`asItWasAt`: nothing in the checkouts was written later) and the review of it left nothing they have not been told.
  What the Spec came to ask for while all this ran stops it too: nothing shows it
  and nobody reviewed it. So does anything written in a checkout meanwhile: only what was checked goes out.
  Remarks that take a minute stop it once too (`remarks`), when nobody is there to be asked: each is put right, or
  left with its reason (`left`), and delivered again it goes out.
  Delivering again adds commits to the same pull request. When the reviews run out with findings still open: alone, the
  work goes out as a draft with them in sight; with the person present, it is theirs
  to decide. Also `stop` (a rail ends without a delivery, with its reason) and
  `takeBackDelivery`.
- [runtime/unopened-pull-requests.ts](runtime/unopened-pull-requests.ts): a delivery that reached its
  remote and whose pull request could not be opened: why, kept beside the Spec, so that the person has
  only that step done again; and the one pull request of a chain, written in each of its Specs.
- [runtime/spec-merge.ts](runtime/spec-merge.ts): merging what a Spec, or a chain, delivered,
  when the person asks: whether each pull request can be merged now, or each branch where the
  repository has no remote, and what its agent can be asked to put right first. What is merged is
  what was delivered: a branch that moved on since (`undelivered`) waits for its next delivery.
- [runtime/left-apart.ts](runtime/left-apart.ts): what the app being built writes in the checkout while the person
  tries it is nobody's work. What changed while the agent did nothing (its actions are in the
  [audit](../audit/README.md)) stays where it is and out of what is verified, reviewed and delivered, and the answer
  names it. A file that the work has too stays in the work, and is looked at again.
- [domain/delivery-answer.ts](domain/delivery-answer.ts): what the agent is told of a delivery,
  and what comes next. [runtime/unheard-delivery.ts](runtime/unheard-delivery.ts): one that ended when
  nobody was waiting for its answer is told in a turn of its own, so a finding is never left unsaid.
- [runtime/harness-hosts.ts](runtime/harness-hosts.ts): what the harness reads of the app it
  runs in, set at start: its agent session host, what a conversation has worked and spent, the
  hours the computer slept and the missions where Intents are defined.
- [domain/supervisor.ts](domain/supervisor.ts): what the supervisor of a rail decides,
  given what it sees. Pure. A rail is a Spec built with nobody present; the supervisor
  is code, not a model. It gives the agent its first turn, tells it to go on when a turn
  ends without a delivery, waits out what passes, warns and then stops on the budget and on
  no progress, stops when Specrails itself keeps failing, and after a delivery wakes the agent
  once per failure of the pull request's checks. Every stop names the rule that caused it. An agent
  that cannot do its turns at all is not told to go on as if it worked: after two tries when its
  provider asks for a sign-in or its program does not start, three otherwise (the last a minute
  later), its Spec stops by `noProgress` with why (`code`: `signin`, `notStarted`, `silent`,
  `failed`, whose `reason` is what the provider said). When one
  runs out after the delivery, the delivery stands and the rail is over: with its checks
  passing, or none, it is as ready as any other; otherwise the last line of its log says
  which rule it was and what they said (`checks`), read once the running turn is cut. If they
  were still running, how they end is written there later (`noteLateChecks`), once, and nobody
  is woken for it. A rail
  whose mission is on another computer, archived or deleted has nobody to talk to: it
  stops too (`missionElsewhere`, `missionArchived`) and leaves its place, once the turn that
  runs has ended. What such a rail had delivered stays delivered, and when its checks fail
  it is over (`ended-mission`). Launched again, a new mission builds it, with the provider,
  model and effort of the one it had (else its chain's, else the project's provider, which
  also takes over when that one cannot be used on this computer). Deleting the card of what
  is being built stops it at once, whoever deletes it (`cardDeleted`), and so does discarding
  its Spec, as when the person stops it. `unreachable`
  ([runtime/rail-ports.ts](runtime/rail-ports.ts)) says of any mission whether somebody can
  be spoken to in it: the same rule decides whether an agent is offered to put a pull
  request right before a merge.
- [runtime/rail-supervisor.ts](runtime/rail-supervisor.ts): the same, running. One pass
  over every rail through ports (the conversation, the checks of a pull request), every few
  seconds and as soon as one is launched (`wake`). What
  it knows between passes and one line per thing it did are in the Spec's folder
  (`supervisor.json`), so a restart loses nothing. One that cannot be read or written stops
  none of the others. Reading what changed takes seconds: the Spec is read again after it, since
  the person may have stopped it, written to it or launched it meanwhile, and nothing they or a
  delivery left in its state is written over (`writtenBeside`). GitHub is never waited for: a pass
  goes by the last reading of the checks, and chains and merges are looked at beside it.
- [runtime/change-measure.ts](runtime/change-measure.ts): what the work changed,
  measured from git and never taken from what the agent says. A snapshot is a tree
  built through a temporary index: the working tree and its index are not touched.
- [runtime/start-build.ts](runtime/start-build.ts): building starts. One checkout per
  repository of the Spec, on one branch name; starting again goes on in the same
  checkouts and only changes who is present, or which conversation builds. When that one
  changes, the session of the one before is closed (`leave`), its running turn stopped
  first, before the start answers: two agents never stay open on one checkout.
- [runtime/ownership-handover.ts](runtime/ownership-handover.ts) and
  [runtime/delivered-branch.ts](runtime/delivered-branch.ts): a Spec of a shared project
  that passes from one computer to another (below).
- [runtime/stop-build.ts](runtime/stop-build.ts): the person stops a build, live or alone. The
  record goes first, then what Specrails was running for it, then the turn of its agent.
- [runtime/delivery-waiting.ts](runtime/delivery-waiting.ts): whether all that a delivery waits for
  is the person, for the inbox and for their other computers.
- [runtime/running-jobs.ts](runtime/running-jobs.ts): work that takes minutes behind a
  call that must answer soon. The call starts or joins the work and waits a bounded
  time: it gets the result, or is told it is still running and asks again. Work that
  ended between the two calls is not done again: the second one gets its end.
- [runtime/harness-failure.ts](runtime/harness-failure.ts): `HarnessFailure`, Specrails
  itself failing. Never presented as a refusal of the work.
- [domain/instructions.ts](domain/instructions.ts): what the agent is told while it
  builds (`BUILD_INSTRUCTIONS`, `modeInstructions`, `specBriefing`). Short and the same
  for every provider; the guarantees are in the tools and the supervisor, not here. The agent
  receives no more of its tool than a few lines: how each action is sent is said here.
- [runtime/build-turns.ts](runtime/build-turns.ts): how a conversation's turns run once
  its Spec is being built: in a session of their own, with the Spec's checkout as
  directory and permission to write in it. The session belongs to the conversation:
  `build-session.json` in the Spec's folder says whose it is, which one (`generation`) and
  what it was already told, and its name says the Spec, the conversation and the project
  (`flow:spec-<n>:<conversation>:<project>[:<generation>]`), so it is unique in the whole
  app. A state with no conversation is from an earlier version: it is the session of the
  conversation that builds the Spec, and goes on as `flow:spec-<n>[:<generation>]` until
  another one builds it or the session is renewed. `goesOn` says that the conversation defined the
  Spec and nobody has built it yet: live, its session goes on from what it already read (below).
  What changes in the criteria while it is built (the person amends one, answers one the agent asked for, or
  adds one in the mission that defined it) reaches the agent at its next step (`criteriaNews`), and never waits
  for the delivery or the review to be found. One that is not at work, or could not be told, reads it in its next
  turn. `told` keeps the amendments it knows of; what it changed itself is not told to it.
- [runtime/found-since.ts](runtime/found-since.ts): which of the places seen while defining are
  not as they were seen, measured in the checkout. [runtime/plan-settled.ts](runtime/plan-settled.ts):
  what the other steps of its plan settled. [runtime/spec-files.ts](runtime/spec-files.ts): the sketch and
  the pictures that go with a Spec. The first turn of a build carries the three.
- [runtime/rail-ports.ts](runtime/rail-ports.ts): the supervisor's ports in the running
  app (`createRailPorts`) and its timer (`startRailSupervisor`).
- [runtime/rail-view.ts](runtime/rail-view.ts): the rails as the person sees them, one
  row per Spec built alone, what a Spec has used, and how its build goes as the other
  computers are told it (`specProgress`). Read-only.
- [runtime/plan-service.ts](runtime/plan-service.ts): a plan, several Intents defined in
  one conversation and held together by a chain the conversation owns.
- [runtime/chain-service.ts](runtime/chain-service.ts) and
  [runtime/chain-build.ts](runtime/chain-build.ts): chains of Specs. The first is the
  person's side (view, put together, launch, hold, dissolve); the second starts each
  Spec when the one before it has finished, on the branch the chain shares, ending in
  one pull request. A Spec that stopped holds the ones behind it, and one that could not
  be started holds the chain (`heldStart`: which one, and what refused it, for whoever words it). Once that pull request
  is merged it takes nothing more: what comes after opens another one, from a branch name
  the chain has not delivered on, whichever computer did. A start that fails is tried again after
  1, 5 and 15 minutes, and then the chain is held with its reason; what the Spec itself refuses
  holds it at once. A Spec whose card is in the trash
  keeps its place in the chain and counts for nothing until it comes back; what it had
  delivered is still on the branch they share. One that comes back before the Spec whose
  work is in that checkout waits for it, and one that comes back to a chain that had
  finished holds it: nothing starts until the person launches it again. A Spec that
  another computer builds by itself is waited for only in its turn. When its turn comes to an Intent that waits for
  the person, the chain keeps which one and since when (`asking`): the notice on their phone is told from there.
- [runtime/spec-merge.ts](runtime/spec-merge.ts): the person merges what is delivered, from here:
  what holds a pull request back, and having the agent of its Spec put it right in a turn of its own.
- [runtime/checkout-release.ts](runtime/checkout-release.ts): a day after a Spec is
  over, its checkouts are taken off the disk unless another Spec still needs them. One
  whose card was deleted for good is over too. Uncommitted work goes to a branch of its
  own first, so nothing is lost.
- [runtime/bring-back-service.ts](runtime/bring-back-service.ts): what a Spec said
  before, back as a new change through the same operations as any other: an Intent whole,
  a saved Spec only in its criteria (amendments of the person), and a new Intent out of
  any version. The preview makes the change without writing it, and what it was made on
  (`expect`) must still be so. Refused while the Spec is built: its agent would not hear
  of the change.
- [runtime/core-verification.ts](runtime/core-verification.ts): runs a verification in
  Core as a process of its own (`specrails-core runtime verify --stdin`). Core
  classifies every command: passed, new, preexisting, flaky, environment, not-run.
- [runtime/unchanged-code.ts](runtime/unchanged-code.ts): the baseline is measured in the checkout as soon as there is
  one, and the agent starts writing some seconds later, which can spoil it. A check that fails and of which nothing is
  known on the code the work started from is measured then, in a copy of that code cut for it, so an old failure is
  never the work's.
- [runtime/spec-workspace.ts](runtime/spec-workspace.ts): where a Spec is being built
  (one checkout per repository) and what its verifications left. All of it in the
  Spec's own folder under the project's home: nothing is written inside a checkout.
- [domain/verification.ts](domain/verification.ts): what a verification says, as Core
  reports it.
- [runtime/pure-model.ts](runtime/pure-model.ts): one model call with no tools, the
  same way for every provider.

## Defining an Intent

The agent presents it, a reader who was not in the conversation marks it, and the
agent settles the marks before the person has to look at any of it.

- [domain/intent-input.ts](domain/intent-input.ts): what an agent sends, made to fit. A
  piece that is wrong costs that piece and never the rest, and the agent is told which part
  to send again. [runtime/intent-host.ts](runtime/intent-host.ts) says what is really in the
  project: a path that is not there is not kept. It is there, too, when only a build will
  have it. A build starts from the newest finished work, and the folder may be behind it
  ([`server/build-base.ts`](../../build-base.ts)): what was looked at in the folder only and
  is not the same there is told to the agent, and `found.commits` says the commit at which
  it was really seen. The folder is never moved.
- [runtime/define-service.ts](runtime/define-service.ts): an agent presents or corrects an
  Intent, or the steps of a plan, and is answered once with all of it
  ([domain/intent-answer.ts](domain/intent-answer.ts) has the words). The first time, that
  answer also asks for the drawing of a screen whose shape changes, when none came: the card
  is up already, and nobody waits for it.
- **One Intent is what fits in one build and can be opened and tried.** Everything else the
  person named goes in `later`, a line each and in their words: nothing is left out in
  silence, and there are no numbers of steps nor cards to read. The rest is defined when
  they ask for it.
- **What comes after it, defined too** ([runtime/rest-service.ts](runtime/rest-service.ts),
  and [domain/rest-of-plan.ts](domain/rest-of-plan.ts) for its lines). One press under those
  lines is said in the mission as what the person asks for. As that turn begins, its agent
  is told which lines are left and from which step on, and it writes the rest of a plan whose
  first step is this Intent just as it stands: the same record, with all they answered, wrote
  and took away. A step says in `takes` the lines it is of, and those leave the Intent. No yes
  takes what is in `later`, so one given meanwhile holds, and the plan goes on from a first
  Spec that is saved or being built by then. `summary.rest` says how it goes. When its turn
  ends without all of it, it says why (a limit, the network, stopped) and they can ask again.
  What was asked for is only in memory ([runtime/rest-asked.ts](runtime/rest-asked.ts)): the
  message says it by itself, and after a restart it is offered as before.
- [runtime/intent-reading.ts](runtime/intent-reading.ts): the cycle. What is presented is
  read at once, the steps of a plan at the same time, and the same call answers with the
  marks. What settles them is read once more, except in a small change; then the reading is
  closed. What whoever builds it can answer is left to them, and what only the person can
  answer is a question on the card, three at most. A reader that takes longer than the call
  (`CALL_WAITS_MS`) is told apart, in a turn of its own. The person can agree meanwhile:
  `readNow` reads what is unread first.
- **The person's hand goes first.** What they choose on the card is written by code; what
  they write in their own words goes to the agent (`afterTheirHand`, `askAgent`), and the
  rest is read again once they leave it alone. The agent learns all they did at the start
  of its next turn ([runtime/intent-news.ts](runtime/intent-news.ts)). When it follows what
  they wrote and says nothing of a question that was in front of them, it is told which one
  still waits (`notLookedAt`): their words may have answered it, or left it without sense.
- **A yes can come with a change** ("yes, but with a semicolon"). What an agent changes with
  the person's own words (`words`), and after them, needs no other yes: up to one piece for
  each word they wrote, three at least, counted from the Intent as they had it when they
  wrote them (`changedInPassing` in [`intent-card.ts`](../specs/domain/intent-card.ts)).
  Settling what the reader marks in those is part of it, and they are looked at once. With
  more than that, a question or warning they have not seen, or a change by anybody who is
  not the agent they write to, they have to say yes again.
- [domain/intent-reader.ts](domain/intent-reader.ts): what the reader is told and how its
  answer is read. Pure. It marks and never rewrites. It has what the builder will have (what
  was found, the project's guides, what is already decided), so it does not ask it again, and
  what the person wrote, in their words, so it can tell what they asked for and is not here. A
  suggestion with a figure that is in none of that is dropped. The second look is only at how
  the first was settled, and says little. It does not open the repository: tried on recorded
  Intents, it found no more there and took twice as long.
- **What a yes would take without them noticing.** The same reading says which recommended
  answers nobody asked for and not nearly everybody would take: they lose their mark
  (`leftToThem`) and the button waits for the person. Their words or a fact of the project ask
  for one only when they go against the others; and when another one gives the same and
  something more, whether they want that too is theirs to say. The reading also says with which
  of the other ways all the rest still holds (`whole`): choosing one of those needs no agent. A
  drawing that comes alone is not read again.
- [runtime/intent-service.ts](runtime/intent-service.ts): one reading, at low effort and with
  nothing left in the provider's cache, because nobody reads the same text twice: on recorded
  Intents it finds the same for a fifth less. A failure of Specrails itself
  (`HarnessFailure`) is retried once and never looks like a refusal.
- [domain/intent-sketch.ts](domain/intent-sketch.ts): the page an agent draws when seeing it
  says more than words. It is kept as `sketch.html` beside the record
  ([runtime/intent-sketch.ts](runtime/intent-sketch.ts)) with a policy first in its head
  that lets it run and load nothing, wherever it is opened. A page that needs more is not
  kept, and its agent is told what it has and in which line.
- [runtime/intent-shown.ts](runtime/intent-shown.ts): how an Intent stands, with what is
  under way in memory. After a restart nobody is at it, and it says so.
- [runtime/harness-hosts.ts](runtime/harness-hosts.ts) `setDefiningHost`: whether the mission's agent is
  at work, and how to tell it something, bound by [`server/defining-host.ts`](../../defining-host.ts).

Routes: [`project-router-tickets-define.ts`](../../project-router-tickets-define.ts)
(`/spec-intents`, `/tickets/:id/record/check`, `save`, `auto-check`, `sketch`). The agent's action is
[`mission-intent.ts`](../../mcp/v2/tools/mission-intent.ts), and what it is told of defining is in
[`agent-operator-prompt.ts`](../missions/runtime/agent-operator-prompt.ts).

## The person's yes

One gesture accepts an Intent, saves it and, when they say so, starts its building.

- [runtime/agree-service.ts](runtime/agree-service.ts): agreeing to an Intent, or to a whole plan. Everything is
  checked before anything is written, what nobody has read is read first (the yes waits for it, below), and what they
  had in front (`seen`) is compared again in the write that saves. The recommended answers they did not touch are taken and what the reader
  still marks is set aside. What has to be decided before it can start (commands written elsewhere, a place on a
  rail, a limit, the repositories) is said before anything is saved (`to-decide`); what stops the start afterwards
  leaves it saved and says why (`notStarted`). A plan is agreed to whole or not at all. `foreseeAgreement` says all
  that a yes would take with it and writes nothing: the preview of whoever asks before doing it.
- [runtime/kept-agreements.ts](runtime/kept-agreements.ts): a yes to what nobody has read yet, or is being read, is
  answered at once (`kept`), waits here and goes on by itself when the reading ends, unless by then it says something
  else or something of it is theirs to answer. When it could not be read for something that passes (`why` in the reading:
  no connection, its usage limit used up, its service failing, no session) the yes stays and it is read again (`again`),
  each time after longer; a service that fails may have been paid each time, and after an hour of it the yes is over.
  No window has to stay open for it, and it is written down: if Specrails
  closes first, `goOnWithKept` takes it up on opening, in a cloud profile once this computer knows what the others did.
  The standing of a Spec (`build/state`) and the view of a chain say it, and taking it back lets go of it.
- [runtime/presses.ts](runtime/presses.ts): each press goes with a name of its own (`press`), the same however many
  times it is sent. One that is known is answered with how the Spec stands, also after it was taken back: a phone that
  never heard the answer, or a window that lost the connection, does not agree twice.
- [runtime/about-to-start.ts](runtime/about-to-start.ts): fetching and cutting the checkouts takes a while. A start
  that closing Specrails cut there is told on opening, on the Spec that stayed saved.
- What closing cuts did not fail (`isAppClosing`, in [process-admission.ts](../../process-admission.ts)): a reading, an
  Auto Check or the next step of a chain is not written as failed. It stays as a crash would have left it, and opening
  Specrails again goes on with it or says that it was interrupted.
- [runtime/undo-service.ts](runtime/undo-service.ts): taking it back takes back their last gesture. A start that came
  apart from the yes goes back to saved; a yes, to an Intent with everything they had answered. Only while nothing is
  done: a proof, a decision or an amendment of the build is work, and so is anything in its checkout that measuring
  the project's checks did not leave there. A plan is taken back whole or not at all, and a step with nothing done can be
  taken back by itself; what comes after it is held until they launch it again. Taken back twice, it answers how it stands.
- [runtime/taken-back.ts](runtime/taken-back.ts): its checkouts go once nobody is in them: at once, when the turn of
  the agent that passed on their words ends, or on opening. What was not committed is set aside in a branch, and a
  folder with something that is in no branch stays; the answer says where (`keptIn`). A start that comes meanwhile gets
  checkouts of its own.
- [runtime/agreements-of-mission.ts](runtime/agreements-of-mission.ts): what somebody can be talking about when they
  say yes in a mission, or take it back.

Routes: [`project-router-tickets-agree.ts`](../../project-router-tickets-agree.ts), with what the app gives to these
acts in [`person-acts-host.ts`](../../person-acts-host.ts). They are the person's: from a window, from their phone or
from an assistant they use. The agent of a mission gets through only with the words the person wrote in that mission,
and [`person-words.ts`](../../person-words.ts) looks for them there, after what they answer was put in front of them.

## With nobody there

A Spec built alone has to get through hours in which nobody looks. What passes never stops it.

- **Whether an engine takes work is read, not remembered.** [domain/engine-wait.ts](domain/engine-wait.ts), pure,
  reads how its last turns ended, in missions and in Specs ([`engine-turns.ts`](../../engine-turns.ts)). Why one
  failed was written when it ended ([`turn-failure.ts`](../../turn-failure.ts)): `quota`, `network`, `provider`
  (its service), `signin`, `engine` (it does not start, or keeps failing) or nothing that anybody recognises. So a
  wait goes through a restart, and any answer ends it, also one to the person in a mission of theirs.
- **One tries for all.** After 1, 2, 5, 10 and 15 minutes and then every 30, or at the hour the plan says, and each
  time the one that tried longest ago. As soon as one is answered all go on, also what is finished and waits for that
  engine to review it; and once a review that waited gets through, so do the turns. A try that nobody answered is neither
  time worked nor a turn without progress. A Spec stops only when its engine refuses it while it answers others of the
  same model, or when it fails six times alone for something nobody recognises; the stop keeps what was said (`said`).
- **One that waits has no place.** `hasPlace` is the one account of who has one, added up for all the projects by
  [`rail-places.ts`](../../rail-places.ts), the same for the supervisor and for whoever launches or shows them. When it can
  go on it goes in line, before what has not begun. What is delivered takes none; the ones whose checks fail share one more.
- **What is finished is not given back to its agent.** A delivery that lacked something (`HarnessFailure.needs`: the
  network, git, the engine of its reviewer) is noted in the state of its rail (`noteDelivery`) and asked for again by the
  supervisor (`deliverAgain`), with no turn of its agent. While it goes out nothing else is decided of it.
- **What only the person can put right is asked once** (`asks`), by one of the Specs that wait for the same: a sign-in from
  its second failure, an engine that keeps failing after half an hour. It is one item of the [inbox](../inbox/README.md),
  one notice, and the one thing of a wait that wakes whoever listens to the [events](../events-journal/README.md).
  `tryAgain` is their Retry: all that waits for the same is tried in the next pass.
- **The limit of a Spec rules what it does by itself.** A turn that the person asked for
  ([`asked-by-person.ts`](../../asked-by-person.ts): they wrote to it, from any of their computers or their phone, or
  pressed the button that has its pull request put right) goes on until it ends, and is counted. The rules speak again
  at the next pass.
- **Writing to it takes it off its rail for a while.** It is live from then on (`personJoined`), and half an hour after the
  last word there it goes back in line (`returnToRail`). Not one that they started live or took over, nor one already
  delivered.
- **Hours asleep are not hours of work.** The marks that [power](../power/README.md) leaves each minute say when the
  computer slept or the app was closed; it is taken off what each turn worked, and the log shows it when it is
  read (`railLog`). [runtime/rails-at-work.ts](runtime/rails-at-work.ts) says which rails keep the computer awake (six hours
  for each wait, and never for a sign-in) and which ones an update asks about.
- **A wait is told once in each place**: one line of the log, one row of the conversation, written again when it is over
  (`railWaitRow`), one item of the inbox. [runtime/rail-view.ts](runtime/rail-view.ts) is the only one that turns a reason
  into a standing, with since when and when it is tried again (`railNow`): only what is paused has them.

Whole nights are in `__tests__/unattended/`: the real supervisor, missions and database, with a clock, a network and an engine
that are made up ([`__fixtures__/unattended.ts`](__fixtures__/unattended.ts)). One file for each thing that a person
would suffer; its first lines say which. What can go wrong with nobody there begins as one of them.

## What a build costs its agent

The guarantees are whole for a change of one line too (a checkout of its own, a proof that the
machine runs for each criterion, an independent review, a pull request), and they are not paid for
in turns of the agent. What keeps it so:

- **Nothing is asked for twice.** The first turn carries the Spec, its rules, what was found while
  defining (and which of it changed since), what was settled, the files that go with it, and which files the
  project has ([files-there.ts](runtime/files-there.ts): all of them while they are few, else the ones at its top and
  beside what was found). The baseline is measured while the agent starts working.
- **The one that defined goes on**, live, when it is the same provider and its session is not too full
  (`GOES_ON_TOKENS` in [mission-core-sessions.ts](../missions/runtime/mission-core-sessions.ts)): Core opens
  the build's session from the conversation's own (`providerSessionRef`), in the checkout and with the
  permissions of a build. It is told that its folder changed, and of what it had found only what is no longer
  so. The instructions of a build come in that first turn (`GOES_ON_TEXT`): Claude Code sends the ones a
  conversation was opened with on every resume, whatever it is given, until it compacts. Anything else (another
  provider, a Spec left alone) starts in a session of its own, with everything handed over; so does, at once and
  without the person seeing it, a turn that never began because the provider no longer has that conversation.
- **One call ends it.** `deliver` takes the proofs and the decisions. Each command runs once, inside
  the verification; the proofs that pass stay registered even when the delivery stops, and the ones that
  do not are kept: called again, it is sent only what changes.
- **The review reads while the machine verifies**, on the same content. Not when something says that
  it would not count: a check that failed on the base, or on the last run.
- **It can start before that.** `review` starts the full review as soon as the code and its tests are written, with the
  proofs and the decisions known by then, while whoever built the work tries it and puts right what fails. It goes in one
  message with the command that writes the last test and the one that runs them, between the two: the calls of a message go
  one after the other. It judges the work it began with. The delivery waits for it and says what it left, once and only what is surely still so
  (`leftByReadAhead`: a finding about something that changed since, there or a few lines from there, may be put right already);
  when it had ended by then, at once, before anything is run on content that is going to change. Content that did not change
  goes out with no other review; what changed is read by a check, with the whole of any criterion that nothing showed when it
  was read. What was left and could not be told, because all of it had changed, is told after that check if it is still so.
- **What is needed to try a page is there.** `page.mjs` ([browser](../browser/README.md)) opens the pages of a project in its own
  tests, as whoever visits them does, and one line of `$SPECRAILS_BROWSE` presses, writes and says what is seen. Nobody writes a
  browser for each Spec. The first turn says each only where it is there (what may be there is looked for, and that costs a
  call), with the commands that were seen to work: only the ones that a machine ran here and saw pass (`seenToWork`).
- **Its plan is a list and a number.** `plan` once with its steps, and then only `now`, beside any other
  call. The steps it never said it was at come in the answer of the delivery, and are not closed as done.
- **Builder and reviewer read the same bar** (`PROOF_BAR` in [instructions.ts](domain/instructions.ts)): a
  proof covers every case its criterion names, by the path the person takes. What falls short of that is what
  a review sends back; a case the criterion does not name is said in a note. What counts is something of the
  work left out or wrong, never something that would have to be added to it to get past the tests: any test
  can be got past that way, and a review that asks for it never ends. Nor a case nobody reaches.
- **What does not block travels with what does.** The remarks of the review come in the answer, so they
  are put right in the same go or said in a line each. A finding that is still open after a correction stays
  as it was written, so the reviewer's words about what it still lacks come with it (`stillOpen`).
- **A call waits for its work** up to four minutes ([running-jobs.ts](runtime/running-jobs.ts)), less for a
  Codex whose own settings cut before ([codex-tool-limit.ts](../../mcp/connect/codex-tool-limit.ts)). A command
  in the agent's shell may hold its turn for a minute, a minute and a half if it asks for more; past it, it goes
  to the background ([agent policy](../agent-policy/README.md)). One of a verification that says nothing is
  stopped as hung after ten times what the longest one known took, a minute and a half at least (`silenceLimit`
  in [verification.ts](domain/verification.ts)).
- **The same tests run once.** A proof that is the whole test script of a repository is written to Core as its
  standard check is (`asStandardCheck`), so the two are one run, whichever way each was written.

Measure before changing any of this: the same Spec built by the product and by an agent with nothing
but its text, step by step, and what the hidden checks say of both. A step that is saved and lets
something through is not saved.

## One computer at a time

In a cloud profile a Spec, or a chain, is built only on the computer whose turn it is
([`SpecOwnership`](../specs/domain/spec-ownership.ts)). In a project of this computer alone
every question it is asked answers yes at once.

- A start, a relaunch and the launch of a chain take the turn first, through `withTurn`,
  which does one at a time per Spec and gives the turn back when the start fails. Never
  call it for a Spec from inside its own turn: it would wait for itself.
- Taking the turn may take seconds, and the Spec may come back changed or with another
  number: what was read before is read again. The workspace is written last, so a start
  that fails, or that loses the turn half-way, removes the checkouts it made.
- What cannot be undone (a push, a merge, closing a pull request) confirms the turn right
  before it, each time. What writes the record is refused by `changeSpec`.
- What another computer delivered can be looked at here, and `MergeView.elsewhere` says whose
  it is: it is merged there, or here once this one goes on with it. A change of it is refused
  with `delivered-elsewhere`; `built-elsewhere` is only of what is not delivered.
- The address of a pull request comes with the record, so it is asked first whether it is
  of a repository of the project here ([`pr-repository.ts`](../delivery/runtime/pr-repository.ts)).
  One that is not is `foreign`: it is not read, merged, closed or written, the refusal is
  `foreign-pull-request`, and delivering again opens another one. The person puts it right
  by adding its repository to the project.
- Whoever waits for something between reading a Spec and writing it asks again after
  waiting: the supervisor with `buildsHere`, an Intent being read with `refuseRenumbered`.
- `left` in the workspace marks checkouts another computer has gone on without. Nobody
  works in them until the Spec is started here again, which first brings them up to what
  was delivered. What they held and was published nowhere stays in a branch `…-set-aside-…`.
  The next Spec of a chain goes on in one only while what was delivered on top is not
  merged; after that it gets a checkout of its own.

- What a Spec has worked and spent (`specUsage`) is what its conversation did on the
  computer that has it; `total` adds what the others did, when they did something. The
  limits of a Spec count the first: whoever goes on with it on another computer has the
  whole limit again.
- How it goes on another computer is what that one says (`SpecOwnership.told`), and never
  what is known here of a conversation, a delivery or a spending limit of this one. One
  whose computer is not being seen waits for the connection (`railStandingThere`): it
  neither works nor follows its pull request.

The Spec itself is in [`../specs/`](../specs/) (`domain/spec-record.ts`).

Routes: [`project-router-tickets-build.ts`](../../project-router-tickets-build.ts)
(`/tickets/:id/build/*`, `/spec-rails`). Starting a build, stopping it and trying again what it
waits for are the person's; the rest is what the agent asks for, and is recorded as the agent's. Chains:
[`project-router-spec-chains.ts`](../../project-router-spec-chains.ts)
(`/spec-chains/*`). The agent's actions are in
[`server/mcp/v2/tools/mission-spec.ts`](../../mcp/v2/tools/mission-spec.ts).
