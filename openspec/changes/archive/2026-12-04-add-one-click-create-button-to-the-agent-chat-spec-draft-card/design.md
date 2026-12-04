# Design

## Context

See [proposal.md](proposal.md) for the user flow. `ExploreSpecShell.handleCreate` already posts a structured draft to the project’s from-draft endpoint. A mission draft lives in a saved assistant message in the desktop database, while the Backlog ticket lives in the project ticket store.

## Goals

Use the saved mission message as the publication source, retain the shared framing gate and ticket creation path, and persist the card state across a reload and a retry.

## Non-Goals

- Editing spec text directly on the mission draft card.
- Adding a new fence format. Stored draft parsing accepts the same settled JSON tail with inline closing backticks that the card already accepts.
- Adding a new database table or schema migration.

## Decisions

- `AgentConversationView` tracks the newest committed assistant row, so a newer user row alone does not supersede a draft. Inherited fork rows and archived missions are ineligible, and an in-flight turn suspends Create. `AgentMessage` manages requests and receipt state, and the two card components render that state and call their supplied handlers.
- The mission client sends `agentDraft: { missionId, messageId }` and a copy of the displayed snapshot. The route checks project and message ownership and uses the last valid stored snapshot for persisted fields and repository selection. It strips trailing options, Intent, and legacy problem framing in the same order as the card before extracting the spec snapshot. This keeps the closing fence of a following frame from closing an inline draft. It derives the Intent from saved messages. The mission reference is separate from the Explore `conversationId` used for origin linkage, fallback draft lookup, and provider resolution. The regular draft path still serves Explore. Shared repository middleware validates body scope on the structured path and defers mission scope validation to the saved-snapshot branch.
- Fresh creation checks for a busy, archived, deleted, superseded, or inherited mission draft and applies the same framing gate as tool commits. The mission provider and refinement request pass through the existing post-persist handler. Before the project ticket write, the app records a framing marker carrying the message ID, project ID, proposed ticket ID, and answered Intent. The shared framing fold clears both pending and answered framing at an active commit marker. A later reply cannot revive a frame emitted before that commit. The user’s framing waiver is tracked separately. The receipt is written after the ticket. Recovering a missing receipt uses the saved ticket and original publication record without writing a new marker at the transcript tail.
- Of the two new intent kinds, the message intent endpoint accepts the follow-up decision from the client. The first valid decision at index zero wins. A conflict returns the saved message so the client can reconcile the matching decision by kind and index. The follow-up is tied to the creation project.
- Assign uses the existing rail card with a proposal for the new ticket and the displayed draft’s explicit repository IDs. These IDs can preselect a repository beyond the saved ticket’s minimum scope. Its proposal index follows the message’s parsed rail proposals so it has its own rail decision. Play retains launch authority. Conversation reads and updates return the server’s rail-card setting. The client combines it with its own rail-card flag, hides the follow-up and any derived rail card when disabled, and the server rejects Assign while disabled. Create is independent of the rail-card setting.
- The embedded operator prompt and the v1 draft protocol guide both instruct the operator to retain the agreed `repositoryIds` in every full draft snapshot, including revisions. The guide specifies the selected project repository IDs as a JSON array of strings.
- The v1 MCP guide teaches external clients to save via `commit_draft`. The v2 `specs-and-drafts` topic uses `specrails_specs(create, mode:"draft")` and the existing run preview and confirmation protocol. Both offer assignment only after a successful save, using the saved spec and its repository scope.
- Create aligns to the right in the draft footer. The follow-up sizes to its content up to the available width, sits on the right, and uses the rail-card border and accent treatment. Its question and buttons align to the right and wrap when space is limited.

## Risks / Trade-offs

- Ticket and receipt writes use separate stores → the ticket carries `agentDraftMessageId` so a retry in the same project can complete a missing receipt without allocating another ticket. The prior marker keeps a durable ticket’s frame spent and binds the retry to the original project across repinning. A caught ticket-write failure removes the marker created by that attempt. After interruption, reconciliation checks the publication against the original project store under its lock. An unallocated number releases the reservation. A different ticket at the number releases the frame while preserving the original draft’s replay refusal. An allocated number with no ticket preserves the marker because the ticket may have been deleted.
- A response can be lost or another window can decide first → receipt replay returns the prior ticket ID and follow-up conflicts return the stored decision.
- Repository membership and the mission’s pinned project can change → the server validates the stored selection and checks ownership at creation, and the follow-up is scoped to the receipt’s project.

## Rejected alternatives

- A second confirmation dialog would restore the extra action the user chose to remove.
- A client-only write would bypass the authoritative server check.
- A separate assignment form would duplicate rail configuration.

## Assumptions

