## Why

Tapflow flows (deterministic YAML UI tests of a mobile app) are only worth having if they persist with the
project, the person can see which exist and what each checks, and the mission's agent keeps them current.
Today a flow written during a mission is lost or invisible, and nothing tells the agent where flows live.

## What Changes

- **Where**: flows live in the project's repository at `.tapflow/flows/<name>.yaml` (Tapflow's own
  convention), versioned with the code; a mission with an active Intent reads and writes them in its
  worktree, so they travel with its delivery. What a flow checks is its top comment (Tapflow's schema has no
  description field).
- **Agent manages them**: the mission persona explains the format and location; the agent lists before it
  writes, saves by name (same name overwrites), deletes obsolete flows, and offers a flow after a
  user-visible change. A save is validated with the installed Tapflow's own parser; a refused flow is not
  written and the reason is returned.
- **Flows pill**: beside Plan, Processes and Resources in the mission composer, a Flows pill with the count
  appears only when the project has flows; hover lists each with its description, last result, steps,
  tags and path; a failed flow turns the badge red.
- **Run on demand**: flows run only when asked (the pill, or the agent at the person's request) with
  `tapflow flow run` against the build the latest Test in Mobile Device put on a device; the run shows in the
  mission's Processes and each flow's last result is kept (migration 101, cleared when the flow changes).
- **MCP**: in-app agents use `specrails_background` actions `flows`, `flow_get`, `flow_save`,
  `flow_delete`, `flows_run`; external clients `specrails_integrations` `mobile_flows`, `mobile_flow_get`,
  `mobile_flow_save`, `mobile_flow_delete`, `mobile_flows_run`. HTTP: `/api/projects/:id/mobile-test/flows`.

## Capabilities

### New Capabilities
- `mobile-flows`: a project's Tapflow flows, kept in its repository, managed by the mission agent, listed in
  the mission and run on demand.

## Impact

- Server: `server/modules/tapflow/flows.ts` (rules), `adapters/flows.ts` (disk, validation, runner),
  `adapters/flows-service.ts` (mission root, results, broadcasts), routes in `adapters/http.ts`, migration
  101 `mobile_flow_results`, MCP v1 `specrails_background` and v2 `specrails_integrations`, the persona.
- Background history: the durable store follows an observed process across the pids that do its work
  (identity is its project and conversation), so a finished flow run (or Test in Mobile Device run) is saved
  as finished instead of failing to persist.
- Client: `MissionFlowsPill` in the composer; strings in 8 locales.
