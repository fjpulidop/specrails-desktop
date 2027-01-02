# companion-cloud

What Companion runs in its page to read the person's projects **through the cloud**, with no computer at hand, and to ask
their computers for things: one script, built from here and served by Companion. It signs in as a phone, holds the keys, keeps
the sealed copy, opens it, and answers with the server's own MCP v2 tools over what it opened. The app only has the screens: it never
sees a key, a token or a sealed record.

It changes nothing in the projects. What the person decides goes as an **order**, sealed to the one computer that will do it, and that
computer says what became of it. They are the orders of [cloud-profiles](../../../server/modules/cloud-profiles/README.md), with its rules.

And if the person wants, it leaves the computers a way to tell this phone that something waits while Companion is closed: a **notice**, which goes
from the computer to the browser, sealed, and which only informs. That is made here; showing it is of the worker that Companion serves.
With them or without them, the app is told what is new for the person, and it says which of it they have seen.

## How the app talks to it

The script leaves `specrailsCloud = { contract, open(options) }` in the page. `open` gives a `Door`
([door.ts](door.ts) has its types: `Options`, `State`, `Door`). Everything that crosses is text, by direct calls.

- `state()` and `onState`: whether it is in, the computers and their letters, how far the reading is. When it is out, `error` says why in
  one word (`SignInError` in [session.ts](session.ts)): the app has the words, and one that it does not know is that signing in did not work.
- `send(frame)` and `onFrame`: the same frames as with a paired Desktop. `POST /v1/mcp/:tool`, `GET /v1/capabilities`,
  and after each look, what changed (`ticket_updated`, `hub.projects`…), so that the open screens read again.
- The orders have their own calls, answered here and not by a tool: `GET /v1/orders/about?project=&item=` (what can be asked of a Spec,
  a chain or a mission, of whom, and what was asked), `POST /v1/orders`, `GET /v1/orders`, `GET /v1/orders/<id>` and
  `POST /v1/orders/<id>/cancel`. Each time one moves there is a frame `cloud.order`. What can be asked is announced in
  `features.orders`, and a refusal is `{ error }` with one word. A `check` only looks: it has its answer by its id and in its
  frame, and is in no list.
- A call of a tool may name the computer that does it, with `on: <its id>` beside its arguments; without it, it is the one that has the thing.
  `GET /v1/orders/places?project=` gives the ones where a mission can be. A mission goes to one with `specrails_projects` `continue_mission` and `on`.
- The notices only exist if `open` is given `worker`, the path of the script that shows them, next to the page. Then `State.notices` says whether they can be
  had here (`can`), what the person wants, what is wrong (`problem`), how each compared computer stands and the two examples, in the language of the page. It is
  not there until the server has said whether it knows of them. `setNotices(change)` is called **straight from the tap** when it turns them on: a browser only
  asks the person then. `testNotices(computer)` asks one for a test. Both answer one word and never fail, and `not_told` is that here it is done and the server does not know yet.
  How the last one went says that it was that `test` for 20 minutes since it was asked for: that computer goes on naming it after whatever it sends later.
  It has the moment (`at`), for the app to say the day that it was there; one with an earlier Specrails only gives the `day`, of UTC.
- `State.news` is what is new for the person, the newest first and 30 things at most: what waits for them while it does, and what happened in the last 24 hours. It is found
  with the very rule that the computers tell the phones by, in every profile that can be read, and it does not depend on the notices. It is not there until something has been read.
  The same thing always has the same `key`, and another failure of the same Spec has another. What had happened in a profile before this phone read it for the first time comes as
  `seen`; what waits there does not. When there are more, the oldest of what was seen is left out first. `seen(keys)`, with a JSON array of them, says that the person
  has seen those: what counts as seeing is for the app to decide. It never fails, the next state says it, and the other tabs know it with their next look.
- `State.live` has the ids of the computers that there is a direct line with at this moment; without any, it is not there. It is only for the app to say it: what it asks for, and how, is the same.
  With a mission of one of them on the screen (`watch_missions`), the frames of that mission come as with a paired Desktop.
- `speak(language)`: the app is in another language since it opened the door. The computers are told, the examples change, and so does what is answered to a question without its own `lang`.
- `signOut()`: `onState` says that it is out as soon as nothing is left here, and the promise ends later, when the server was told. It is
  `not_told` when it could not be: the phone still takes a place in the account, and the app tells the person to remove it on a computer. A
  script from before that was said answers nothing, and for the app that is that it went well. It fails only if something may be left in the browser.
