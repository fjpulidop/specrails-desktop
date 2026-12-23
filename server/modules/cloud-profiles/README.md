# cloud-profiles

Keeps the Specs, chains, cards and settings of a person's projects **in step between their
computers**. The default does not change: without signing in, every project is only on this
computer. A person who signs in (GitHub, only to know who they are) has one or more named
**profiles**, puts projects in them, and opens those projects on their other computers.

The server ([specrails-cloud](https://github.com/fjpulidop/specrails-cloud), rules for clients in
its `docs/clients.md`) keeps opaque encrypted records and says who builds what. It cannot read a
Spec, a name or a setting. Code never goes there: it travels with Git, as always.

Off by default: see `isCloudProfilesEnabled` in [feature-flags.ts](../../feature-flags.ts) and
[configuration](../../../docs/internals/configuration.md).

## Where to change behavior

| Change | Owner |
| --- | --- |
| Documents, views, routes and error words | [domain/contract.ts](domain/contract.ts) (also read by the client) |
| How two versions of a document become one, and what is told as a conflict | [domain/merge.ts](domain/merge.ts) (pure) |
| Keys, letters, recovery code, sealed records | [domain/encryption.ts](domain/encryption.ts): a verbatim copy of the server repository's `client/crypto.ts`; change it there first |
| Who this computer is, whom it trusts, signing in and out | [runtime/session.ts](runtime/session.ts), kept on disk by [runtime/identity-file.ts](runtime/identity-file.ts); which machine it is, by [runtime/machine-id.ts](runtime/machine-id.ts) |
| Bringing, publishing, opening and leaving a project | [runtime/sync.ts](runtime/sync.ts), remembered in [runtime/store.ts](runtime/store.ts) |
| What the files say, and making them have what the cloud has | [runtime/documents.ts](runtime/documents.ts) |
| Whose turn it is, taking over, losing a turn | [runtime/turns.ts](runtime/turns.ts) |
| Which computer has a mission: continuing it here, with its Spec, and what leaving the cloud does to it | `continueMission`, `withItsMissions` and `settleMissions` in [runtime/service.ts](runtime/service.ts), over the port `SharedMissions` in [ports.ts](ports.ts); whose it is, [mission-home.ts](../agents/runtime/mission-home.ts) |
| Rounds, what is shown, what a person can do | [runtime/service.ts](runtime/service.ts) |
| What two computers changed at once: shown, and decided | [runtime/conflicts.ts](runtime/conflicts.ts) |
| A project's files as documents, and back | [runtime/project-files.ts](runtime/project-files.ts), [runtime/project-configuration.ts](runtime/project-configuration.ts) (settings, rules, instructions), [runtime/project-rename.ts](runtime/project-rename.ts) (another number), [runtime/portable.ts](runtime/portable.ts) (paths) |
| The app's own preferences as a document | [runtime/app-preferences.ts](runtime/app-preferences.ts) |
| Which repository of this computer is which of the cloud | [runtime/repository-match.ts](runtime/repository-match.ts) |
| HTTP to the server | [runtime/cloud-api.ts](runtime/cloud-api.ts) |
| `/api/cloud` and the page after signing in | [adapters/http.ts](adapters/http.ts) |
| Who may work on a Spec, as the rest of the app asks it | [spec-ownership.ts](../specs/domain/spec-ownership.ts) (port, in `specs`), given by [runtime/binding.ts](runtime/binding.ts) |
| Composition | [cloud-profiles-setup.ts](../../cloud-profiles-setup.ts), started in [index.ts](../../index.ts) |
| Jira, which neither changes nor is told about what another computer builds | [jira-sync-manager.ts](../../jira/jira-sync-manager.ts) |
| Window | [client feature](../../../client/src/features/cloud-profiles/) |
| MCP v2 parity | `specrails_projects`, action `profiles` ([cloud.ts](../../mcp/v2/core/cloud.ts)) |

## How it works

- **The files are the truth.** Every part of Specrails goes on reading and writing the same local
  files. A round reads them as documents (one for each Spec, chain, project settings...), compares
  each with the last content both sides had (`cloud_documents`) and sends what is different.
- **A round**: finish what was being sent, bring what is new, merge it into the files, take or give
  back turns, publish. One at a time for each profile. Every 10 s while a window is open or
  something is being built, every 60 s otherwise, and at once after a change made here. One light
  request is enough to know that nothing has changed.
- **Merging** is by field, by criterion and by element. What only one computer changed is taken.
  What both changed keeps what was already published and becomes a conflict with the other value in
  it, for the person to choose. A criterion of a saved Spec still changes only by amendment. The app's
  own preferences are never asked about. A Spec that ends up in two chains stays in the one that is
  running, else in the first; who had put it in the other is told.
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
- **Turns.** Each Spec and each chain has its own, and nothing else covers it. Building takes it before
  anything starts, and needs a connection for it; launching a chain takes the chain's and that of each
  Spec it still has to build, all or none, so it goes on by itself without a connection. Nobody else can
  change, build or deliver it until it is closed. Before something leaves the computer (push, pull
  request, merge) the turn is confirmed. A person may take over from another computer: that one stops
  and keeps its branch, and what it had not published becomes conflicts there. A turn is lost by looking
  at who has it, not by being told, and a take-over is written down before it is asked for: a lost
  answer or a restart leaves nothing half done.
- **A mission is on one computer at a time**: the one where it began, or the last one where the person continued it
  (`home` in its document, `home_computer` in its row, empty for this one). On the others it is read, renamed, made a
  favourite, archived, deleted and forked; nothing is said in it and nothing starts in it (what
  [missions](../missions/README.md#missions-on-the-persons-other-computers) refuses). Continuing it here needs a connection:
  the profile is brought up to date, the Specs that the other computer builds in it are taken over first, and this one
  publishes itself as its home on top of the last version there is. The cloud refuses that when another computer got there
  first, and then that one has it (`mission-elsewhere`, with its name). Until the cloud has taken note the row holds
  this computer's own id, `coming`: what is published already says so, and nothing can be said in it yet. So whatever is
  cut in between leaves it on one computer, and the rounds finish what was sent (`settleMissions`); what was never sent
  is put back. The computer that loses it finds out in its next round. What it said until then is not lost: the
  messages of both are kept.
- **A Spec and its mission** go together as far as they can. `SpecDocument.mission` is the conversation of the Spec, linked
  on each computer once both are there. Whoever takes a Spec or a chain over, or starts building it, continues its
  missions too, unless the other computer builds something else in them or the cloud does not let it: then the Spec is
  built in a new conversation.
- **In a project that is only on this computer every mission is of this one**: after leaving the profile, being taken out
  of it or deleting the project. Signing out frees none. A mission whose computer is not in the account any more is
  continued like any other: it is not waited for.
- **A failure is of one thing.** A project whose files cannot be used, or a document that cannot be put
  in them, waits by itself and says so (`SyncProblem.detail` begins with the name of the project). The
  rest of its profile, and the other profiles, go on.
- **What the person asks** is done when it is written down here: sharing answers done and the rounds
  take the rest, which the view says is pending. The same action asked twice at once is one; one that says
  something else (another profile, another folder) waits for it. Something that was already done, here or on
  another computer (removed, left, decided, taken), is done.
- **Cloning** is only from GitHub, as in the rest of the app: over https, and once over SSH when that cannot read
  the repository. Of another server the person clones it and opens its folder. A secondary repository that cannot
  be cloned does not stop the project from opening: a notice says which (`not_cloned`).
- **Signed out**, or waiting to be let in, every project behaves as a local one for what the person does.
  By itself this computer goes on with nothing that another one had when it was last seen, or that the person
  was only taking from it (`builds`); starting it here makes it of this one. What was known is kept, so signing in again merges instead of
  starting over. Another account starts empty.
- **A computer is a machine.** The identity remembers which one it was made on: in a copied home folder
  it is not used, and the person signs in again there. Computers with another key than the one that was
  compared, removed ones that come back, and ones nobody has vouched for get nothing, and are shown
  (`CloudView.untrusted`).
- **The server went back** to an older copy: nothing here is lost. It is read again from the start
  and what it no longer has is published again. Each sealed content says which writes of which computers it
  comes from (`writes`), and that is what tells a version somebody wrote over from one that went its own way
  after the copy. Each write, take-over and release says which past it was decided on, so one decided before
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

## What never travels

Where the project and the person's home are, conversations, checkouts, attachments, proofs' output,
environment **values**, tokens, plugin and webhook settings, the port, execution slots, the companion's
pairing. Names of environment variables do travel, so the other computer can say which one is missing.

What a person wrote travels as it is, also a path to anywhere else (one inside the project is told from its
root, one of the home as `~`, both with `/` also when they come from Windows) and the arguments of a check: a secret belongs in a variable.

## Invariants

- What a person wrote is in force everywhere, or is in a conflict they can see. Never neither.
- A key is used only if the person compared its letters, or a trusted computer vouched for it. Being
  on the server's list is worth nothing.
- `apply` is synchronous and one record is finished before the next: stopping half-way repeats at
  most one. What is about to be sent is written in `cloud_outbox` first and sent again as it was.
- A board that disappears or goes back to an older copy is not a deletion: its project stops and says so.
- Nothing disappears without a word: what is taken, renumbered, replaced or removed by itself is a notice
  (`recent`), also for a project that is no longer in the cloud. So is a project that could not be opened
  when whoever asked is no longer there for the answer (`not_opened`).
- What nobody foresaw is answered `server`, with its message only in the log.
- Identities are never written in a log. There is a recovery code only when whoever asked for it says it is
  kept (`POST /recovery/kept`): until then the same one is given again, also after a restart, and leaving the
  only computer is refused. Then it is forgotten here. Through MCP it goes to a file the person names, never
  into the conversation.

## Tests

`npx vitest run server/modules/cloud-profiles`. The fuzz ([sync.fuzz.test.ts](runtime/sync.fuzz.test.ts))
drives several computers at random and says how to repeat a seed. [__fixtures__/fake-cloud.ts](__fixtures__/fake-cloud.ts) is the
server in memory, with its rules, lost answers and lies: whoever changes the real one changes it too, and nothing
else checks that they agree. [__fixtures__/computers.ts](__fixtures__/computers.ts)
gives whole computers that share it: restart them, close them in the middle of a write, take them
offline. [building.test.ts](runtime/building.test.ts) builds and takes over with the harness itself, on the real
files that [__fixtures__/disk.ts](__fixtures__/disk.ts) makes. [cloud-profiles-setup.test.ts](../../cloud-profiles-setup.test.ts) puts the module in the app, with real
projects on the disk: switched off, at start, with a project that cannot be loaded or is removed, and at stop.
To try the real one, run `npm run dev` in `specrails-cloud` and start Desktop with
`SPECRAILS_CLOUD_URL=http://127.0.0.1:4400` and a home of its own.
