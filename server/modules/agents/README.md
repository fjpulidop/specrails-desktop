# agents

The store of agent conversations (missions) in the desktop database
(`agent_conversations` and their messages). The routes that use it live in
[missions](../missions/README.md) (`runtime/agent-chat-router.ts`).

## Reviewed public entry points

- [runtime/agent-store.ts](runtime/agent-store.ts): conversations, messages, card decisions, favorites, archive and trash, and full-text search (`searchMissions`).
- [runtime/conversation-context-usage.ts](runtime/conversation-context-usage.ts): the provider session's "context used" snapshot.
- [runtime/search-index.ts](runtime/search-index.ts): the full-text index behind that search, kept in step by triggers. When a migration
  makes it anew, what takes long is done a little at a time once the app answers (`fillSearchIndex`, started by `server/index.ts`): the
  index of before goes, and the messages that are there are put in this one, from the newest back. Until then the search
  reads the ones that are left one by one, and what else the app does goes on in between.

The [boundary manifest](../boundaries.json) records dependencies for every
production file and subpaths consumed outside this capability. The architecture
test rejects undeclared dependency changes. Prefer a focused public subpath over an
eager barrel that initializes all effectful adapters.

Run `npx vitest run server/modules/agents` and any affected consumers.

## Mission archive persistence

Conversations expose nullable `archivedAt` mapped from `archived_at`. Archive and
unarchive return null for unknown or trashed IDs. Archive keeps its first stamp
on retries; unarchive is idempotent. Both preserve history, pins, sessions and
`updated_at`. Listing defaults to Active, accepts `archiveScope` (`active`,
`archived`, `all`) and `limit` (default 100), and always excludes trash. The
legacy numeric limit argument remains supported; ordering stays latest activity
first. Archive has no expiry and is independent of the 30-day trash window.

Soft delete requires archive for non-trashed missions. Both HTTP DELETE variants
reject active rows with 409 `NOT_ARCHIVED` before stopping work. Archived Delete
keeps history and the first `deleted_at`; Undo clears only `deleted_at`, returning
the mission to Archived. Legacy trash with no archive stamp can still be restored
or hard-purged and expires at exactly 30 days. Hard-delete persistence remains
unconditional for the existing purge owner. Unknown soft DELETE is idempotent;
unknown permanent DELETE returns 404.

## Mission history snapshots

`createAgentConversation` accepts optional `forkSource` provenance.
`copyAgentHistory` copies an explicit message snapshot to a new conversation with
fresh IDs and original timestamps, content, attachment/reference IDs and card
decisions. `source_message_id` marks inherited rows and their delivery status is
retained. No input admission, provider session or Core turn ownership is copied.
The calling missions route owns the database transaction and file cleanup.
