# Code explorer: the construction story

The per-file **construction story** tells a non-developer, for any file, how
it was built: which specs changed it and what each one contributed.

Kimi `-p` does not advertise an enforceable read-only tool policy, so
`FileStoryManager.explain` and file-summary generation reject Kimi before
spawn. Deterministic provenance, stats and log views are provider-neutral.

## Where the facts come from

`file_provenance` (migration 22) records that a run touched a file and
`file_provenance_diffs` (migration 23) stores the patch. Earlier versions wrote
them at the end of every queued job and loop run.

**Today no flow records new provenance**, and the code that recorded it is
gone: those producers (the queue and loop runs) were removed. The story, log
and explain views keep working on the rows already recorded; the readers live
in `server/modules/code/runtime/file-provenance.ts` and `file-story.ts`. Tests
seed history with `__fixtures__/provenance-rows.ts`.

## Persistence (migration 37)

`file_story_contributions` in the per-project `jobs.sqlite`:

| column | meaning |
| --- | --- |
| `provenance_id` (PK) | 1:1 with `file_provenance.id` |
| `job_id`, `file_path` | denormalised identity for path-scoped queries |
| `added_lines`, `removed_lines` | unified-diff stats |
| `patch_excerpt` | ≤ 4 KB excerpt (the full patch stays in `file_provenance_diffs`) |
| `summary` | nullable — the AI contribution paragraph |
| `summary_model`, `summary_generated_at` | generation metadata |

Stats rows were written in the same transaction as their provenance row,
for every row that had a collected patch.

## Story assembly + generation

- `getFileStory(db, path, getTicketSpec)` (`file-story.ts`) — provenance rows
  (oldest-first: a construction story reads forward in time) LEFT JOINed with
  contributions, enriched with the spec's live title/status via
  `ProjectContext.getTicketSpec` (failure-tolerant, memoised per call).
- `FileStoryManager.explain(...)` (`file-story-manager.ts`) — the on-demand
  contribution generator, gated by a monthly spending limit. Prompt = spec title + change kind + the
  stored patch (full patch preferred, excerpt fallback, honest "(not stored)"
  note otherwise). Reuses `createFileSummaryGenerator`'s spawn/parse skeleton
  via its `systemPrompt` override — same small default model, same
  timeout/kill/partial-usage semantics. It shares the file-summary monthly
  limit (setting `summary_monthly_budget_usd`) and records
  `ai_invocations.surface = 'file-summary'`: one limit and one analytics
  bucket cover the whole Code-section AI spend. In-flight
  dedupe per `provenanceId`; the synchronous gates (not found, limit reached)
  run before registering in-flight so a skip is never cached. Persists via
  `setContributionSummary` (inserts a summary-only row for patchless historical
  touches).

## REST + WS

- `GET  /api/projects/:id/code/file/story?path=` → `{ path, story: FileStoryEntry[] }`
  (same traversal/deny-list/gitignore guards as `/summary`; works for deleted
  files — their story is still told).
- `POST /api/projects/:id/code/file/story/explain?path=` body
  `{ provenanceId, overrideBudget? }` → `{ ok:true }` | 200 `{ skipped:'budget' }`
  (the client offers "Generate anyway") | 404 | 500.
- MCP: `specrails_integrations` reads a file's story.
- WS `file.story_updated` `{ projectId, path, provenanceId, ok, reason? }` —
  open viewers of that file refetch; `spending.invalidated` fires alongside.

The `FileStoryManager` is constructed per-`ProjectContext` at the code-router
mount site (`project-router.ts`), memoised with the router.

## Client

`ConstructionStory.tsx` (in `client/src/features/code/components/code-explorer/`)
renders a vertical timeline: one card per change, each with kind
icon/label, the spec chip (`#id · title`, click → `TicketDetailModal` via the
`onOpenTicket` prop), status pill, `+N/−N` stats, date, and the contribution
paragraph — or the honest fallback (kind + spec + date, spec-less variants for
`ticket_id IS NULL`) with the **Explain this change** button (over the limit →
inline "Generate anyway"). The run-id footer filters the Code page by run. `FileViewer`'s bottom panel hosts it behind a **Story | Log** toggle
(default `story`, persisted per project at
`localStorage['specrails-desktop:code-history-mode:<projectId>']`); Log is the
pre-existing `ProvenanceTimeline` with on-demand diffs, unchanged.

The mission **Files** pane
(`AgentModeCodePane.tsx`) embeds `CodePage` → `FileViewer`, so the story panel
appears there with no extra code (the component only uses `getApiBase()`,
props, and WS — nothing route-dependent).

i18n: the `story.*` block in the `code` namespace, all 8 locales (parity test
enforced).

## Fallback ladder

Contribution text sources, in order: (a) the persisted AI `summary`; (b) the
honest fallback — kind + spec + date only, never an invented claim. Diff stats
render whenever migration-37 rows exist; historical (pre-37) touches show the
bare provenance facts.

## Not done

Recording provenance for Spec builds; auto-generating contributions when
provenance is recorded (cost); multi-ticket attribution (primary ticket only).
