# onboarding

The **sample project** behind the Welcome screen's *Try it on a sample project* (see the
[frontend feature](../../../client/src/features/onboarding/README.md)). It owns no table: the
created sample is one JSON record in `desktop_settings` (`onboarding.sample`), and everything
else reuses the ordinary project and spec machinery.

## Where to change behavior

| Change | Owner |
| --- | --- |
| Sample vocabulary, the **preset** that builds the first Spec (the ready provider's own model, or a local engine), folder naming | [domain.ts](domain.ts) (pure) |
| Ports: files, git, specs, project registry, record store | [ports.ts](ports.ts) |
| Create (idempotent, rolled back on failure), current sample, complete an older one, remove | [application.ts](application.ts) |
| The bundled sample repository (embedded source text, no Tauri resource) and what each of its three Specs points at | [catalog.ts](catalog.ts) |
| What the three Specs say, one file per locale | [sample-specs/](sample-specs/index.ts) |
| Disk / `git init` + commit / Specs / settings adapters | [adapters/runtime.ts](adapters/runtime.ts) |
| Providers as the preset chooser sees them (detection snapshot, the model each one starts with) | [adapters/providers.ts](adapters/providers.ts) |
| Routes; composition of the project registry port | [adapters/http.ts](adapters/http.ts), [desktop-router-projects.ts](../../desktop-router-projects.ts) |

## API

- `GET /api/onboarding/sample[?refresh=1]` - catalog, the current sample (or null), the default
  parent folder and `launch`: `{ ready, preset, localPreset }` (a preset is `{ provider, model,
  label, local }`) or `{ ready: false, reason: 'no_provider' | 'not_signed_in' }`. `refresh=1`
  re-probes providers.
- `POST /api/onboarding/sample` `{ sampleId?, locale?, path?, parentDir? }` - 201 created, 200 reused.
- `DELETE /api/onboarding/sample[?deleteFolder=1]` - unregister; optionally delete the folder.

Building a sample Spec is the ordinary Spec flow; nothing here starts an agent.

## The three Specs

They are the first Specs a person ever reads, so each one is what a well defined Spec is: the
problem, what will be true, criteria with how each is shown, a decision with its reason, what was
found in the project (the places to start, the commit, the command that checks it) and how the
person will see it. They are written with the functions of the Specs module that a conversation
uses (`defineIntent`, `acceptCriteria`, `saveSpec`), so they are saved records like any other and
can be built at once. No person agreed to them, and their history says so: *Specrails*.

The game's page opens with a double click (classic scripts: a browser does not load modules from a
file), and `open-page.js` opens it inside a test, so a criterion about what the page shows can be
proved with `npm test` and nothing to install.

## Invariants

- The sample lives **strictly inside the home directory** and never overwrites a folder: the
  default layout takes the next free `name-N`; an explicit path must not exist.
- Creation order is files -> `git init -b main` + one commit (fixed identity, no signing) ->
  registration -> specs -> record -> the windows are told, which read the project at once. Any
  failure removes what this call created.
- The specs go to the registered project's own store (outside the repository); registering
  installs nothing into the repository.
- A sample created before its Specs were records has cards that nothing can build. `completeSample`
  runs once the projects are loaded and saves the ones nobody has changed, in the language they were
  written in; a card that was edited, built or deleted, and the folder, are left as they are.
- Deleting the folder is opt-in and only for the exact recorded path, still strictly inside
  home and still a git repository.
- Readiness never throws: a failing detection is "not ready" (the client offers the recording).

Run `npx vitest run server/modules/onboarding`.
