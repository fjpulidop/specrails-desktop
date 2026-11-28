## 1. Server

- [x] 1.1 Flow rules: file names, description comment, name, step labels, summary, JUnit results (with tests)
- [x] 1.2 Disk store with path guard, Tapflow-parser validation, atomic save, delete; results table (migration 101)
- [x] 1.3 Mission root (Intent worktree, else repository), broadcasts `mobile_flows.changed`
- [x] 1.4 Run with `tapflow flow run` on the latest launched build, token by environment, observed process, results
- [x] 1.5 Routes `GET|PUT|DELETE /mobile-test/flows[/:file]`, `POST /mobile-test/flows/run`
- [x] 1.6 MCP: v1 `specrails_background` flow actions; v2 `specrails_integrations` `mobile_flow*`; docs; i18n
- [x] 1.7 Persona: format, location, list / overwrite / delete, run only when asked

## 2. Client

- [x] 2.1 `MissionFlowsPill` (hidden without flows, list, steps, results, run) in the composer; 8 locales (with tests)

## 3. Outside an Intent

- [x] 3.1 App setting `mobileFlowsOutsideIntent` (off by default): service refuses save/delete outside an Intent, `writable` in the listing, Settings ▸ Specrails agents toggle, MCP app settings; agent guidance (with tests)

## 4. Verification

- [x] 4.1 Suites, typecheck, audits
- [x] 4.2 Live: agent saves a flow, the pill appears, a run shows in Processes with results
