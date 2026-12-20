# code

The read-only code explorer ([CodePage](pages/CodePage.tsx)): the file tree, search, the Monaco viewer
and markdown preview, a file's summary header and its construction story (the interventions that built it, in
plain language), recorded diffs, recent code activity and the files a Spec touched. The server side
is [server/modules/code](../../../../server/modules/code/README.md).

<!-- audit-client-features:begin (generated: public subpaths and feature dependencies; edit outside this block) -->
## Public subpaths

These are the explicit entry points consumed by application composition or other
features. Keep imports focused on a subpath so importing a model does not eagerly
load every UI component. Changes to this surface require updating the boundary manifest.

- [components/code-explorer/TicketFilesTouched.tsx](components/code-explorer/TicketFilesTouched.tsx)
- [pages/CodePage.tsx](pages/CodePage.tsx)

## Feature dependencies

- [projects](../projects/README.md)
- [providers](../providers/README.md)
- [settings](../settings/README.md)
- [specs](../specs/README.md)

Dependencies record existing collaboration; they do not claim every feature is
independent or that this is a hexagonal frontend. Pure models should not gain
React, network or native-shell dependencies. Bind effects in hooks and adapters.
<!-- audit-client-features:end -->

## Rules

- **Read-only.** The explorer never edits a file: [CodeViewerMonaco](components/code-explorer/CodeViewerMonaco.tsx)
  enables no model edits and no server writes.
- **Repository scope.** Every request goes through the `apiBase` of
  [CodeRepositoryContext](components/code-explorer/CodeRepositoryContext.tsx) (`/api/projects/<id>` or
  `/api/projects/<id>/repositories/<repositoryId>`), so a multi-repository project reads the repository on screen.
- A [RecordedDiff](components/code-explorer/RecordedDiff.tsx) is a stored patch of one intervention, not a snapshot
  of the current checkout.
- [lib/monaco-setup.ts](lib/monaco-setup.ts) registers a Monaco theme from the active app theme's palette.

Run the adjacent tests with `npm run test --prefix client -- src/features/code`.
For moves, update imports and mocks together, then run client coverage and typecheck.
Validate navigation with `node scripts/audit-client-features.mjs --check`.
