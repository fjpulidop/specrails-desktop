# companion-cloud

What Companion runs in its page to read the person's projects **through the cloud**, with no computer at hand:
one script, built from here and served by Companion. It signs in as a phone, holds the keys, keeps the sealed
copy, opens it, and answers with the server's own MCP v2 tools over what it opened. The app only has the screens:
it never sees a key, a token or a sealed record.

It only reads. What the person decides from a phone has a place prepared (`acts`), which is empty.

## How the app talks to it

The script leaves `specrailsCloud = { contract, open(options) }` in the page. `open` gives a `Door`
([door.ts](door.ts) has its types: `Options`, `State`, `Door`). Everything that crosses is text, by direct calls.

- `state()` and `onState`: whether it is in, the computers and their letters, how far the reading is.
- `send(frame)` and `onFrame`: the same frames as with a paired Desktop. `POST /v1/mcp/:tool`, `GET /v1/capabilities`,
  and after each look, what changed (`ticket_updated`, `hub.projects`…), so that the open screens read again.
- What this source does not know is answered 409 `not_available`, never empty, and is not in the capabilities. An
  answer that lacks a part says which one in `warnings` (`partial: …`). The app looks for the ones of `missing` in
  [door.ts](door.ts) by their words.

`CONTRACT` in [door.ts](door.ts) goes up when an app that knows the previous one would no longer work.

## Where to change behavior

| Change | Owner |
| --- | --- |
| What the app is told and when; leaving, removal, more than one profile | [door.ts](door.ts) |
| Signing in, the letters, whom it believes, what opens a profile | [session.ts](session.ts) |
| What may leave this page, and what shape an answer must have | [cloud.ts](cloud.ts) (`LEAVES`) |
| Bringing pages, a key that changes, a server that goes back to a copy | [copy.ts](copy.ts) |
| Opening a record | [unseal.ts](unseal.ts) |
| What stays in the browser (IndexedDB), with several tabs | [keep.ts](keep.ts) |
| When it asks for news | [looks.ts](looks.ts); what is said of them, [frames.ts](frames.ts) |
| Which actions are answered, what is taken out of an answer | [answers.ts](answers.ts) (`READS`, `APART`, `OFFERS`) |
| What the tools find in the place of Desktop's disk, databases and API | [desk/](desk/), given to them by [stand-ins/](stand-ins/) |
| Which file takes the place of which one of the server | [vite.server-in-page.ts](../../vite.server-in-page.ts), shared with the web demo, as is [server-in-page/](../server-in-page/) |

**To answer one more read**, add its action to `READS` and what it asks for to [desk/routes.ts](desk/routes.ts), with the same
functions as Desktop's route. **To let the person do something**, add its call to `ACTS` in [door.ts](door.ts)
(`specrails_specs record start`): it is looked up before the tools and announced by itself; what it sends needs a line in `LEAVES`.

## Rules

- The server is only trusted to keep and to hand over. A key is opened only if a computer whose letters were compared **on
  this phone** sealed it. The first key seen of a computer stays. One that left the account, or that the
  profiles say was removed, is not believed again. A profile never goes back to an earlier key.
- What an earlier key sealed is not opened: a removed computer has that key. The profile is `preparing` while the computers seal
  everything again. What none of them seals, with one there, is passed over, counted in `warnings` and asked for again every hour:
  sealing again is no change, so the server does not tell it.
- The private key cannot be taken out of the browser. The keys of the profiles are only in memory: a page that opens without a
  network knows who it is and shows nothing until it hears the server.
- At rest there are only sealed records, the token and the public keys. Nothing of an answer goes to `localStorage`, neither here nor in the app.
- Signing out, being removed and entering with another account leave nothing, and it is said only once it is so.
- Nothing made out of a text is run, nothing is brought at run time: it works under a content policy without `unsafe-eval`.
- Every document passes the same checks of shape as in Desktop, and what is compressed is opened up to a limit, one at a time.

## Building it and taking it to Companion

```sh
npm run build:companion-cloud -- <folder>
```

In the root, with everything committed. It writes `companion-cloud.js` and `companion-cloud.json`
(`{ contract, desktopCommit, sha256 }`) in the folder, after running the script where nothing made out of a text can run.
In Companion the folder is `web/cloud/`, where a test checks that the hash is the one of the file. The page that loads it
has to say `<meta charset="utf-8">`. To try changes that are not committed yet, build in `client/` with
`npx vite build --config vite.companion-cloud.config.ts`, which leaves it in `client/dist-companion-cloud/`.

The words of the 8 languages are most of its size: about 390 KB compressed, of 500 at most.

## Tests

`npx vitest run src/companion-cloud src/server-in-page` in `client/`. They run in Node with the page's own modules in the place of Node's
([vitest.page-environment.ts](../../vitest.page-environment.ts)).

- [closed.test.ts](__tests__/closed.test.ts): every action of every tool of the server, with nothing leaving the page.
- [trust.test.ts](__tests__/trust.test.ts), [sign-in.test.ts](__tests__/sign-in.test.ts), [reading.test.ts](__tests__/reading.test.ts), [keep.test.ts](__tests__/keep.test.ts): a server that lies, keys that change, several tabs, no room.
- [answers.test.ts](__tests__/answers.test.ts): what each read says of the documents of [documents.ts](__tests__/documents.ts).
- [account.ts](__tests__/account.ts) is the server and the computers in memory, sealed as Desktop does, and checked with the shared vectors of the encryption.