- What this source does not know is answered 409 `not_available`, never empty, and is not in the capabilities. An
  answer that lacks a part says which one in `warnings` (`partial: …`). The app looks for the ones of `missing` in
  [door.ts](door.ts) by their words.

`CONTRACT` in [door.ts](door.ts) goes up when an app that knows the previous one would no longer work.

## Where to change behavior

| Change | Owner |
| --- | --- |
| What the app is told and when; leaving, removal, more than one profile | [door.ts](door.ts) |
| Signing in, the letters, whom it believes, what opens a profile | [session.ts](session.ts) |
| What may leave this page, what shape an answer must have, and leaving the server alone when it asks | [cloud.ts](cloud.ts) (`LEAVES`) |
| Bringing pages, a key that changes, a server that goes back to a copy | [copy.ts](copy.ts) |
| Opening a record | [unseal.ts](unseal.ts) |
| What stays in the browser (IndexedDB), with several tabs | [keep.ts](keep.ts) |
| When it asks the server for changes, and when a look is left halfway | [looks.ts](looks.ts); what is cut then, [cloud.ts](cloud.ts) (`leaveOff`); which screens read again, [frames.ts](frames.ts) |
| What is new for the person, and what of it they have seen | [news.ts](news.ts), over [notice-rule.ts](../../../server/modules/cloud-profiles/domain/notice-rule.ts), shared with Desktop |
| What can be asked about something, with what the person had in front, and of which computers | [about.ts](about.ts) |
| Asking, following, taking back: what is checked, what leaves again, what is believed of an answer | [orders.ts](orders.ts), over [order-state.ts](../../../server/modules/cloud-profiles/domain/order-state.ts) and [asking.ts](../../../server/modules/cloud-profiles/domain/asking.ts), shared with Desktop |
| The direct lines: with whom, when they are asked for again, whether they are still there | [live.ts](live.ts); the browser's end, [live-peer.ts](live-peer.ts); what goes over them is in [live-link.ts](../../../server/modules/cloud-profiles/domain/live-link.ts), shared with Desktop |
| What is read over a line and not in the copy | [live-reads.ts](live-reads.ts) |
| Notices: what is left for each computer, when it is made again, what the person is told of them, when they leave the screen | [notices.ts](notices.ts) (`step`); what is sealed, [notice-box.ts](../../../server/modules/cloud-profiles/domain/notice-box.ts), shared with Desktop |
| What the browser does for the notices: worker, permission, subscription, what is on the screen, one tab at a time | [push.ts](push.ts) |
| Which actions are answered, what is taken out of an answer | [answers.ts](answers.ts) (`READS`, `APART`, `OFFERS`) |
| What the tools find in the place of Desktop's disk, databases and API | [desk/](desk/), given to them by [stand-ins/](stand-ins/) |
| Which file takes the place of which one of the server | [vite.server-in-page.ts](../../vite.server-in-page.ts), shared with the web demo, as is [server-in-page/](../server-in-page/) |

**To answer one more read**, add its action to `READS` and what it asks for to [desk/routes.ts](desk/routes.ts), with the same
functions as Desktop's route. **To let the person ask for something else**, add its kind to
[orders.ts](../../../server/modules/cloud-profiles/domain/orders.ts) of the server and say in [about.ts](about.ts) when it is offered.
No tool changes anything from here.

## Rules

- The server is only trusted to keep and to hand over. A key is opened only if a computer whose letters were compared **on
  this phone** sealed it. The first key seen of a computer stays. One that left the account, or that the
  profiles say was removed, is not believed again. A profile never goes back to an earlier key.
- A computer that gives this phone what only a computer is given took it for one: an earlier Specrails does, with the letters of a computer. What it gave is not kept. So did whoever let it in
  if, the first time that this phone may read the profiles, all have their first keys and none was given to it: one that knows phones changes them before. The person is asked for the letters
  once more, the ones of two that are in, and then it is the turn of that computer, updated and with them compared there too, to give the keys of a phone.
- The letters of coming in are the ones that the computer shows while it lets this phone in, so only the page that saw it wait shows them. Opened later, it shows the ones of two that are in.
- The agents of a project are the ones of the computers that have it open, which say them, first the ones of its missions. What an earlier Specrails
  has is only guessed from the plans that it has read: it adds agents to a project and is never said of that computer (`Place.engines`).
- What this browser kept opens first, all the profiles together, and only then is the app told anything: `first` is a profile that was never read here,
  and `preparing` one that a computer has to seal. `syncedAt` stays empty until the server has answered.
- What an earlier key sealed is not opened: a removed computer has that key. The profile is `preparing` while the computers seal
  everything again. What none of them seals, with one there, is passed over, counted in `warnings` and asked for again every hour:
  sealing again is no change, so the server does not tell it.
