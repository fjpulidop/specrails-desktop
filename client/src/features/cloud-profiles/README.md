# Cloud profiles

<!-- audit-client-features:begin (generated: public subpaths and feature dependencies; edit outside this block) -->
## Public subpaths

These are the explicit entry points consumed by application composition or other
features. Keep imports focused on a subpath so importing a model does not eagerly
load every UI component. Changes to this surface require updating the boundary manifest.

- [components/BuiltElsewhere.tsx](components/BuiltElsewhere.tsx)
- [components/MissionComputer.tsx](components/MissionComputer.tsx)
- [components/MissionElsewhere.tsx](components/MissionElsewhere.tsx)
- [components/MissionOrders.tsx](components/MissionOrders.tsx)
- [components/OrderStatus.tsx](components/OrderStatus.tsx)
- [components/ProfileEmptyScreen.tsx](components/ProfileEmptyScreen.tsx)
- [components/ProfileMenu.tsx](components/ProfileMenu.tsx)
- [components/ProfileProjectRows.tsx](components/ProfileProjectRows.tsx)
- [components/ProfilesSection.tsx](components/ProfilesSection.tsx)
- [hooks/useCloud.ts](hooks/useCloud.ts)
- [hooks/useLastSeen.ts](hooks/useLastSeen.ts)
- [hooks/useOrders.ts](hooks/useOrders.ts)
- [hooks/useShownProjects.ts](hooks/useShownProjects.ts)
- [hooks/useSignIn.ts](hooks/useSignIn.ts)
- [hooks/useWrittenThere.ts](hooks/useWrittenThere.ts)
- [lib/cloud-api.ts](lib/cloud-api.ts)
- [lib/cloud-words.ts](lib/cloud-words.ts)
- [lib/order-words.ts](lib/order-words.ts)
- [lib/profile-projects.ts](lib/profile-projects.ts)
- [lib/types.ts](lib/types.ts)

## Feature dependencies

- [settings](../settings/README.md)

Dependencies record existing collaboration; they do not claim every feature is
independent or that this is a hexagonal frontend. Pure models should not gain
React, network or native-shell dependencies. Bind effects in hooks and adapters.
<!-- audit-client-features:end -->

A person signs in, puts projects in a named profile and works on them from several
computers: their Specs, chains, missions and settings are kept in step, of each Spec or chain
one computer at a time builds it, and in each mission one at a time writes. This feature is what
they see of it: the profile menu of the title bar, the projects each profile shows, Settings ▸
Profiles, what another computer builds and the missions it has. The work is done by the server (`server/modules/cloud-profiles`), whose
`domain/contract.ts` is the source of the shapes in `lib/types.ts`.

While the feature is switched off (`GET /api/cloud` says `enabled: false`, or there is no
such route) nothing of it exists here: no menu, no section, and no request after that one.

## Files

