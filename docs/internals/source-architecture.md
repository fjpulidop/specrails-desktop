# Source boundaries and unused-code review

The application has seven TypeScript entry points: the server
(`server/index.ts`), the UI (`client/src/main.tsx`), the demo UI
(`client/src/demo-mode/demo-entry.tsx`), Companion's script for the cloud
(`client/src/companion-cloud/index.ts`), the CLI (`cli/specrails-desktop.ts`),
the MCP bridge (`mcp-bridge/src/index.ts`) and the local runner
(`local-runner/src/index.ts`). Rust/Tauri, build scripts, static resources,
locale JSON and provider-loaded assets have their own entry points; the
TypeScript inventory does not count them as unused.

## Persistence

`server/db.ts` is the stable facade. Implementations live under `server/db/`:

| Module | Responsibility |
|---|---|
| `connection.ts` | Open the SQLite connection securely (`0600`), initialise it, close on error |
| `migrations.ts`, `migration-helpers.ts` | The ordered, numbered migration history |
| `statement-cache.ts` | Prepared statements reused per connection |
| `job-search.ts` | Search over stored records |
| `settings.ts` | Facade to the [project-settings module](../../server/modules/project-settings/README.md) |
| `types.ts` | The connection type; no runtime imports |

Repositories receive `DbInstance` explicitly; they never open connections or
import the facade. The operation that needs atomicity owns its transaction.
Never renumber or rewrite historical migrations: tables of removed features
stay in the history.

Project settings are read in one query, never cached.

Spec records are not in SQLite: they are files in the project's home
(`server/modules/specs/runtime/spec-record-store.ts`), written atomically.

## Preventing unused locals

The server and the client enable TypeScript `noUnusedLocals`.
`npm run typecheck` and CI reject unused imports and locals.

## Reviewing unused source

Run `npm run audit:source`. It follows static imports, re-exports, literal
`import()`/`require()` and import types from the six entry points. Tests are not
roots: a test alone does not make a file a production dependency.
`AUDIT_IMPORTERS=1 npm run audit:source` also prints each candidate's
importers.

The report is a review aid, not a deletion command. It cannot see reflection,
filesystem loading, external consumers or generated entry points; check those
before deleting a candidate. Non-literal imports are listed for manual review.

Test-only helpers live in `__fixtures__/` directories, which the audit,
coverage, build and package checks treat as test support.

## Module boundaries

Server capabilities live under `server/modules/`, client capabilities under
`client/src/features/`. Each side has a reviewed manifest (`boundaries.json`)
and an architecture test. See [modular architecture](modular-architecture.md).