- The original outcome called for the same card flow in Explore and chat. The Explore part was superseded at 2026-12-03 21:37 UTC by “Explore ya publica en un clic y seguirá con su flujo actual, tal como delimita la spec. El chat usará la misma ruta de publicación y validará el borrador guardado en la conversación antes de crear la spec.” The diff confirms that Explore uses its existing shell and payload, and the mission route reads its saved draft.
- The planned contract described a separate client patch for `spec-draft-created` and creation reconciliation on a patch conflict. The implementation writes the receipt during publication and refuses to accept it through the message patch. Creation retries return the existing ticket through the POST. The patch conflict path reconciles only the follow-up.
- The design plan described the client sending spec fields for persistence. The implementation sends them with the mission reference, but only the saved draft supplies those fields to the ticket. The middleware checks body repository IDs only for structured requests. Mission publication and replay ignore those body values.
- The archived structured-draft scenario names HTTP 200 on insertion. The route already returned HTTP 201 for fresh writes at the base commit and still does. The mission addition uses HTTP 200 for recovery or receipt replay.
- [tasks.md](tasks.md) links the tagged requirement tests. The mission tests verify a `todo` ticket and its creation broadcast at the API boundary and the rail card with Play in React. The tagged layout test in `client/src/features/missions/components/__tests__/agent-spec-draft.test.tsx` verifies the DOM placement and the classes for alignment, content sizing, rail styling, and wrapping. The session launch requests, viewport rendering, and an end-to-end board render have no evidence in these tests.

- The statement that only the latest draft can be created applies to new tickets. Replaying a recorded publication can return its existing ticket after a later draft appears.
- The accepted 2026-12-04 07:03 UTC decision was “comprobaré también el mensaje de origen del ticket para distinguir una publicación guardada de un número reutilizado.” Recovery matches the draft message ID on the ticket in the original project.
- The layout follows the 2026-12-04 07:18 UTC decision “Crear** irá a la derecha del pie. En la tarjeta siguiente, la pregunta y los dos botones se alinearán a la derecha, como en la captura.” The 07:32 UTC decision specifies the compact treatment and wrapping. “la tarjeta ocupará el ancho de su contenido y quedará a la derecha. Usará el borde y el acento de las tarjetas de rail, con la pregunta y los botones en una fila que se adapta cuando falta espacio.”

- The initial card-focused flow was broadened by the 2026-12-04 08:15 UTC request “Añadir Crear y Asignar por chat” and the 08:18 UTC decision “los agentes MCP externos ofrecerán **Crear spec** por chat y, tras guardarla, **Asignar** o **Descartar**. Lanzar el rail requerirá otra confirmación.” The change delivers guide text for both external MCP surfaces. Guide tests verify the instructions served to clients. External agent adherence is outside the evidence those tests provide.
- The initial follow-up description was unconditional. The implementation uses the existing mission rail-card setting for both the follow-up offer and the derived rail card, while Create is available independently.

## Accepted session requirements

The entries below record requested session operations. These are requirements for the development session. The source diff contains only Desktop changes, and the supplied record does not establish a successful app startup.

- At 2026-12-03 21:37 UTC and 23:03 UTC, the operator was asked to start the app locally in development from this Desktop worktree and report the Desktop and Core paths used.
- At 2026-12-04 06:59 UTC, the operator was asked to review the previous Intent hand-off findings. The diff covers publication recovery, the source message check, and assignment regressions.
- From 2026-12-04 07:07 to 07:09 UTC, the operator was asked to identify and use the local Core runtime with this Desktop worktree, confirm whether Core was changed, and start in native Desktop mode. The supplied record names `/Users/javi/repos/specrails/specrails-core` as the local dependency. The change set is entirely in Desktop.

## Blast radius