| File | What it is |
| --- | --- |
| `lib/cloud-store.ts` | The view of the cloud of this window: one first read, then every answer and the `desktop.cloud` message. |
| `lib/cloud-api.ts` | What can be asked. A refusal is a `CloudError`; its words are `errors.<code>` in `cloudProfiles.json`. |
| `lib/account.ts` | The privacy notice, and whether the typed name is the one of the account (the server says so too). |
| `lib/profile-projects.ts` | Pure rules: which projects a profile shows, what can be cloned here, the order after a move, who builds what. |
| `lib/cloud-words.ts` | Facts in the person's words. |
| `lib/order-words.ts` | What is asked of another computer, how it goes and why it was not done, in words; whether a computer can be asked, and what is missing for it (`askable`). |
| `lib/opening-dialog.ts` | Which profile the dialog that opens it whole is about, in this window. |
| `hooks/useCloud.ts` | `useCloud()` reads the view, `useCloud((cloud) => part)` one part of it, `cloudNow()` reads it once without following it; `useCloudConnection` asks and listens, once per window. |
| `hooks/useLastSeen.ts` | Since when the computer that builds something has not been seen, once that is worth telling (`''`: it is not there, and nobody knows since when); where a mission is, without what cannot be known (`useSeenPlace`). |
| `hooks/useOrders.ts` | `useAskable`: the other computer, if something can be asked of it about a project. `useOrders`: ask it about one thing, and what was asked of it. |
| `hooks/useShownProjects.ts` | The projects of the chosen profile, and how the open project and the profile stay together. |
| `hooks/useWrittenThere.ts` | What is being written for the agent of a mission that another computer has, and what was sent and not done: it goes on in the composer once the mission is here (`useWrittenHere`). While it is being sent nobody adds to it nor takes it, so that it is in one place only. |
| `components/ProfileEmptyScreen.tsx` | The middle of the window when the chosen profile has no project open here. |
| `components/ProfileMenu.tsx` | The title bar's menu. |
| `components/ProfilesSection.tsx` | Settings ▸ Profiles, one card per concern, and the questions that outlive the card that asked them. |
| `components/AccountCard.tsx` | Who is in, signing in and out, updating now, deleting the account. |
| `components/DeleteAccountDialog.tsx` | What goes with the account, what stays, and the name that the person types. |
| `components/ComputersCard.tsx`, `components/Phones.tsx` | Who waits, who is in and who gets nothing; letting a phone in. The list of who is in is `components/InsideList.tsx`. |
| `components/PhoneNotices.tsx` | In the row of a phone that is in: whether this computer tells it things while Companion is closed, how the last one went, and a test. |
| `components/RemoveComputerDialog.tsx` | What goes with a computer or a phone, that the phones end it by opening Companion, and the new recovery code right after (`useRemoval`). |
| `components/PairedHere.tsx` | When a phone is removed, the ones paired directly with this computer (Settings ▸ Mobile), which its removal does not cut: the person marks which is the same one, and it is cut first. Nothing is confirmed before that list, or that it did not open, is on screen. |
| `components/ChangeKeys.tsx` | The keys of the profiles: changing them, and whom that leaves out. |
| `components/CompareLettersDialog.tsx` | The letters of this computer and another one, or a phone, that are both in: it says where the other one shows them. |
| `components/ProfileWays.tsx` | What can be done about a profile that waits for keys, and about what does not open in it. |
| `components/OrdersCard.tsx` | In Settings ▸ Profiles: which computers and phones this one accepts orders from, and what was asked in both directions. |
| `components/OrderStatus.tsx` | How what was asked of another computer goes, where it was asked, with its Cancel. |
| `components/ProfileProjectRows.tsx` | In the sidebar: projects of the profile that are not here yet, and why a list is empty. |
| `components/ProfileOpening.tsx` | "Open all here…" and the way back to it, the one host of its dialog, and where the person goes with the first project. |
| `components/OpenProfileDialog.tsx` | Where the copies go and what will be done; then how each project goes. |
| `components/MissingHere.tsx` | What this computer lacks for the projects of a profile, with the way to solve each thing. |
| `components/BuiltElsewhere.tsx` | The mark and the one line of what another computer builds, with "Continue here…". |
| `components/MissionComputer.tsx` | On which computer a mission begins, and the way to send one that is here to another. It is in the composer of a mission. |
| `components/MissionElsewhere.tsx` | The mark of a mission that another computer has, and the line at the foot of its box, with "Continue here". Everything else of those missions is of [missions](../missions/README.md). |
| `components/MissionOrders.tsx` | The box that takes the place of the composer of that mission: a message for its agent there, its questions, to interrupt it, and that line. A message that was not done there goes back to the field, or to the composer when the mission is here by then, while the window is open. |

## Rules

- `useDesktop` keeps knowing every project. Only lists filter, with `useShownProjects`; a
  move sends the order of all of them, and the hidden ones keep their place.
- Missions of a hidden project are hidden with it. They never fold into Home.
- Choosing a profile opens its first project when the open one is not in it. When the open
  project changes any other way (a notification, the inbox), the profile follows it. Signing in
  again brings the profile of before back, which is not choosing it: the open project stays.
- `useCloud` asks for nothing, so a component that reads it costs no request. Only the
  title bar and the settings page call `useCloudConnection`.
- The view arrives every few seconds while something is uploaded. The store keeps each part
  that says the same, so what is on screen all the time (the sidebar, a card) reads only its
  part and is not drawn again. What the selector answers has to be a primitive or an object
  of the view itself, never a new one.
- A project opened or shared from the sidebar opens at once. It is in its profile a moment
  after it is on this computer: `useProjectFollowsProfile` waits for it before going to Local.
- Cloning is offered only for what the app can clone (`remoteToClone`): of another server, the person
  opens the folder. It can be left to finish by itself, and its failure is told all the same:
  by the page that asked, or as a notice (`not_opened`) when its window was closed meanwhile.
- Opening a whole profile goes on in the server without its dialog, which is only shown again. The sidebar and the
  empty screen change under it as projects arrive, so the title bar has it (`ProfileOpeningHost`); Settings has its own.
  The rows that open it, and the menu, are the way back while `cloud.opening` is there, and it is there until everything was opened
  and seen, the person says they are done, or the profile has another project after everything was opened.
