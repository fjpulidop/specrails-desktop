## 1. Server

- [x] 1.1 `server/modules/workspace-setup/` domain: plan parsing, names, destinations, repository action resolution; tests
- [x] 1.2 Application preview/apply over ports; tests for create, extend, spec, reuse, failure, blocked
- [x] 1.3 Adapters: app API (loopback), git origin reader, HTTP router; composition in `server/index.ts`
- [x] 1.4 Decision kind `workspace-plan` in the agent store and intent route
- [x] 1.5 Operator core clause, `workspace-setup` guide topic, fence promotion (server and client)
- [x] 1.6 Boundaries manifest, architecture test, module README

## 2. Client

- [x] 2.1 Parser and API for `workspace-plan`; card with per-repository actions, editable destinations and name, clone progress, approve/dismiss, frozen states
- [x] 2.2 Pin the mission and tell the agent after apply; 8 locales; tests

## 2b. New repositories and the Add project option

- [x] 2b.1 `new: true` plan repositories (`new_repository` action), created with `git init`, a README and a first commit; tests
- [x] 2b.2 Add project ▸ Talk it through in a mission, and the `opening` message on mission creation; 8 locales; tests

## 2d. Welcome card

- [x] 2d.1 The opening row is marked (`mission-opening` context ref) and drawn as a welcome card: halo and a listening dot while it waits, calm once answered; Effects and reduced motion honoured; 8 locales; tests

## 2c. MCP parity

- [x] 2c.1 Workspace-plan cards in the v2 mission state, with approve/dismiss offers
- [x] 2c.2 `card_decide` approve (choices in options, external confirmation with a per-repository preview) and dismiss; pin, then the agent's next turn
- [x] 2c.3 `specrails_projects(create_repository)` and `POST /api/repositories/create`; `specrails_missions(create)` with `options.opening: "workspace"`; 8 locales; tests

## 3. Docs and checks

- [x] 3.1 Missions README, source map; typecheck; server, client and architecture checks; verify in the dev app
