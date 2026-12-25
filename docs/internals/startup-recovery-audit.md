# Startup and update recovery

How the app avoids a disconnected window with no visible projects after an
update or a cold start, without ever touching project data. See also
[server recovery and diagnostics](server-recovery-and-diagnostics.md).

## Failures and the rule that prevents each

| Failure | Rule |
| --- | --- |
| Authentication gave up after 20 attempts spaced 300 ms apart; a later healthy server never repaired the cached missing token. | Share bounded token refreshes between failed API authentication and WebSocket reconnects. Refresh a rejected credential and replay the rejected request at most once, preserving its body, headers and cancellation. |
| A new version took longer to open a large home than the window waited for it: the shell opened with nothing in it, and said only that it could not reach the server. | Keep the splash until the server answers, ten minutes at most, or until the host says that it does not start; say on it, in the language of the person, what is happening ([`splash.ts`](../../client/src/lib/splash.ts)). A migration leaves for later what can be done once the app answers, such as putting the messages of the missions in their search index. |
| Failed initial project requests were treated as a successful empty database. | Preserve the last authoritative catalog and loading state, retry with bounded backoff, and refresh on reconnect, focus and network recovery. |
| Views opened during a database lock could remain empty after that project recovered. | Retry only explicit `project_unavailable` reads for a bounded window; consume the recovery event in the specs and mission views to refetch without discarding conversation drafts. Both WebSocket hooks recover after an extended outage. |
| An older REST response could overwrite a newer WebSocket project list. | Track catalog revisions and discard responses captured before a newer catalog event. A real browser regression reproduced the original failure. |
| Windows `http://tauri.localhost` could be mistaken for a normal website before the IPC bridge appeared. | Recognize the Tauri virtual hostname when choosing API and WebSocket origins. |
| The native host treated any response from the authenticated `/api/state` endpoint as proof of readiness and terminated the app after a 30-second timeout. | Verify the public `/api/health` contract over direct IPv4 loopback. Keep a live slow-starting sidecar running and retry readiness; report an actual process exit separately. |
| Update restart proceeded even when the previous server still occupied port 4200. | Wait for port release, deduplicate restart requests, and report a delayed restart instead of launching into a known conflict. Validate sidecar process identity before termination. |
| The initial WebSocket catalog contained only successfully hydrated project contexts, unlike REST's persistent registry. | Use the durable catalog for WebSocket initialization and health counts. A registered but temporarily unavailable project returns 503 instead of a misleading 404. |
| A transient SQLite write lock during project startup prevented that project from loading for the entire process lifetime. | Retry failed DB opens after 1, 2 and 5 seconds, then every 30 seconds while the error remains BUSY/LOCKED. Cancel retries on removal or shutdown; corruption and failures after context construction starts are not blindly retried. |
| Two startups could read the same old migration version before either obtained SQLite's write lock. | Acquire the write lock with `BEGIN IMMEDIATE` and recheck each version inside the same transaction as its migration and version record. Close failed initialization handles. |
| A failed legacy `hub.sqlite` rename was logged and ignored, allowing a new empty `desktop.sqlite` to be created. | Fail explicitly and retain the existing data for a later retry; do not replace an inaccessible catalog with an empty one. |

SQLite regressions use temporary databases, including a real WAL write lock and
two connections sharing a migration. The native tests (`cargo test --lib`)
cover false health responses, slow readiness, occupied ports, process identity
and expected versus unexpected shutdown.

## Reproducible browser check

Run `node scripts/smoke-startup-recovery.mjs` from the repository root. It bundles
the actual auth, shared WebSocket and desktop project providers and exercises
them in Chromium against a temporary loopback fixture. It never opens the
installed app or a user database. Playwright's Chromium must already be installed;
`SPECRAILS_SMOKE_BROWSER` can select an existing Chromium executable.

The check covers an eight-second startup, a restarted server with a replacement
credential, saved project selection, and an old REST response arriving after a
newer WebSocket catalog.