- An order is only sealed to a computer whose letters were compared on this phone, with the key it had then. An answer counts only if
  it opens with that key, is about that very order and comes after what was known. The server alone can say little of an order: that it was not
  taken in time, or that it was taken and nobody says anything. What a computer says in its own words is only in memory: each tab reads it from
  the sealed answer, and `detail` never has a word of the server.
- What is asked is what was offered and is still so, with the `seen` that was offered, and never which commands may run: a phone has not
  read them. One that asks twice for the same thing asks once.
- An order is written down before it leaves, sealed once and with its number, which goes up in every tab. What was leaving when
  the page closed leaves again with the same id and the same bytes, while it is in time; nothing is asked while there is no network.
- The private key cannot be taken out of the browser. The keys of the profiles are only in memory: a page that opens without a
  network knows who it is and shows nothing until it hears the server.
- A server that asks to be left alone (429 `slow_down`) is asked nothing until then, or for an hour at most: `cloud.ts` answers in its place.
  It is no failure: the page is not `offline`, the app is told nothing, and what was leaving goes on leaving later. What the person asks for
  just then is refused with `slow_down` and is not kept: they ask again in a moment.
- What narrows the notices (without names, without a computer, off, out) always undoes the subscription of the browser first. It never trusts that the server deletes
  something or that a computer obeys: what was handed out is good for nothing. If it cannot be undone, nothing new is said and it is tried again.
- The notices have one subscription for all the tabs, so they are looked at one tab at a time (`navigator.locks`), reading again what is kept. Signing out does not wait for that
  turn: a tab that was making one finds that nobody is in and undoes it. One that nobody wrote down is undone at the next look, also with nobody in.
- The number of the boxes only grows and is no clock: a computer takes none with a lower one. The passes do need the hour, so a wrong clock is put right by the server's.
- All the boxes have a new number each time, whoever it is for. A computer with an earlier one that said the same (`since`) is as ready as with the last one, and is not shown as if it lacked something.
- A computer whose letters are compared gets its box at once, not with the next list: the page may be closed right after.
- What leaves by itself about the notices waits a minute, then twice as long each time, up to an hour, until what the server was told has stood for an hour. A server that says
  something else, always or by turns, a browser that forgets each subscription, or a computer that always says that it is no good (another one a day at most, by the phone's own
  clock) does not keep a phone busy. What the person does never waits.
- Two pages open in two languages do not say theirs by turns: the last one that was opened says it.
- A failure of the notices is only theirs: nothing that is read or asked waits for them. A server that does not know of them undoes nothing.
- The address of the subscription, its keys, those of the box and the passes are never in `State`, in a frame or in the console.
- An account that is not invited any more (`not_invited`), that may not use the cloud (`blocked`) or that was deleted (`signed_out`) leaves nothing here.
- At rest there are only sealed records, the token, the public keys, and of each order its kind, its id, whom it is for, the number of
  the thing, its times and its state: no title, nothing the person wrote and nothing in the words of a computer. Nothing of an answer goes to `localStorage`, neither here nor in the app.
  Of the notices, what the person wants, the number, and the subscription with its key, which cannot be taken out of the browser either. Of what is new, which profiles were read, and the key
  of each thing that was seen: of what it is, what happened and when, with no title.
- It looks every 5 s while an order waits or is being done, every 3 s just after one is answered, every 4 s while an agent works in a mission that is on the screen of
  the app (`watch_missions`), and otherwise as it always did. Never while the page is hidden.
- When the page is seen again it looks at once, however little ago it had looked. A look that was under way is left halfway, because nobody may ever answer what was asked before the phone
  slept: what it was reading is cut, what was being sent never is, and nothing is said of it, not even that something is wrong.
- A notice leaves the screen of the phone when the app can say the same, not before: after the first look that ended well since the page was shown, and only if it was there when that look
  began. With the page in front, those that come later stay: there may be nobody there. They go when the page is hidden, if the person had seen in it what they are about, and when
  something that waited does not any more. Turning the notices off, or taking their names out, takes all of them away at once.
- On an iPhone, tapping a notice while the page is in the background may bring it to the front and say nothing else, and two about the same thing pile up. So what is new is said by
  `State.news`, never by the tap.
- What was seen is remembered for a week after it is gone: a card goes away while its agent works and comes back the same, and so does a whole profile while its key changes.
- That the turn of an agent was stopped or failed is known by its mission, which says it. Of one that waits for a limit or for the network, and of what an older Desktop writes, it is not: what the
  agent had said by then is in `news` as its answer, although no computer tells the phone of it.
