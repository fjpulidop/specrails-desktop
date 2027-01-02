# cloud-profiles

Keeps the Specs, chains, cards, missions and settings of a person's projects **in step between
their computers**. The default does not change: without signing in, every project is only on this
computer. A person who signs in (GitHub, only to know who they are) has one or more named
**profiles**, puts projects in them, and opens those projects on their other computers.

The server ([specrails-cloud](https://github.com/fjpulidop/specrails-cloud), rules for clients in
its `docs/clients.md`) keeps opaque encrypted records and says who builds what. It cannot read a
Spec, a name or a setting. Code never goes there: it travels with Git, as always.
Who trusts whom, and what that does not cover: [cloud profiles: who trusts whom](../../../docs/internals/cloud-profiles-security.md).

On by default, and it asks nothing of the network until the person signs in: see `isCloudProfilesEnabled` in [feature-flags.ts](../../feature-flags.ts) and
[configuration](../../../docs/internals/configuration.md).

## Where to change behavior

| Change | Owner |
| --- | --- |
| Documents, views, routes and error words | [domain/contract.ts](domain/contract.ts) (also read by the client) |
| How two versions of a document become one, and what is told as a conflict | [domain/merge.ts](domain/merge.ts) (pure) |
| What shape a document must have to enter here | [domain/shapes.ts](domain/shapes.ts) (pure); what is done with one that has not, `leaveOut` in [runtime/documents.ts](runtime/documents.ts) |
| Commands written on another computer: which ones run here | [accepted-commands](../accepted-commands/README.md) |
| Keys, letters, recovery code, sealed records | [domain/encryption.ts](domain/encryption.ts): a verbatim copy of the server repository's `client/crypto.ts`; change it there first |
| The keys of a profile as they are kept, and which ones are good | [runtime/profile-keys.ts](runtime/profile-keys.ts) (asks nobody and writes nothing); receiving, changing and giving them, [runtime/session.ts](runtime/session.ts) |
| What a record is by the keys it is sealed with, and sealing again what is still under earlier ones | [runtime/sealed-records.ts](runtime/sealed-records.ts) |
| Who this computer is, whom it trusts, signing in and out | [runtime/session.ts](runtime/session.ts), kept on disk by [runtime/identity-file.ts](runtime/identity-file.ts); which machine it is, by [runtime/machine-id.ts](runtime/machine-id.ts) |
| Bringing, publishing, opening and leaving a project | [runtime/sync.ts](runtime/sync.ts), remembered in [runtime/store.ts](runtime/store.ts) |
| What the files say, and making them have what the cloud has | [runtime/documents.ts](runtime/documents.ts) |
| What waits in a copy that goes on only on this computer, and what of that is undone when it is opened again | [domain/left-alone.ts](domain/left-alone.ts) (pure) |
| Whose turn it is, taking over, losing a turn, what the others say of a Spec | [runtime/turns.ts](runtime/turns.ts) |
| Which computer has a mission: continuing it here, with its Spec, and what leaving the cloud does to it | `continueMission`, `withItsMissions` and `settleMissions` in [runtime/service.ts](runtime/service.ts), over the port `MissionHomes` in [ports.ts](ports.ts); whose it is, [mission-home.ts](../agents/runtime/mission-home.ts) |
| Rounds, what is shown, what a person can do | [runtime/service.ts](runtime/service.ts); how long a server that fails is left alone, [runtime/rests.ts](runtime/rests.ts) |
| What two computers changed at once: shown, and decided | [runtime/conflicts.ts](runtime/conflicts.ts) |
| A project's files as documents, and back | [runtime/project-files.ts](runtime/project-files.ts), [runtime/project-configuration.ts](runtime/project-configuration.ts) (settings, rules, instructions), [runtime/project-rename.ts](runtime/project-rename.ts) (another number), [runtime/portable.ts](runtime/portable.ts) (paths) |
| The missions of a project as documents, and back | [runtime/mission-files.ts](runtime/mission-files.ts), a `DocumentSource` that [project-files.ts](runtime/project-files.ts) is given; whose a mission is, [mission-home.ts](../agents/runtime/mission-home.ts) |
| Which missions fit in a profile | [runtime/mission-space.ts](runtime/mission-space.ts); how a long one is written, [runtime/sealed.ts](runtime/sealed.ts) |
| The app's own preferences as a document | [runtime/app-preferences.ts](runtime/app-preferences.ts) |
| What each computer spent, as a document, and back to the analytics | [runtime/spend-files.ts](runtime/spend-files.ts), read by [runtime/spend-between.ts](runtime/spend-between.ts), shown through the [accounting](../accounting/README.md#what-the-other-computers-spent) port |
| The history of each Spec, as a document of each computer, and back | [runtime/history-files.ts](runtime/history-files.ts), over the history that [specs](../specs/README.md#its-history) keeps |
| Which repository of this computer is which of the cloud | [runtime/repository-match.ts](runtime/repository-match.ts) |
| Opening a whole profile: its list, what is linked, cloned or left to the person | [runtime/open-profile.ts](runtime/open-profile.ts) |
| The folder of the copies: whether it serves, what is in it, a free name, clones that were cut | [runtime/clone-folders.ts](runtime/clone-folders.ts) |
| What this computer lacks for the projects of a profile | [runtime/missing.ts](runtime/missing.ts), looked for by [cloud-profiles-equipment.ts](../../cloud-profiles-equipment.ts) |
| What the person can ask another computer to do: the list, the shape of each one, what says that it is still as it was seen, the reasons of a refusal | [domain/orders.ts](domain/orders.ts) (pure, it runs in a browser too) |
| Whether a computer can be asked, what the person has in front of each kind, and what each kind carries | [domain/asking.ts](domain/asking.ts) (pure, for this computer, MCP and a phone; the window says why not with the same rule, in [order-words.ts](../../../client/src/features/cloud-profiles/lib/order-words.ts)) |
| What becomes of what was asked: its number, what each word of the server and each answer changes, when it is too late, and when it only is that the clocks of the two differ | [domain/order-state.ts](domain/order-state.ts) (pure, for this computer and a phone) |
| Attending to what comes, step by step | [runtime/order-runner.ts](runtime/order-runner.ts) |
| What goes, its number, its answer and taking it back | [runtime/order-sender.ts](runtime/order-sender.ts) |
| Which routes of the app each one is | [runtime/order-kinds.ts](runtime/order-kinds.ts) |
| The schedule of another computer, read and changed from here | [domain/schedule-there.ts](domain/schedule-there.ts), [runtime/schedule-there.ts](runtime/schedule-there.ts), `schedule` in [runtime/orders.ts](runtime/orders.ts): a `call` that goes to that computer's own routes |
| A mission that begins on another computer, or is sent to one | `carry` in [runtime/orders.ts](runtime/orders.ts), `startThere` and `sendThere` in [runtime/service.ts](runtime/service.ts): the same call that a phone makes, and the same door there |
| What a phone does here through the cloud, as if it were connected directly | [domain/phone-calls.ts](domain/phone-calls.ts) (pure, it runs in the phone's page too), [runtime/phone-calls.ts](runtime/phone-calls.ts); its door, `answerPhoneFromAfar` in [mobile-mcp.ts](../../mobile/mobile-mcp.ts); the phone's side, [calls.ts](../../../client/src/companion-cloud/calls.ts) |
| The direct line of a phone: who gets one, what goes over it, its limits, when it is closed | [domain/live-link.ts](domain/live-link.ts) (pure, it runs in the phone's page too), [runtime/live-links.ts](runtime/live-links.ts); the WebRTC end, [cloud-live-peer.ts](../../cloud-live-peer.ts); the phone's side, [live.ts](../../../client/src/companion-cloud/live.ts) |
| What of a Spec or a mission can be answered from elsewhere | [runtime/order-asks.ts](runtime/order-asks.ts) |
| What was asked, and whom this computer accepts | [runtime/order-ledger.ts](runtime/order-ledger.ts) (`cloud_orders`, `cloud_order_senders`) |
| When the mailbox is looked at, and all of the above together | [runtime/orders.ts](runtime/orders.ts); what the app does for it, [cloud-profiles-orders.ts](../../cloud-profiles-orders.ts) |
| What a phone leaves for a computer to send it notices, where they may be sent and what they may open | [domain/notice-box.ts](domain/notice-box.ts) (pure, it runs in a browser too) |
| What of a document is worth telling a phone, once, and for how long | [domain/notice-rule.ts](domain/notice-rule.ts) (pure, it runs in a browser too: Companion finds what is new with it, in [news.ts](../../../client/src/companion-cloud/news.ts)) |
| What a computer has already told, and what waits to be told | [runtime/notice-ledger.ts](runtime/notice-ledger.ts) (`cloud_notice_looks`, `cloud_notice_facts`, `cloud_notice_phones`, `cloud_notice_queue`) |
| When it is told and to whom, and what is done with each answer | [runtime/notices.ts](runtime/notices.ts); one notice on its way, sealed, [adapters/push.ts](adapters/push.ts) |
| What a notice says, in its 8 languages | [domain/notice-texts.ts](domain/notice-texts.ts) (pure, it runs in a browser too) |
| What each computer says of itself: its version, whom it accepts, what it has open, which agents can work on it, how its notices go | [runtime/computer-documents.ts](runtime/computer-documents.ts) |
| What is left of its plans, and what each agent of a mission used, for the phone | [domain/plans.ts](domain/plans.ts), when they are read and said, [runtime/plans.ts](runtime/plans.ts); in the computer's document and in each mission's |
| HTTP to the server | [runtime/cloud-api.ts](runtime/cloud-api.ts); for how long it is left alone, [runtime/rests.ts](runtime/rests.ts) |
| Deleting the account | what is brought first and what is told, `deleteAccount` in [runtime/service.ts](runtime/service.ts); asking for it and forgetting who this computer was, in [runtime/session.ts](runtime/session.ts) |
| `/api/cloud` and the page after signing in | [adapters/http.ts](adapters/http.ts); what is asked of other computers, [adapters/orders-http.ts](adapters/orders-http.ts) |
| Who may work on a Spec, as the rest of the app asks it | [spec-ownership.ts](../specs/domain/spec-ownership.ts) (port, in `specs`), given by [runtime/binding.ts](runtime/binding.ts) |
| Composition | [cloud-profiles-setup.ts](../../cloud-profiles-setup.ts), started in [index.ts](../../index.ts) |
| Window | [client feature](../../../client/src/features/cloud-profiles/) |
| Reading the profiles from a phone and asking the computers from it, without one at hand | [companion-cloud](../../../client/src/companion-cloud/README.md), which runs [domain/](domain/) and the MCP tools in Companion's page: what changes here in a document, its shape or its encryption changes there too, and Companion needs a new build |
| MCP v2 parity | `specrails_projects`, action `profiles` ([cloud.ts](../../mcp/v2/core/cloud.ts)) |

## How it works

- **The files are the truth.** Every part of Specrails goes on reading and writing the same local
  files. A round reads them as documents (one for each Spec, chain, project settings...), compares
  each with the last content both sides had (`cloud_documents`) and sends what is different.
- **A round**: finish what was being sent, bring what is new, merge it into the files, take or give
  back turns, publish. One at a time for each profile. Every 10 s while a window is open or
  something is being built, every 60 s otherwise, and at once after a change made here. One light
  request is enough to know that nothing has changed.
- **A server that fails** is asked for less ([rests.ts](runtime/rests.ts)). A failure on its own changes nothing. From the second one in a
  row it is left alone, up to 20 s, 40 s and then a minute, each computer a different while. Rounds go on counting what changes
  here, and ask for nothing. Everything, the mailbox and each profile rest separately: what fails with one profile does not hold
  the others back, and costs one or two requests a minute more until it is over. What the person asks for (an action, updating now,
  opening a window) is tried at once, also when it is asked while a round is failing, and so is what has just come to the mailbox:
  somebody may want a build stopped. Signing out asks again when something failed, and leaving a project always tries to publish what
  is here, whatever was known of the cloud. Having no network here (`hasNoNetwork`) is not a failure of the server: it is
  asked at the usual pace, to be in step as soon as there is one.
- **A server that asks to be left alone** (429 `slow_down`, `isToWait`) did nothing of what it was asked, and nothing is wrong with it. `cloud-api.ts`, where every
  request passes, sends nothing more to that address until `retryInMs` is over (an hour at most, whatever it says) and answers the same in its place, whoever asks:
  here not even the person cuts it short. A round just ends: the cloud is not `offline`, nothing is told or marked, and what was waiting to go (`cloud_outbox`, an order,
  a removal, new keys) goes later as it was. What the person asked for is refused with `slow_down`, and starting, delivering or taking over
  a Spec with `cloud-slow-down` (`OwnershipErrorCode`): to be tried again in a moment. A chain that runs waits, and tries again by itself. `too_many_orders` is another 429, only of the orders.
- **Merging** is by field, by criterion and by element. What only one computer changed is taken.
  What both changed keeps what was already published and becomes a conflict with the other value in
  it, for the person to choose. A criterion of a saved Spec still changes only by amendment. The app's
  own preferences are never asked about. A Spec that ends up in two chains stays in the one that is
  running, else in the first; who had put it in the other is told.
- **An Intent** travels with all that the person agrees to: the options and the decisions with what each one writes, what
  was found, how it will be seen. What only the app writes of it (what was found, how its reading went, the page that shows
  how it would look) is never asked about: the last one stands. That page is `sketch` in the document and not one of its
  `texts`: an older Specrails deletes a text it does not know, and leaves a field it does not know alone. One that does not
  begin by closing itself (it runs and loads nothing) is not written here, and is still the others'. When the record of an
  Intent arrives, its folder says when (`arrived.json`): what the person had said here before was not about what it says now.
- **Conflicts** belong to the project of this computer. They outlive leaving it, its being taken out of
  the cloud, and another account; they go when the person decides, or with the project. The state of a
  Spec, and what goes with it (its pull request, why it stopped), moves only with its own actions, and
  what was deleted has no place to go back to: those say `canChoose: false`, and are read, copied and
  closed. One whose other value is in force after all is over. Choosing the other wording of a
  criterion makes an amendment, so where the app refuses one (a closed Spec) the conflict stays and the
  refusal says why.
- **The first time** a project opened here meets the one in the cloud, there is nothing to compare its
  settings with: what only one of them has stays, the cloud's are used for the rest, and one notice names
  the ones that gave way here.
- **Numbers.** A Spec created here with a number already used in the cloud takes the next free one,
  and the person is told. A number is never given twice. A copy that was apart for a while is known
  by its creation date. One that is under way here keeps its number until it ends, and waits: the
  problem `number` says which.
  A chain waits for the Specs of its own that the cloud has never had, as one that does not fit: until they are
  there, somebody else may use their numbers.
- **Missions** are rows of the app's own database, with the same ids on every computer, so an arrived one is
  listed, searched, archived and deleted like any other. `home_computer` says whose it is, and `remote_files` is
  not null in every message that another computer wrote: that is how the app knows that the person did not answer
  *here* (`personWroteSince`). A message of a person or an agent is never lost: one that the cloud has and is
  missing here is put back, and so is a whole mission whose row is gone. Only the app's own rows (`system`) can be
  taken back, and when two computers changed one the cloud's stays. A deletion is a row in the trash, or a
  mission deleted for good that `cloud_missions_gone` remembers until the cloud knows; a mission that is in
  another project is deleted from this one only by the computer that moved it. What is received deleted goes to
  the trash, and what is received archived is archived, unless its agent is working here or this computer builds a Spec
  in it: then it stays, and goes up again as it is here. Messages of the same second keep the order
  of the document (their rows are numbered again).
- **While an agent works** its mission goes up when it has finished saying or doing something, each thing with the turn it is of:
  the first one at once, and then after a rest of three seconds to a minute, longer the more the mission weighs (`restOf`: 4 KB of it for
  each second), because all of it goes each time. For ten minutes after somebody writes in it from another computer or a phone it weighs four times
  less (16 KB), since they are probably in front of it there. That it starts and that it ends, in the next round.
  What a turn of 47 seconds that finishes something every four sends, with a mission of each weight:

  | The mission weighs | Nobody wrote from elsewhere | Somebody did |
  | --- | --- | --- |
  | 10 KB | 12 times, 156 KB | 12 times, 156 KB |
  | 100 KB | 2 times, 204 KB | 7 times, 719 KB |
  | 300 KB | once, 301 KB | 3 times, 908 KB |

  What it is still writing does not travel, nor where the calls of a line of work are (`STAYS`): they are read on the
  computer that made them.
- **What missions may take.** They go after everything else, the ones where something was said last first, and have
  30 MB sealed and 10,000 records of a profile (`LIMITS`). What does not fit stays on its computer: that is a
  notice (`missions_out`), said once, and not a problem of the profile, which would never be in step again. What the
  cloud already has is not taken out to make room, because that would delete it everywhere. One that grows too
  much goes on saying everything but its new messages: above all, who has it.
- **Reading them costs little.** A mission is read again only when something of it changed here (`agent_conversations.changes`,
  which the database itself counts up with whatever is written in its messages, in what became of them, and in its turns once
  they are over) or there (`versions` of `read`), and the store parses what the cloud has of one only when somebody looks at it.
- **Turns.** Each Spec and each chain has its own, and nothing else covers it. Building takes it before
  anything starts, and needs a connection for it; launching a chain takes the chain's and that of each
  Spec it still has to build, all or none, so it goes on by itself without a connection. Nobody else can
  change, build or deliver it until it is closed. Before something leaves the computer (push, pull
  request, merge) the turn is confirmed. A person may take over from another computer: that one stops
  and keeps its branch, and what it had not published becomes conflicts there. A Spec whose chain that computer
  has too, launched or a draft with a Spec under way, comes with the whole chain. So it is the chain that has to be asked
  for: when only the Spec was, once this computer is up to date it is refused with `more_comes`, nothing is taken, and the
  person is asked about the chain. A turn is lost by looking
  at who has it, not by being told, and a take-over is written down before it is asked for: a lost
  answer or a restart leaves nothing half done.
  A turn counts only on the computer that asked for it (`asked` of `StoredClaim`, written before the request leaves): one
  that the server hands out by itself starts nothing, is not shown as this computer's and is given back in the same round.
  What is known from before that was written down counts as asked for if this computer held it and was not giving it back.
  One whose release got no answer is asked for again when it is needed (`isGiven`). A chain that nobody has is
  taken up again only where it was started (`isStartedHere`), whatever the server says and also signed out, so a server
  that goes back to a copy leaves a running chain where it was. The person can always launch it, or take it over.
- **A mission is on one computer at a time**: the one where it began, or the last one where the person continued it
  (`home` in its document, `home_computer` in its row, empty for this one). On the others it is read, renamed, made a
  favourite, archived, deleted and forked; nothing is said in it and nothing starts in it (what
  [missions](../missions/README.md#missions-on-the-persons-other-computers) refuses). Continuing it here needs a connection:
  the profile is brought up to date, the Specs that the other computer builds in it are taken over first, and this one
  publishes itself as its home on top of the last version there is. Those are the ones that somebody has begun: one that
  waits its turn in a chain opens a conversation of its own and stays with its chain, whatever mission it was defined in.
  With one that is being built in a chain comes the whole chain.
  **Nothing comes that the person was not told of.** They are told from what is stored here (`comesWithMission`), which may be
  old, so their yes brings what they were told (`ToldToCome`), and it is compared with what there is once the profile is up to
  date, and again before each Spec is taken, also when that one joins a chain at the last moment. With something else in it nothing more is taken: `more_comes`, with the whole
  list, and they are asked again. A chain is the same one whichever of its Specs it is with, and something that was told and
  is over by now stops nothing. Who says nothing (a window or a client from before) told them nothing.
  The cloud refuses the mission when another computer got there
  first, and then that one has it (`mission-elsewhere`, with its name). Until the cloud has taken note the row holds
  this computer's own id, `coming`: what is published already says so, and nothing can be said in it yet. So whatever is
  cut in between leaves it on one computer: the rounds finish what the cloud accepted, or still accepts (`settleMissions`),
  and what never got there is given up in the round that finds that the cloud has moved on, before anything is published
  (`giveUpOnTheWay`). The person asks again if they still want it. The computer that loses it finds out in its next round. What
  it said until then is not lost: the messages of both are kept, and those that arrive when the mission already goes on here are
  told to its agent (`late`).
- **A Spec and its mission** go together as far as they can. `SpecDocument.mission` is the conversation of the Spec, linked
  on each computer once both are there. Whoever takes a Spec or a chain over continues its missions too, and whoever starts
  a Spec, the one of that Spec, unless the other computer builds something else in it, its agent is working in it (as far as
  that computer is seen, and unless what it was doing is what was taken) or the cloud does not let it: then the Spec is built
  in a new conversation. Launching a chain continues none, nor does each Spec that it goes on with.
- **A mission that is live on another computer is not archived from here** (`isMissionLive`): its agent is working there, or a
  Spec is being built in it, as far as that computer is seen: of one that is gone nobody would ever see the end. If it comes
  back and still builds, the mission goes on there. It is refused as one that is live here is.
- **In a project that is only on this computer every mission is of this one**: after leaving the profile, being taken out
  of it or deleting the project. Signing out frees none. A mission whose computer is not in the account any more is
  continued like any other: it is not waited for.
- **How a build goes** (`SpecDocument.progress`, [spec-progress.ts](../specs/domain/spec-progress.ts)) travels in the Spec's
  document, one part for each computer that worked on it. Only the computer that builds writes its part, from
  its conversation (`specProgress` of `harness`), and the part changes only when something happens: a turn starts or
  ends, the step of the plan moves, it waits, it delivers. It says since when its agent works, never for how long, so
  the clock publishes nothing. `index.ts` asks for a round when one of those happens, at most every 4 s for a project
  (`paced`). Whoever loses the turn leaves its part as it was published, and with the turn back it is its to tell again,
  also before the Spec is started here; a part of somebody this computer was in the account before is this computer's.
  Whether it has the turn is asked of what is stored (`hasTurn`), never of `ownership`, which reads the files. The others
  read it through `SpecOwnership.told`, and the window through `CloudView.builds`; the windows are told that one Spec
  changed, not the board.
- **Why a rail waits** goes in the two words that every version reads (`held`), with the better one beside them (`why`:
  its service, a sign-in, its engine). Of what its supervisor knows (`SpecDocument.rail`) the others get how it stands and
  what it asks of the person. What this computer goes by to go on with it stays here (`RAIL_STAYS`), and what the others
  say does not take it away.
- **Whose work goes on.** A computer that has not been seen for `GONE_AFTER_MS`, that is not in the account any more, or
  that nobody has been asked about yet since the app started counts for what it did, not for what it was doing (one
  `isGone` for Specs, chains and missions). When each one was seen is told by the server's clock and compared with this
  one's: the session corrects it by what the server says of this very computer, when they are over two minutes apart.
- **What it left waiting for the person** is another question: one that is only asleep answers for it when it is back, and one
  that is not in the account any more never does (`hasLeft`, `SpecOwnership.abandoned`). Only then what it asks is
  listed on the others. Who left is written down in the identity file, so it is known from the start of the app and
  without a connection (`CloudView.left`, the one answer that the window and the MCP read too): an empty
  `computers` says nothing about anybody.
- **A computer that stops taking part says so first**: what it did stays told, a rail of its own waits for a connection,
  and none of its missions has an agent working. Signing out, the last round says it (`isLeaving`). In a project that
  is not open here any more (left, or removed) what is stored is put so and goes up from there (`atRest`), also without a
  connection at that moment. The turns stay with it: whoever goes on with it takes it over.
- **A copy that goes on only here** (the project was left, or another computer took it out of the cloud, or somebody else signs in)
  has nothing being built by another computer: nobody would ever finish it there, and shared again it would say that
  this one builds it. So a chain that was moving there is held, and a Spec that was being built there is stopped, with a
  reason that names that computer (`leftAlone`, called by `letGo`); what has its checkout here goes on. In the cloud nothing changes:
  the computer that builds keeps its turn and its work. Opened from there again, that wait is nobody's choice: it gives
  way to what the cloud says and is not told as a conflict (`asIfNotLeft`). What the person decided meanwhile is.
- **A failure is of one thing.** A project whose files cannot be used, or a document that cannot be put
  in them, waits by itself and says so (`SyncProblem.detail` begins with the name of the project). The
  rest of its profile, and the other profiles, go on.
- **A document that is not what it says it is** (a list that is not a list, a branch that Git would take for an option, no end)
  is not used: that it opens only says that a computer of the account sealed it. None of it is written down, the person is told once
  (`unusable`, one notice for each computer and project, which grows up to a hundred names), and the rest goes on. What this computer and the cloud had in
  common goes on being that over the new revision, so it is not published over it by itself, what is changed here is, and a
  later good one enters as always. Of a Spec, a chain or a mission that was never here, its number is taken. Fields, kinds and
  labels that are not known are fine: they are of a newer version. A new field on which something is decided goes in
  [shapes.ts](domain/shapes.ts) too, accepting what is already in the cloud.
- **Commands** of a project (its checks, and the proofs of its Specs) run on the computer. The ones there are when a project is
  opened from the cloud are accepted with it; what another computer writes later, or had there when this one shared its own
  copy, [waits to be accepted here](../accepted-commands/README.md), and goes on travelling as it was written.
- **What the person asks** is done when it is written down here: sharing answers done and the rounds
  take the rest, which the view says is pending. The same action asked twice at once is one; one that says
  something else (another profile, another folder) waits for it. Something that was already done, here or on
  another computer (removed, left, decided, taken), is done.
- **Cloning** is only from GitHub, as in the rest of the app: over https, and once over SSH when that cannot read
  the repository. Of another server the person clones it and opens its folder. A secondary repository that cannot
  be cloned does not stop the project from opening: a notice says which (`not_cloned`).
- **Opening a whole profile** goes through its projects that are not here, one at a time and without anybody
  waiting: what this computer already has is linked, what is on GitHub is cloned under a free name, and the rest is `manual`.
  Nobody says which project is which, so one of this computer is linked only when there is no doubt: same repository and same
  name (in either case of letters), and nothing else like that here or in the cloud. A repository may have several projects, so
  its only project here may still be another one: then it is `manual` with `candidates`, their names, and the person says.
  Putting a project of this computer in a profile follows the same rule: with a doubt it goes there as another project.
  Without any of them, a folder directly in the chosen one that has the repository is opened as a new project: never the main
  folder of a project of this computer, not even one that is not there any more, and each folder for one repository only.
  Each one is opened as when it is opened alone,
  so a failure is of that one. Without a session or a connection it stops, and asked again it goes on with what is not
  open. Closing the list finishes the one it is with. Only one profile is opened at a time (`opening`). The list
  (`CloudView.opening`) changes with the state of a project, never with the percentage of a clone, and lives as long as
  the app: after a restart what was opened stays open and the rest is not here. One that ended with everything open is over
  as soon as the profile has another project. These projects are registered `quiet`: no window goes to them.
- **A clone that was cut** (the app was killed) would leave half a folder in the way. Where one is being made is written
  down first (`cloud_cloning`), and what is still half there is removed when the app starts again: only a folder that
  this app made and that has no index yet, which Git writes last.
- **What is missing** is asked for (`GET /profiles/:id/missing`), never pushed: programs, agents those projects are set
  to use, variables without a value and repositories that are not here. It uses what the app remembers of its own
  detections unless it is asked `?again=1`, and says `unchecked` when something did not answer in time.
- **Signed out**, or waiting to be let in, every project behaves as a local one for what the person does.
  By itself this computer goes on with nothing that another one had when it was last seen, or that the person
  was only taking from it (`builds`); starting it here makes it of this one. What was known is kept, so signing in again merges instead of
  starting over. Another account starts empty.
- **Out without having asked for it** is said in the window (`account.signInError`): `signed_out` (this computer was removed, or the account was deleted),
  `not_invited` and `blocked` (this GitHub account may not use this cloud). In the three cases everything that is here stays, as when signing out, and the window says so.
  Nobody else can be asked any more (`putOut`), so what the person does goes on here with what was last known: a mission that another computer had is continued here, after saying that the other one will not
  find out and that what it had not uploaded is not here, and a project that was arriving enters with what had come. Who signs out by themselves goes on being asked to sign in for that.
- **What waits for the person to choose** (`conflicts`) is of the projects of this computer: it is shown, and settled, whoever is signed in.
- **Deleting the account** (`DELETE /account`, only where the cloud says `account` in its `features`: `account.canDelete`) takes away all that the cloud keeps, for every computer
  and phone. On each computer it is as signing out: its projects go on as local ones with all they had. This one forgets its token and its keys at once, and the others in their next round, with `signed_out`.
  - **Nothing is lost without a word.** Nothing is uploaded on purpose, because nobody would read it, but what the others had published and is not here yet would go with the cloud. So it is
    brought first, and without an answer of the server nothing is deleted. What would still be missing here is named (`not_all_here`): a project that is not open here, one with something
    that could not be put in its files or that waits for the person to choose, one whose files are missing or from before, a profile that does not open. While a profile or a project is being opened, here or by the person in the window, it is not deleted (`opening`). It is deleted only when it is asked for again `without` those names; if there is more by then, it is told again.
  - **Nothing is half done.** What is in hand of another computer's orders ends first, and nothing else is taken. No round, nor anything else that changes the account, goes on at the same time.
    That it was asked for is written down before (`deleting` in the identity file): when the answer is lost the person is told that it is not known (`maybe_deleted`), never that nothing was done. `signed_out`, also after a restart, says that this computer is not in the account any more, because it was done or because another one removed it meanwhile:
    what follows is the same, and the person is told both. Finding the account there says that it was not done. Then only the person asks for it again.
  - **What was of another computer is of this one.** With the account gone nobody else can go on with it here: its missions can be continued without asking, and what it was building stops as with a computer that left,
    with its name, which is written down before asking for the deletion (`cloud_ended`).
  - **The person types their GitHub name**, which the server of this app checks (`name_differs`): no caller does it with a yes alone.
  - The daily copies of the cloud take up to about five weeks to forget it, and whoever asks for it is told so.
- **A computer is a machine.** The identity remembers which one it was made on: in a copied home folder
  it is not used, and the person signs in again there. Computers with another key than the one that was
  compared, removed ones that come back, and ones whose letters were not compared here get nothing, and are shown
  (`CloudView.untrusted`).
- **Computers with different versions.** What a version does not know it keeps as it came, stops nothing, and is read when
  that computer is updated. The first version took everything under `project/` for something that it knew, so the kinds that
  came later have their names apart (`mission/<project>/…`, `spend/<project>/…`, `history/<project>/…`), here and in the cloud. A new kind goes in
  `APART` of the [contract](domain/contract.ts) too.
  When something that the person was told that stays here begins to travel, who already shares a project is told once, before
  it goes up (`travels_more`).
- **The server went back** to an older copy: nothing here is lost. It is read again from the start
  and what it no longer has is published again. Each sealed content says which writes of which computers it
  comes from (`writes`), and that is what tells a version somebody wrote over from one that went its own way
  after the copy. What is only published again adds no mark of its own, so it does not pass for a change: whoever had
  changed or deleted it since says so again, and that stands. A project that was taken out of the cloud stays out,
  whoever puts it there again because they had not heard: there it goes on as a local project, and is told. A deleted
  profile is not deleted again by itself: it is listed, with nothing of it open, and the person deletes it.
  Each write, take-over and release says which past it was decided on, so one decided before
  the server went back is refused by the server itself (`rewound`), read again and decided again.
  Two things may still need the person after it. A Spec can end up twice, under two numbers, on every
  computer: when its title was changed on one before it heard of the new number, or when the server goes
  back more than once and a computer publishes it again under a newer number, because it does not have the
  project open, cannot read it, or has something under way with the old one. After more than one, a deleted
  Spec can also come back under another number: the deletion of who did not know the one here is not followed.
  Nothing is merged by itself, and the person deletes the one that is not needed. And a
  chain that two computers changed on their own, with different Specs under the same number, is told
  as a conflict.
- **Which profile is shown** is the person's choice (`PUT /active`). Until they make one it is where their projects
  are: this computer when it has any of its own, and the first profile when it has none.

## Keys

- **Whom this computer trusts** is only who the person compared letters with on it. Being in the account, or that another computer
  let somebody in, is worth nothing. `trust/<id>` documents are still written, for earlier versions, and of them only the removals
  are believed. Who was trusted before this rule stays. Two computers that are both in have letters of their own
  (`ComputerView.compare`, `POST /computers/:id/compare`), other than the ones of somebody who comes in; it is done once on each. Until then neither
  gives the other new keys: that one waits (`waiting_key`) and says so. The letters go on being shown where they were compared, because the other one may need them again.
- **Who was removed.** What a person says (`dismissed`: here, or on a computer that is trusted here) is for ever: a server that has it again is asked to remove it, every time.
  What only the server says is not passed on to the others, and lasts while it says so. When it has that one again, after going back to a copy, nobody here knows whether somebody wanted it
  out: the trust does not come back, it is shown as `unknown`, and the person compares its letters once more or removes it.
- **When they change.** Removing a computer or a phone changes the keys of every profile whose keys are held here, in the same request that removes
  it, so whoever is out reads nothing written afterwards. The person can also ask for it (`POST /keys`; `POST /profiles/:id/keys` for one that waits
  for keys this computer was not given). The first phone changes them too, because a phone is only let in where the keys of reading and writing are apart
  (version 2 on). While there is one, a profile that was made elsewhere changes its first keys here once all that is in it was read, and not before: who wrote it may be off for days.
  Who was removed without a change, with a cloud that did not know how to, with an earlier version or while a profile did not open here, is in `keys.kept` until the person asks for one.
- **Another way in.** A phone may also be paired directly with a computer (`server/mobile`), which this module knows nothing of: its removal from the account
  does not end that. Nobody can tell which paired phone is which phone of the account, and each computer only has its own list. So the window, and `remove_computer` of the MCP server,
  show the ones of this computer for the person to say, and send them to Settings ▸ Mobile of the others.
- **The new version** is one more than the highest ever seen here (`highest`) or there, and nothing is written with keys below it: a server that goes back
  to a copy cannot bring back the ones of somebody who is out. Then they are changed again before anything goes up (`mayBeOut`).
- **Which ones are good.** A server can only name keys. They are taken when a computer that is trusted here sealed them, they are the ones it names, their ring opens,
  and everybody removed here is in its `out`. There may be several envelopes: the ones that do not open are passed over.
- **Every write names its keys.** When they are others by then (`key_changed`) nothing was written: they are looked for and what waits in `cloud_outbox` is sealed again and
  sent, once, under its same `changeId`.
- **What was written with earlier keys** could be of somebody who is out. It is only believed when it is what this computer already has. Whoever has it seals it again
  (`sealAgain`); who does not waits for one that does (`waiting_seal`), or the person goes on without it (`goOnWithout`) and it arrives if it is ever sealed.
- **What does not open** with the keys of now is put aside (`cloud_aside`) and the rest goes on. What was known of it here stays and is not published over it by itself: the person
  is told (`unopened`, `ProfileView.sync.unopened`) and may put back what this computer has (`writeOver`).
- **The recovery code** goes on working when the person changes the keys. When somebody is removed it stops, because they knew something of it: the window makes the new one
  right after. One that somebody who is out knew of and that is still in force is to be replaced (`recovery.renew`). `trust/recovery` is never sealed again as it was, because what is sealed
  from then on is also for phones: it is written again, hidden from them, by a computer that has the code in force.
- **A phone** gets keys that read and cannot sign, and its letters say that it is a phone, so a server that says that it is a computer shows others. Another computer that changes the keys gives it the new ones only once their letters were compared there too.
  One that an earlier version took for a computer was compared with other letters: it is as if nobody had, and it is given nothing until somebody does.
- **Cut at any point** (`owed` in the identity file) the change is finished in the next round. New and old keys are kept in one write, next to the first one, which
  an earlier Specrails goes on finding where it was. With it alone, that one writes nothing false and builds nothing that is shared, and what is changed there
  waits and is joined once it is updated. But it does not say that it needs the update: it says that the cloud answered something unexpected and that it keeps trying.
  So the person is told on the computer that changes the keys, before it does, which ones will stop.
- **The only one that opens a profile** is not removed (`only_key_there`): what is in it would be lost.
- **A cloud that does not change keys** (it does not say `keys` in its `features`): removing works as it did and `CloudView.keys` is not there, which is how the window
  knows what to say. Once a cloud has said it, one that no longer does is not believed in anything (`older_cloud`): nothing goes up or arrives until it says so again.
- **Who may do all this** is the person at a computer: each route says its callers ([http.ts](adapters/http.ts)), and the
  [security page](../../../docs/internals/cloud-profiles-security.md) has them all.

## Spending

`spend/<computer key>/<YYYY-MM>` of a project: what one computer spent in one month, added up by day, category, engine
and model. Only that computer writes it, so there is nothing to merge. The others read it from `cloud_documents`; it is not
copied anywhere else, and leaving the cloud is enough for it to stop being shown.

- **The key** comes from the account and the machine through a hash: the same after signing out and in, another on another
  computer with the same home folder, and it says nothing about the machine. The name is not in it: the document has the
  id of the computer, and one that is not in the account any more is "another computer". Two Specrails on one machine, each
  with its own home folder and its own place in the account, share the documents: each one has its ledgers there, and signs it
  only when it has something new to say.
- **Days** are the ones of the computer that spent, in its time zone. A month is added up again only when its mark
  changes, also a closed one whose costs were corrected.
- **Ledgers.** A document has a part for each ledger it was made from. This computer only ever writes the part of the
  ledger it has: after setting it up again, or adding the project again, the earlier part stays and is told as its own. A
  ledger that went back to an older copy is known because the last runs it told are missing and some day has less than
  it said: the difference is kept apart, and dropped if those runs come back. For a total of the whole app (`inApp`), what the
  app still counts of an earlier ledger, under the id the project had then, is taken away from it.
- **Known limits.** Of a home folder copied to another computer, what was spent on the day of the copy may count twice, and
  everything before it if the two computers are in different time zones. A machine that cannot be told apart gets another
  key when it signs in again; days that are identical count once. Two Specrails that say they are the same machine (also two
  copies of one virtual machine) each show what the other spent as spent on this computer. Where a project was added again and the
  computer then changed its time zone, what its earlier missions spent around midnight may count twice in the totals of the whole app.

## The history of a Spec

`history/<uid of the Spec>/<computer key>` of a project (the key is the one of [spending](#spending)): what was changed in one Spec on one computer. Only that computer writes it, so
there is nothing to merge: the window puts together the ones of every computer.

- **After its Spec, and never in its way.** It is told once the Spec has a name in the cloud. One that cannot be read, written or
  made to fit leaves the Spec, and everything else, as it was.
- **What fits.** The lines all travel, and what the Spec said after each one while the document is under 64 KB: how it
  is now, how it was saved and how it began first, then from the newest back. What is left out stays readable on the computer that has it.
  All the histories of a profile take at most 8 MB and 4,000 records: one that has no room is whole here, and nothing waits for it.
- **What arrives is data.** The document must name the computer that its own name says; its size is bounded before and after it is
  decompressed, and each line has its shape checked: what is not known is left out. Who did each thing is what that computer says.
- **Forgotten and cleared** travel in the document of the computer where it was asked, and each one erases its own lines when it
  hears of it. A computer that never connects again keeps its copy, and the person is told so before saying yes.
- **Sharing a project** sends the history that its Specs already have, also from when it was only on this computer. An earlier version of the app
  keeps these documents as they came, and shows nothing of them.

## Asking another computer

The person can have another of their computers build, stop, answer, deliver or discard a Spec, launch or hold a chain, and write in a
mission or interrupt it. They do it from the window or, with their own yes each time, through MCP; or from a phone of the account. **No computer obeys
another one, or a phone, until its person says so on it.**

- **Whom it accepts** is of each computer (`cloud_order_senders`), nobody to begin with, and only its own window changes it
  (`PUT /computers/:id/orders`). It asks for letters compared on this very computer; letting a phone in says nothing of its orders. One that
  leaves, or comes back with another key, is not accepted any more: removing it takes that away before anything else, whatever becomes of the
  rest, and what it was asked for and did not answer is `unknown`. What was sent before the yes is not done,
  and one that waits its turn is looked at again when it comes: taking the yes back, or the computer out, stops it too.
  A computer that says nothing of itself has a Specrails from before orders and would never answer: it is asked for nothing (`earlier_version`).
- **An order never says how**: a word of a closed list, what it is about, and a hash of what the person had in front (`seen…`).
  The computer that gets it knows which of its own routes that is, and goes through it as if it were the window, with one difference: the
  caller is an order (`callerOf`), so whatever is only for the person in front of the screen is refused.
  Each side writes that hash by itself, so what a Spec says of itself (`definitionOf`) is part of what they agree on: a page of the phone stays open
  for days, and one from before a field was added launches with the text that it knows (`toldBefore`). Whoever adds another field takes care of the pages of then.
- **What a phone does is one order more (`call`)**: it carries the same MCP call that a phone connected directly makes to `POST /v1/mcp/:tool`,
  only those in `CARRIED`, through the same door (its actions, the project of the order and no other, confirmations and tiers), and the reply brings back
  what that call answered, with how the Spec stands after it, compressed (64 KiB; what does not fit goes without its data and says so). The person is waiting on the phone,
  so it lives 75 s and is taken back if nobody took it, it is not told nor listed, it has a count of its own (110 an hour), and it does not wait its turn behind a
  long order. Everything that it changed is in the cloud before the phone hears of it. A computer says that it does them (`calls: true` in its
  document); with none that does, the phone only reads and sends the orders of the list. What a computer has is then told as being there and not as only read,
  and while the person looks at it the page asks that computer how it stands (once every 45 s at most, when the copy moved), which knows what the copy does not carry. Whom it accepts, the letters, the ledger and "once at most" are those of every order.
- **The thirteen steps** are written at the top of [order-runner.ts](runtime/order-runner.ts), and their order matters: nothing is
  looked at before it opened with a compared key, nothing is asked of the server before everything here agrees, and it is written down that it
  begins before anything is done. Specrails closed in the middle never does it twice: what had begun and not finished is `unknown`, unless
  its message is in the mission. One that had not begun is `interrupted`, and nothing was done.
- **The server is not trusted with any of it.** It carries sealed bodies. One that repeats, reorders, keeps for later, changes whom it is from
  or for, or answers for a computer, is told by the seal (account, both computers and the id of the order), the number, the times and the
  ledger. The one thing it decides is who was first between taking an order and taking it back, and when it says that it was taken back nothing is done.
  Once the other computer has said that it began, only that computer says how it ended: without its word it is `unknown`, never cancelled or refused.
- **Times.** One lives an hour, and ten minutes when it stops something. What stops waits behind nothing. From one sender,
  60 an hour and 10 launches. What stops something counts for neither and is refused by neither: it has 20 a minute of its own.
- **What begins** is a Spec that is saved or stopped, or a chain that waits. What is under way begins only when it is taken from the computer that asks for it: one
  that somebody is at here is not begun again (`not_to_start`). A Spec that would bring its
  chain is not taken: `more_comes`, with each Spec that would come.
- **Interrupting an agent** is `done` when its turn is over. One that does not answer in 25 seconds is `unknown`: it may have gone on.
- **What it would run.** A launch brings the hashes of the commands that were accepted where it was sent, and those are accepted here with it. Anything
  else that is not accepted here refuses it (`commands`) and names it. The hashes that a phone sends are not looked at.
- **It is the person, as if they were here.** A message that came by order is marked with where it was written (`by_order`) and counts as one written
  here: it can be the yes that a held-back action asks for, and it makes a build alone a live one. It says what they had in front of them (`seen`):
  one written before the last thing the agent said had reached them goes to the agent too, and is no yes to that.
- **`asks`**, beside the progress of a Spec and in the document of a mission, is what can be answered from elsewhere, each with its `seen`. Earlier versions ignore it.
  An answer to something that is not as it was is refused (`changed`).
- **Told on both sides.** Each order that was carried out is a notice here that names who sent it, and both computers keep for 90 days what was asked
  and how it ended (`GET /orders`), never what a message said. What never left this computer says so (`not_sent`): it is not that the other one was not there.
- **Signing out, or in as somebody else**, ends all of them here: what waited is `interrupted`, and what was sent and not answered is `unknown`. None goes on in another account.
- **Rhythm.** A computer that accepts somebody looks every 15 s, and asks for the mailbox only when its mark (`mail`) moved; for two minutes after an order
  about a mission comes in, and for ten after a direct line of a phone ended, every 3 s: whoever it was is probably still there, or about to look again. One that waits for an answer looks every 3 s for two minutes, and then
  every 10 s; once it is done, a few seconds more, until what was done has come.
- **A cloud that does not carry orders** (`offers('orders')`) leaves everything as it was: `orders.ready` is false, sending says `not_yet`, and nothing is asked of it.

## The direct line of a phone

An order waits for the computer to look at the mailbox. A phone that is being looked at does better: it asks for a line (`connect`), and the two
talk over WebRTC without the cloud. **The line is another way for the same orders, and not another door.**

- **How it is made.** The phone sends its offer inside an order, sealed and signed as any other, and the computer answers inside the sealed reply, with a word
  that is good once. Nothing is heard on the line until the phone says it. So whoever reads or changes what the cloud carries can neither
  connect nor put themselves in the middle: the fingerprints of both ends travel sealed.
- **Who gets one.** A phone whose letters were compared and that this computer accepts orders from, for the projects that are in the cloud. It is looked at again with everything that
  is said on either side: when the person stops accepting it, removes it or signs out, the line is closed at once.
- **An order is done once.** What goes over the line is the very order that would be left in the mailbox, with its id and its bytes, and it goes through the same thirteen steps and the same
  ledger. Cut in the middle, the phone leaves that one in the mailbox: if it was done, it is answered with how it ended.
- **What is read over it** is only a mission as it is now (`isLiveRead`), and what its agent writes while the phone has it on the screen. The rest is read in the copy, and
  `news` says that there is something new in it.
- **Where each one is.** Both ask `stun.cloudflare.com` for their public address. Only when it is the same one, so they are behind the same router, does this computer also say its
  local one. Addresses of a private network over the internet, `.local` names and IPv6 are never said. There is no relay: two networks that do not let them through go on by the mailbox.
- **The ports are open only meanwhile.** They close if nobody connects in 25 s, after 45 s of silence, when the phone leaves, and with too much or anything that no phone says (`LIVE_LIMITS`).
- **What stays** of one that is over is whether it was opened and after how long (`connected`, `not_connected` in `cloud_orders`), and never an address: that is what would say whether a relay is missed.
- A Specrails that can have one says so in its own document (`live`). To an earlier one, and from an earlier phone, everything goes by the mailbox.

## Telling a phone while its app is closed

A computer tells the phones of the person that something waits for them, that a build failed or is ready, and that the agent they wrote to has
answered. It goes from this computer to the company that delivers the notices of that browser (Web Push), sealed for the phone. The server of
the cloud never sees it: it only carries what each phone leaves.

- **Who.** A phone leaves a box for each computer (`openNotices`): where to send, with which keys, in which language and with names or without. It is opened, and used,
  only while this computer is in the account and the letters of that phone were compared here, with that key and never with the one that the server lists. Both are asked right
  before each one leaves. After sleeping, or with nobody answering, the list of who is in is old and nothing leaves: the next round asks for it again. The number of the box never goes
  back, so an old one that the server returns is not used. What it says is only in memory.
- **For how long.** Each one goes with a pass that the phone signed, good for a day, that the server hands over one at a time. Whoever is removed gets no more. Until Companion is
  opened on the phone it could go on with the one it has, for up to a day; with the help of whoever runs the server, which has them all, for up to about six weeks or longer
  ([what is not defended against](../../../docs/internals/cloud-profiles-security.md#what-it-does-not-defend-against)). So the phones are told when one is removed here, in a notice with a
  `tag` at random: every computer has the key that makes the others (`topicKey`), and could put one of its own in their place.
- **What.** After each round, in every profile, what this computer wrote is compared with the last time that it was looked at. Of what is new only what is in the list of
  `notice-rule.ts` is told, once, by the computer that has it. What there was already is only noted: looked at for the first time, a document tells something to the phones
  that were on when it began (`is_on` keeps since when), if its project was open here by then. One that is deleted and comes back tells only what is new. It is all noted before anything
  leaves: closed in the middle, one may be repeated, with the same `tag`, and none is lost. An agent has answered when its turn gets to its end: what it had said when it was stopped,
  or when it failed, is not its answer, and what Specrails writes in the place of the person (`isAppAuthored`) is not a message of theirs. A chain is told when some Spec of it was
  built alone, and while it waits for the person: its turn came to an Intent that asks them something (`asking`, that whoever moves the chain writes in it once). What is in the trash tells nothing.
- **How a delivered Spec ended** is in the last line of the log of its rail. With its checks passing, or none, it is ready, also when its limit ran out. That it ended without passing them is
  only said when they were failing (`checks`). With anything else, or with nothing written, which is what an earlier Specrails leaves, it only reached its limit after delivering (`ended_limit`).
  How they ended, if they were still running then, is told when it is known, also of a Spec of a chain, unless somebody has gone on with it meanwhile.
- **What a round costs.** Which documents changed is known by their revision and by when they last changed: only the content of those is read. With nothing new, none is.
- **When.** What can be answered at the computer waits a minute. Everything is looked at again right before it leaves, as the last round left it and as this computer would write it at that
  moment (`asItIs`): the round may be a minute old, or older while the cloud does not answer. What was answered, here or elsewhere, is not told, and while its agent works it waits. A choice
  is answered by whatever the person writes after it, and a delivery that is going out asks for nothing. What happened is looked at again too: a stop that somebody resumed, a Spec that was
  closed or an answer that the person has already written after is not told late. What happened is of no use after six hours, and what waits after a day.
- **Not over the app itself** (`in-front.ts`). What is new is said there by the app, so what has been in front of the person is not told: a mission that was on the screen when
  its agent ended, and anything once the app has been in front for a while after it happened. Over its direct line a phone says something every few seconds while somebody sees the
  page, and which missions are on it, and it asks for that line as soon as it is opened. Without one, the server marks once a minute when it saw the phone, and the page never looks while it is hidden. Until one of them is sure it
  waits: some seconds with a line, a little over a minute without. In doubt it is told. A test, and that a computer was removed, always leave. A phone that shows a computer it is
  paired with looks at the cloud all the same, and only says what comes from another one when it reads from the cloud.
- **More than three at once are one**, which opens Needs you. There the phone has all of it, what waits and what happened in the last day, whether it was told of it or not.
- **A project that the person wants to hear nothing of** on this computer tells no phone either.
- **Each phone has a switch here** (`notices.send`), on until the person turns it off. How the last one went is shown here (`ComputerView.notices`), and written in the document
  that this computer keeps of itself, for the phone, with the moment of the first of that day that went so (`at`) besides the day, which is of UTC. The switch and a test
  (`PUT /computers/:id/notices`, `POST /computers/:id/notices/test`) are of the person at this computer: its window or their MCP client, never an agent, an order or a phone, which has its
  own switch in Companion. A phone rings with every test, so there is one every ten seconds at most (`slow_down`).
- **What the server can tell** without being told: that document changes with the first one of a day, and when one goes another way than the last, so it can guess when that was. It
  does not change with each one. And who is in the account may be asked once more right before one leaves, just after what it is about was written.
- **It is only a notice.** It orders nothing and marks nothing as seen, nothing waits for it, and whatever goes wrong is logged and stays there.

## The pictures of a mission, for the other devices

They are not in the profile: each stays on the computer where it was made. A phone or another computer asks for them
(`domain/pictures.ts` says what an ask and an answer are), and the cloud keeps each ask, answer and sent picture sealed
for one of the two, for minutes, never in its daily copy.

- `runtime/pictures.ts` looks every 15 seconds, or every 3 while somebody is asking, and answers with each picture or why
  it is not there. It asks for no permission of its own: whoever reads the profile reads the mission already, and only a
  device that was compared with this computer is answered, and each has a limit of pictures an hour.
- `runtime/picture-asker.ts` asks, on a computer and on the phone: first the computer that has the mission, then the
  others for what is missing, since a mission may have gone from one to another. Between computers it needs a cloud with
  `shared_pictures`. What came is kept (`adapters/picture-cache.ts`, up to 200 MB) until the mission is deleted or the
  person leaves the account. The window asks at `GET /api/agent/conversations/:id/pictures-elsewhere`.
- `server/cloud-profiles-pictures.ts` finds each one by its message, its name and its place, never by a path that the
  other says: only files that are attached to that mission are read.
- `adapters/picture-reducer.ts` makes them smaller in a thread of its own, and leaves out what a photo says of itself
  (its place, its camera). It has a limit of size before it opens one.
- Pictures that go with a message of a phone are named in its order (`mission.send`), which is what gives permission to
  take them. They are attached to the mission as if the person had attached them here.

## What never travels

Each run and what it cost (only the sums of a day travel, never a run, a prompt or an invocation), where the project
and the person's home are, checkouts, proofs' output, environment **values**, tokens, plugin and webhook settings, the
port, execution slots, the companion's pairing, which commands were accepted here (a launch of the person on another computer takes with it the hashes, never the text). Names of environment variables do travel, so the other computer can say
which one is missing: only their names are ever in `MissingView`.

Of an Intent: the pictures it was defined with (only what they are called), and when it arrived here.

Of a mission: the files attached to it (only what they are called; the pictures are asked for, above), the session of its agent and what that
remembers, its turns, the detail of what each one cost, its sub-agents, and what is waiting to be sent. What a
message names of the project is told by the shared names; what it names of another project is only its label.

What was said in a mission travels exactly as it was said, also a path: a text cannot be told from the code it
quotes, and changing it could not be undone on the other side. What a person wrote in a Spec or a setting travels as it is too, also a path to anywhere else (one inside the project is told from its
root, one of the home as `~`, both with `/` also when they come from Windows) and the arguments of a check: a secret belongs in a variable.

## Invariants

- What a person wrote is in force everywhere, or is in a conflict they can see. Never neither.
- A key is used only if the person compared its letters on this computer. Being on the server's list is worth nothing.
- Nothing is written with keys that somebody who was removed may have, and nothing that they may have written is believed.
- Only the person in front of this computer says whom it accepts orders from. What comes by order is carried out at most once.
- `apply` is synchronous and one record is finished before the next: stopping half-way repeats at
  most one. What is about to be sent is written in `cloud_outbox` first and sent again as it was.
- `publish` adds a mark to what the files have different from `cloud_documents`, and to nothing else. What the person decides and is
  written there directly (a project taken out, what is put over something that does not open) gets its mark when it is written.
- When a project is taken out of the cloud nothing is deleted in any computer. On its own, the deletion of a Spec, or of the settings,
  is one that somebody made in the project, and the others do the same. So each one that is only because of that says so, sealed with it
  (`out`): one is enough for whoever gets it to let go of the project, even if the server keeps the one of its `meta` to itself. Computers
  with an earlier version do not know `out`, and for them the one of the `meta` goes up before any other.
- A board that disappears or goes back to an older copy is not a deletion: its project stops and says so.
- Nothing disappears without a word: what is taken, renumbered, replaced or removed by itself is a notice
  (`recent`), also for a project that is no longer in the cloud. So is a project that could not be opened
  when whoever asked is no longer there for the answer, or closed the list it was in (`not_opened`).
- Where a phone is told, and with which keys, is never logged, shown, written in a document or kept on the disk of a computer.
- What nobody foresaw is answered `server`, with its message only in the log.
- Identities are never written in a log. There is a recovery code only when whoever asked for it says it is
  kept (`POST /recovery/kept`): until then the same one is given again, also after a restart, and leaving the
  only computer is refused. Then it is forgotten here. Through MCP it goes to a file the person names, never
  into the conversation.

## Tests

`npx vitest run server/modules/cloud-profiles`. The fuzz ([sync.fuzz.test.ts](runtime/sync.fuzz.test.ts))
drives several computers at random, also removing each other, changing the keys, asking each other for things and with a server that goes back or keeps what does not open, and says how to repeat a seed.
[keys.test.ts](runtime/keys.test.ts) has the profiles whose keys change and [session-keys.test.ts](runtime/session-keys.test.ts) who gets them, cut at every step. [__fixtures__/fake-cloud.ts](__fixtures__/fake-cloud.ts) is the
server in memory, with its rules, lost answers and lies: whoever changes the real one changes it too, and nothing
else checks that they agree. [__fixtures__/computers.ts](__fixtures__/computers.ts)
gives whole computers that share it, each closed when its test ends: restart them, close them in the middle
of a write, take them offline. [unusable.test.ts](runtime/unusable.test.ts) has a computer that writes anything. [deleted.test.ts](runtime/deleted.test.ts) has what was taken away, and a server that goes back. [live-links.test.ts](runtime/live-links.test.ts) has the direct lines, with whoever should not be there, and [cloud-live-peer.test.ts](../../cloud-live-peer.test.ts) two real ends. [order-runner.test.ts](runtime/order-runner.test.ts) closes Specrails after each step, and has a server that lies in every way it can. [notices.test.ts](runtime/notices.test.ts) has two computers that tell a phone, a company that delivers and answers anything, and a server that gives back what is old. [orders-and-keys.test.ts](runtime/orders-and-keys.test.ts) crosses orders with keys that change, computers and phones that come and go, and a server that goes back. [building.test.ts](runtime/building.test.ts) builds and takes over with the harness itself, on the real
files that [__fixtures__/disk.ts](__fixtures__/disk.ts) makes. [cloud-profiles-setup.test.ts](../../cloud-profiles-setup.test.ts) puts the module in the app, with real
projects on the disk: switched off, at start, with a project that cannot be loaded or is removed, and at stop.
To try the real one, run `npm run dev` in `specrails-cloud` and start Desktop with
`SPECRAILS_CLOUD_URL=http://127.0.0.1:4400` and a home of its own.
