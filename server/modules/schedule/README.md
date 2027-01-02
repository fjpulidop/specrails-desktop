# Schedule: Specs that are built at an hour, with nobody present

A person leaves some Specs, or whole chains, for an hour. At that hour they are
launched by the same door as by hand, as many at once as the rails allow, until
an hour limit and within what all of them may spend. In the morning there is one
account of the night.

«Scheduled» is not a state of a Spec. The Spec stays saved, or stopped, and only
here is it said that it has an hour. Whatever happens to it somewhere else (it is
edited, launched by hand, closed, deleted, taken by another computer) is found
out by looking at it, never by being told.

The rules have no clock, table, process or Spec of their own. [ports.ts](ports.ts)
says what whoever composes them has to give: the moment, the rows, how every Spec
stands, the door that launches and the look at what may be missing. The rows are
kept, and the routes answered, in `adapters/`.

## The words

| Word | What it is |
| --- | --- |
| list (`ScheduleGroup`) | what shares one hour, one hour limit, one time zone and one spending limit. An hour has one list |
| row (`ScheduleItem`) | a Spec, or a chain, in a list. A Spec waits in one row at most |
| lack | what keeps a row from beginning: the person puts it right, or it comes back by itself (`LACKS`) |
| look | asking for real whether a row could begin now. What a person is about to launch by hand is looked at too, and nothing is kept of it |
| round | one step of all of it: everything is read once and each row is moved to where it has to be |

## The states of a row

| From | To | When |
| --- | --- | --- |
| | `waiting` | it is given an hour |
| `waiting` | `launching` | it is its turn; written before the door is asked |
| `launching` | `launched` | the door says it began, or its Spec says so |
| `launching` | `waiting` | it did not begin. What Specrails could not start, or nobody answered, is asked for again after 1, 2, 5, 10, 15 and 30 minutes. What it needs and is not there now, every five minutes, however long: that is not a try, and neither is a used-up spending limit or a restart before asking |
| `waiting`, `launching` | `left` | there is nothing to begin: launched by hand, delivered, closed, discarded, deleted, an Intent again, in a chain that has its own row, in another computer, or its project removed |
| `waiting` | `missed` | its hour limit came |
| `launching` | `missed` | it cannot be started as it is, or Specrails could not five times (`refused`), and what was said |
| `waiting`, `missed` | `left` | the person took it off; undoing it brings it back as it was |

What was launched stays `launched`. `endedAt` says that its list has no say in
it any more; `heldAt`, that its hour limit came while it was on hold, and it
waits for the person. Whatever did not begin waits for them too, and never begins
by itself another night. A missed row, or one on hold, that is given another hour
is a new row: the night it was of keeps what happened in it.

## A round

`round` in [pass.ts](domain/pass.ts), in this order. It writes what it moved
before anything is asked for, and running it twice changes nothing.

1. Nothing at all until the projects are open: how a Spec stands is not known.
2. Rows asked for and not answered are read in their Spec: they began, or they did not.
3. Rows that wait are kept, or leave with their reason. Rows that began are followed until nothing of them goes on by itself.
4. Lists past their hour limit: what did not begin is `missed`, with why; what is on hold waits for the person; what works finishes, and goes out.
5. One row is launched, if there is a place, its list has money for one more and two in a row have not stopped for the same. Rows with something missing are passed over and keep their place.
6. Rows are looked at, when it is time.

Steps 2 to 4 are `upToNow`. Whoever reads or changes something past an hour limit
has them done first, without waiting for a round, so nobody is shown a list that
ended while the computer slept as if it were going on. They ask for nothing.

Steps 5 and 6 wait two minutes after a sleep: a closed computer wakes up now and
then for a moment, and what began then would sleep again half done. Only what the
person launches once it is awake begins at once.

What was asked for and has not begun counts, in the places and in the money of its
list, as if it had: an answer may take minutes. So does the next Spec of a chain
from when its turn comes, for ten minutes at most: it goes before what waits, and
making its checkout ready takes a while.

Nothing is launched twice, because `launching` is written first, the row travels
with the launch into the history of the Spec (`started.by`), and that is read
before anything is asked for again.

## Where to change behavior

| Change | Owner |
| --- | --- |
| States, moves, what may be missing, the waits between tries | [schedule.ts](domain/schedule.ts) |
| Hours of the clock, time zones, the default hour limit, when it is looked at before, what a night is | [hours.ts](domain/hours.ts) |
| `tonight`, `23:30` and the like, as somebody says them | [hour-said.ts](domain/hour-said.ts) |
| What the state of a Spec or of a chain makes of its row; two in a row that stop for the same | [seen.ts](domain/seen.ts) |
| Spending of a list, its hour limit, why something did not begin, who begins right after a sleep, what the rails and the chains ask | [limits.ts](domain/limits.ts) |
| When each row is looked at | [looks.ts](domain/looks.ts) |
| The order of a round, whose turn it is, what each answer of the door makes of a row | [pass.ts](domain/pass.ts) |
| What a person can ask, and what it would come to | [changes.ts](domain/changes.ts) |
| Figures, holds and rows as they are shown | [view.ts](domain/view.ts) |
| Silence at night, the notice before, the account of the morning | [night.ts](domain/night.ts) |
| Running rounds and looks, late answers, what is announced | [application.ts](application.ts) |
| The two tables of `desktop.sqlite`, and what was chosen the last time | [schema.ts](adapters/schema.ts), [store.ts](adapters/store.ts) |
| `/api/schedule`: what is sent and answered, and who may ask for it | [http.ts](adapters/http.ts) |
| The plan that an agent wrote, asked here or of the computer that it names | [plan-http.ts](adapters/plan-http.ts), [schedule-elsewhere.ts](../../schedule-elsewhere.ts) |
| Another computer asks for the schedule of this one | [schedule-from-afar.ts](../../schedule-from-afar.ts) |

Figures and codes only: the words are of whoever shows them, in the language of
the person. A new code needs its sentence in every language before it is used.

## Verify a change

```bash
npx vitest run server/modules/schedule server/modules/architecture.test.ts
```

The tests move a clock over a computer that is all made up
([world.ts](__fixtures__/world.ts)): a night takes milliseconds. A change that
touches launching runs `never-twice.test.ts` first. The rows of the made-up
computer are in memory; `store.test.ts` has the ones of the database.

## Reviewed public entry points

- [index.ts](index.ts)
- [adapters/schema.ts](adapters/schema.ts)
- [adapters/store.ts](adapters/store.ts)
- [adapters/http.ts](adapters/http.ts)