- One that may be a project of this computer (`candidates`) is for the person, who is told which ones and opens it with that one or apart.
- The projects it opens arrive `quiet`. The person goes to the first one only if what is shown had none here.
- Nothing open is a place of the person too. A start with none saved opens the first project (`useDesktop`), unless a profile is
  chosen: then the profile stays, with the first of its own open, or none when it has none here. After the start no list of projects opens any, and each
  connection sends one.
- What is missing is asked for when it is shown and when one more project of the profile is open here, never kept: "Check again"
  asks without what the app remembers.
- The profiles in the menu are menu items with `aria-current`: the menu of the app walks only
  menu items with the arrows.
- What another computer builds is read here, not changed: the actions give way to one line
  that says so and to what can be asked of that one (next section), and its card is neither dragged nor deleted. The server refuses it anyway, and
  then `useTickets` says who builds it. Only the Spec's own turn counts (`specBuiltElsewhere`):
  one of a chain that another computer moves may be finished, or built here.
- "Continue here…" asks for what its question says, also when the build changes under it. When a Spec turns out to come
  with its whole chain (`more_comes`), nothing has been taken and the same question is there again, about the chain.
- "Continue here" in a mission asks first when it takes it from somebody's hands: its agent is
  working there, that computer was seen in the last minutes (`goneSince`, the same measure as for
  a Spec), or it is building a Spec in it. What comes along is asked for when it is pressed and named in the
  question: the Spec, and its whole chain when that comes too. The yes says what was named (`told`); when there turns out
  to be more (`more_comes`), nothing of it has been taken and the question is there again with all of it, also for a mission
  that was on its way here. It says that its agent is interrupted only
  while that computer is seen; otherwise, when it was last seen. A computer that is not in the account any more is
  not asked about, unless its agent was working or something comes along; its line says that it is not there any more
  and that what it had not uploaded will not be here, in place of what it stops doing. It ends with the
  mission here and the composer focused, or with a refusal in words and nothing changed; after a no or a refusal the
  focus is on the button again.
- For how long another computer has been working is said only in the mission. In a list it would
  draw every row again each minute.
- **A mission that another computer has looks like any other**: one box in the place of the composer, as tall as it (taller only
  where its line does not fit beside the buttons: the name of the computer is not cut for them). What takes
  room is there only when there is something to say: the questions of its agent and what was sent, over the text, so that
  neither the text nor the button that was just pressed moves. What was done is seen in the mission, and only said to who
  listens (`OrderStatus`, `within`). When nothing can be asked the box is only its line, with the reason if the person can do
  something about it. It is one tree in every case: a question of "Continue here" stays open when that computer stops
  taking orders under it.
- How it goes there is said where it is built here: its standing, its step, its time (which goes on by itself from
  `workingSince`), its spend. Lists and panels read it from the routes of the Spec, which already answer for the
  computer that has it; `BuildView.progress` is for the marks and for knowing that it says something (an older app
  does not). Once that computer has not been seen for ten minutes, when it was last seen takes the place of what it
  was doing (`useLastSeen`, `StandingPill`), and of one that is not in the account any more nothing is said but what it did:
  no step, nothing pulses and no time runs. The same in the lists of missions: the lamp goes out by itself.
- What another computer builds waits for the person there, also when it can be answered from here: here it opens no panel, lights no attention mark and notifies
  no question (`SpecMissionRuns`, `AgentModeSpecsPane`, `useSpecNotifications`). That it was delivered is news everywhere.
- **Of a computer that is not in the account any more** it waits here. One source says so in the window: `CloudView.left`, read
  by `useHasLeft` (`useComputersLeft` for who only wants to know that it changed, as the inbox); one that is asleep, that was
  never seen or that nobody can name has not left. The inbox lists what it had, half built included, the lists mark it, and
  the line of its mission asks for a decision. Its panel shows what was asked (a stop, an amendment) without its buttons,
  and never a delivery, whose work is only there; `BuiltElsewhereNote`, the marks and the questions of "Continue here" have
  words of their own (`…Left`, `mission.left`, `mission.comes…`): there is nowhere to go and nobody who stops.
- What is open follows what arrives from another computer, except what the person has touched,
  and only that is saved: the dialog of a Spec, the panes of Settings (`LiveSettingAnchor`).
- A clash is named as the screen names it (`placeWords`, with the names of Settings), and
  its value is never shown as JSON. One with `canChoose: false` offers no choice: what the
  other computer had is shown whole, with everything that went with it, to copy before
  closing it. The clashes of a project that is only on this computer now are shown the same,
  and mark Local in the menu.