- `client/src/features/missions/components/__tests__/agent-spec-draft.test.tsx` — Tests eligibility, settled inline fences, duplicate clicks, request shape, reload, creation and follow-up error retries, project binding, Discard, the real rail card, the disabled rail setting, and the layout classes for the draft footer and compact follow-up. The Assign test distinguishes explicit draft selection from ticket-derived scope by asserting selection of a repository the mocked ticket does not require.
- `client/src/features/missions/components/__tests__/streaming-store-regressions.test.tsx` — Tests newest-assistant eligibility across user replies and live turns through the actual transcript.
- `client/src/features/missions/components/agent-spec-draft.ts` — Retains repository IDs from the displayed draft snapshot.
- `client/src/features/missions/components/AgentConversationView.tsx` — Identifies the newest committed assistant row and passes fork, archive, streaming, and rail-card eligibility into the transcript.
- `client/src/features/missions/components/AgentMessage.tsx` — Coordinates creation and follow-up requests, restores per-message decisions, and gates the existing rail launch card on the rail-card setting.
- `client/src/features/missions/components/AgentSpecCreatedCard.tsx` — Renders the compact right-aligned Assign and Discard card with wrapping controls, rail accents, and saving and retry feedback.
- `client/src/features/missions/components/AgentSpecDraftCard.tsx` — Renders right-aligned Create, Creating, the created spec number, and inline warnings and errors.
- `client/src/features/missions/lib/agent-api.ts` — Posts the mission draft reference, maps the typed refusal, reads matching intent decisions, and carries the server rail-card setting.
- `client/src/features/rails/lib/rail-launch-draft.ts` — Builds a normal rail launch proposal for one new spec and its explicit repository IDs.
- `client/src/features/rails/lib/rail-launch-intents.ts` — Shares the expanded intent kind type for local and persisted decision lookup.
- `client/src/features/specs/components/explore-spec/__tests__/ExploreSpecShell.publishDraft.test.tsx` — Tags the existing Explore draft publication test for the draft ticket ID and repository scope.
- `client/src/features/specs/components/explore-spec/__tests__/ExploreSpecShell.test.tsx` — Tags the existing Explore creation test for the shared endpoint and the success callbacks.
- `client/src/locales/de/agent.json` — Adds German copy for creation and the follow-up card.
- `client/src/locales/en/agent.json` — Adds English copy for creation and the follow-up card.
- `client/src/locales/es/agent.json` — Adds Spanish copy for creation and the follow-up card.
- `client/src/locales/fr/agent.json` — Adds French copy for creation and the follow-up card.
- `client/src/locales/it/agent.json` — Adds Italian copy for creation and the follow-up card.
- `client/src/locales/ja/agent.json` — Adds Japanese copy for creation and the follow-up card.
- `client/src/locales/pt/agent.json` — Adds Portuguese copy for creation and the follow-up card.
- `client/src/locales/zh/agent.json` — Adds Chinese copy for creation and the follow-up card.
- `docs/internals/mission-rail-cards.md` — Documents the Assign, Discard, and Play sequence and persisted follow-up.
- `docs/internals/source-map.md` — Indexes the new follow-up card and updates the source count.
- `server/agent-message-intent.test.ts` — Tests receipt requirements, conversation ownership, project repinning, conflict reconciliation, reload, and the disabled Assign response.
- `server/from-draft.test.ts` — Tags structured draft insertion, defaults, title validation, repeated submission with the same Explore conversation, and publication of an existing Explore draft with its original conversation linkage.
- `server/mcp/guide.test.ts` — Verifies the v1 topic serves text choices, saved repository scope, and separate launch confirmation.
- `server/mcp/guide.ts` — Directs embedded refinements to card Create, tells the operator to retain repository IDs in every snapshot, and directs external refinements to text choices backed by `commit_draft`.
- `server/mcp/tools/specs.test.ts` — Tags tool tests for framing refusals, enrichment defaults and opt-out, frame consumption, retry after a failed write, and external commits that succeed without a frame or marker.
- `server/mcp/v2/guide.ts` — Describes the same text choices for external v2 clients using draft-mode `specrails_specs(create)` and the existing run confirmation protocol.
- `server/mcp/v2/prompts.test.ts` — Verifies the v2 guide resource serves the creation, assignment, and separate launch instructions.
- `server/mcp/v2/README.md` — Documents where external clients receive the text-based creation and rail setup flow.
- `server/modules/agents/runtime/agent-store.ts` — Adds receipt and follow-up intent kinds, payload fields, and per-kind status validation.
- `server/modules/boundaries.json` — Declares the desktop project lookup, workspace path resolver, and ticket-store dependencies used by framing reconciliation.
- `server/modules/missions/README.md` — Documents shared framing, the prewrite publication record, receipt recovery, and the rail handoff.
- `server/modules/missions/runtime/agent-chat-router.ts` — Checks message ownership, persists receipt-backed project-scoped decisions, reports the rail-card setting, and rejects Assign when disabled.
- `server/modules/missions/runtime/agent-operator-prompt.test.ts` — Tests card Create, Assign and Play, explicit chat persistence, re-framing guidance, and repository ID retention in both embedded instructions.
- `server/modules/missions/runtime/agent-operator-prompt.ts` — Changes the default ready-draft handoff to card Create and tells the operator to keep the agreed repository IDs across draft revisions.
- `server/modules/missions/runtime/agent-spec-framing.test.ts` — Tags tests for missing, invalid, and unanswered framing, refusal guidance, answered and corrected intents, explicit waivers, and which transcript records consume framing.
- `server/modules/missions/runtime/agent-spec-framing.ts` — Extracts the last valid stored snapshot, accepts inline closing backticks on a settled JSON tail, reads and writes publication metadata on framing markers, and clears both pending and answered framing at an active commit marker.
- `server/modules/specs/runtime/ticket-store.ts` — Adds the optional ticket recovery key linking a saved spec to its draft message.
- `server/project-router-tickets-drafts.ts` — Validates the stored mission draft and eligibility, records frame and project before the ticket write, and recovers receipts in the original project.
- `server/project-router-tickets-shared.ts` — Applies body repository validation to structured draft requests and defers mission validation to the stored snapshot.
- `server/ticket-repository-scope.test.ts` — Tests mission publication for the saved-frame gate, scope and inline fences, lifecycle and fork eligibility, duplicate submission, original-project recovery, frame consumption and release, and mission-provider refinement after an explicit waiver. Adds the regression for an answer to a pre-commit pending frame and tags request-body repository validation on the shared structured path. The interrupted-write test also covers refusal when an unrelated ticket has taken the reserved number.