- **A line is only a faster way.** An order is kept here and sealed before it goes over one, and the same bytes are left in the mailbox if nobody says within 3 s that it arrived, or if the line is cut
  before it ends. Of one that may have arrived it is never said that it was not done: the computer is asked. One about the same thing never goes ahead of another that is in the mailbox.
- A line is asked for with the page on the screen, of up to three computers that were seen less than 10 minutes ago, accept this phone and share a project with it. One that does not work is tried
  again later and later. In the background nothing is asked of it, so going to another app and back keeps it, and the computer closes it after 45 s of silence.
- Whether a line is still there is asked every 10 s; every 2 s while somebody waits for something, or has a mission on the screen; and at once when the phone wakes up or the browser doubts it.
- Signing out, being removed and entering with another account leave nothing, and it is said only once it is so.
- Signing out erases first and tells the server afterwards, with a token that is only in memory by then. A server that asks to be left alone is told as
  soon as it attends, if that is 15 s at most (`LEAVING_MS`). Otherwise, or without a connection, it is not told, and the person is. A page that goes away meanwhile tells neither.
- Nothing made out of a text is run, nothing is brought at run time: it works under a content policy without `unsafe-eval`.
- Every document passes the same checks of shape as in Desktop, and what is compressed is opened up to a limit, one at a time.

## Pictures

`pictures.ts` answers `GET /v1/projects/:id/missions/:id/attachments/:id?size=small|large`. What was seen is kept in
this browser, sealed again for this phone alone, up to 50 MB; the rest is asked of the computer that has the mission,
those of one screen together. `{ error }` says why one does not come: `computer_off`, `not_there`, `too_large`,
`not_here`, `too_many`, `older` or `offline`. `desk/picture-ids.ts` gives each one its id, from what the message says.
`mission.send` is offered with `pictures` (how many may go) only when the server and that computer know of them.

## Building it and taking it to Companion

```sh
npm run build:companion-cloud -- <folder>
```

In the root, with everything committed. It writes `companion-cloud.js` and `companion-cloud.json`
(`{ contract, desktopCommit, sha256 }`) in the folder, after running the script where nothing made out of a text can run.
In Companion the folder is `web/cloud/`, where a test checks that the hash is the one of the file. The page that loads it
has to say `<meta charset="utf-8">`. To try changes that are not committed yet, build in `client/` with
`npx vite build --config vite.companion-cloud.config.ts`, which leaves it in `client/dist-companion-cloud/`.

The words of the 8 languages are most of its size: about 450 KB compressed, of 500 at most.

## Tests

`npx vitest run src/companion-cloud src/server-in-page` in `client/`. They run in Node with the page's own modules in the place of Node's
([vitest.page-environment.ts](../../vitest.page-environment.ts)).

- [closed.test.ts](__tests__/closed.test.ts): every action of every tool of the server, with nothing leaving the page, and which writes do leave.
- [orders.test.ts](__tests__/orders.test.ts), [about.test.ts](__tests__/about.test.ts): asking, with a server that lies, tabs, cuts, clocks and somebody else in the browser; what is offered in each state.
- [live.test.ts](__tests__/live.test.ts), [live-door.test.ts](__tests__/live-door.test.ts): the direct lines, made up in [lines.ts](__tests__/lines.ts): cut at every moment, deaf, asleep, and with a computer that stops accepting the phone.
- [notices.test.ts](__tests__/notices.test.ts): the notices, over a browser made up in [browser.ts](__tests__/browser.ts), opened as each computer would: what narrows and what widens, tabs, a
  server that loses them, lies or refuses, a browser that does not let go, one that only comes back to the front, clocks, somebody else. [interrupted.test.ts](__tests__/interrupted.test.ts): the page closed between any two steps.
- [news.test.ts](__tests__/news.test.ts): what is new in each document, for how long, what counts as seen and what is remembered of it. [door.test.ts](__tests__/door.test.ts), [looks.test.ts](__tests__/looks.test.ts): when it looks, one that is left halfway, and when a notice leaves the screen.
- [trust.test.ts](__tests__/trust.test.ts), [sign-in.test.ts](__tests__/sign-in.test.ts), [reading.test.ts](__tests__/reading.test.ts), [keep.test.ts](__tests__/keep.test.ts): a server that lies, keys that change, several tabs, no room.
- [answers.test.ts](__tests__/answers.test.ts): what each read says of the documents of [documents.ts](__tests__/documents.ts).
- [account.ts](__tests__/account.ts) is the server and the computers in memory, sealed as Desktop does, and checked with the shared vectors of the encryption.