- What changed by itself (`recent`) is told once, in `noticeWords`, with the names of projects
  taken from `useDesktop`: they may no longer be in the cloud.
- A computer that is given nothing (`untrusted`) says why. Only one with another key is a
  warning and marks the menu; the others are told and no more.
- A problem of one project says which (`problemWords`), and the rest of its profile goes on.
- Sharing is done when the server of this computer says so, also with things still to go up:
  then that is what is said.
- A refusal about who builds what is worded once, in `ownershipWords`, for the Spec panel and
  for this feature. One without words here is said as a refusal of the Spec, with what the
  server said (`useCloudAction`).
- Words: profile, cloud, computer, phone. Never "device", "sync engine", "merge" or "claim".
- Phones are listed apart from computers. One comes in from a dialog and not from its row, because there is more to say than its letters: what it
  will read, that the keys change, which computers may stop, and whether it may ask this computer for things: that switch is off at first, and
  is turned on here only once the phone is in. The one it replaces goes once the new one is in, never before.
- `CloudView.keys` missing means a cloud that cannot change them: then removing says that they stay the same, and nothing here offers to change them.
- The recovery code may go with whoever is removed. That is not guessed: when there was one before and there is none after, the new one is made and shown.
- Who comes in with the recovery code is offered the letters of every other computer, one after another, until they say not now. Whoever is let in by letters is not: those were compared.
- "Compare letters…" is offered where it solves something: the one that gets nothing, and the profile that waits for keys. In the menu of a computer it always is, also when they were compared here, because the other one may ask for them once more.
- Deleting the account is offered only with `account.canDelete`, and takes the GitHub name typed. When this computer lacks something that the cloud has
  (`not_all_here`), nothing was deleted: the same dialog names it, and the name has to be typed again to go on without it, so that one more press is never enough.
- `putOut` (out without having asked for it): the card of the account says that everything is still here, going on with a mission of another computer asks first because nobody there will find out,
  and what waits for the person to choose is shown and settled as always. The menu keeps the way to it.
- `slow_down` (of a Spec that is started, delivered or taken over, `cloud-slow-down`) is only the answer to something that the person asked for. Nothing in the window says that the cloud wants to be left alone: it goes on by itself.
  Of a test of the notices it is this computer that says it, to one asked for right after another, and it has other words: nothing was asked of the cloud.
- The privacy notice is next to each place where a person can sign in: the card of the account and the menu.
- The recovery code is never stored here and never reaches a log. It is said to be kept when its
  dialog closes, and only then does it exist: a window closed before that is shown the same one again.

## Asking another computer

What the person asks of another computer is an order: the server says how each one goes (`cloud.orders`), and nothing here pretends that it was done.

- **It is offered only when it can be done** (`useAskable`): the cloud carries orders, the letters of that computer were compared on this one, it accepts
  orders from this one, and it has the project open. Without the first nothing is shown, as before. With another one missing, one line says which and what to do on it.
- **States.** Sending, waiting for that computer until when, running, done, not done and why, not there in time, cancelled, unknown. While it waits, Cancel. An action
  is not offered twice while it is under way.
- **What was in front goes with it.** A question takes its `seen` when it opens, so what changes under it is not said yes to: that computer answers that
  it was no longer as it had been seen. Stopping, discarding and delivering with findings ask first; the rest is one press, as here.
- **Where to build** ([`WhereToBuild`](../specs/components/spec-panel/WhereToBuild.tsx), in both launch dialogs) is this computer unless the person says so. Choosing another one asks it what it has
  (`check`), which changes nothing there, and shows it: its agents and models, never the ones of this computer. One that does not answer can be launched
  there all the same. Rules are saved here and go there before the order.
- **What would come with it** (`more_comes`) is said Spec by Spec (`orderWhyWords`): it is the chain that has to be launched.
- **Accepting orders** is switched only here, in the window of the computer that will do them, one by one, computers and phones, after its letters. The dialog says what it allows and what it never does.

## Telling a phone

A phone takes notices once the person turns them on in Companion, on the phone (its browser asks for a tap there). Here is only the switch of this computer, in the row of the
phone among *Your phones*, which is on until it is turned off. Nothing of it is on screen when the view has no `notices` for that phone: the cloud never carried them, or its letters were not compared here.
"Sent" is that it left this computer; nobody knows whether the phone showed it, and the words never say so.

Test: `npm run test --prefix client -- src/features/cloud-profiles src/features/specs/components/__tests__/spec-orders.test.tsx`.
