# Tasks

## 1. Publish the saved mission draft

- [x] 1.1 Resolve the saved assistant draft in its pinned project and persist its validated repository selection in a Backlog ticket.
  - Evidence: server/project-router-tickets-drafts.ts, server/modules/missions/runtime/agent-spec-framing.ts, server/ticket-repository-scope.test.ts (asserts stale and mismatched message refusals, saved title and repository order over client overrides, null Explore origin, `todo` status, and a creation broadcast).
- [x] 1.2 Apply the existing framing gate and record consumption before saving the ticket.
  - Evidence: server/project-router-tickets-drafts.ts, server/modules/missions/runtime/agent-spec-framing.ts, server/ticket-repository-scope.test.ts (asserts `intent_incomplete` without writes or a broadcast, persisted answered Intent, and refusal of a later spec without fresh framing). The tagged tests in `server/mcp/tools/specs.test.ts` and `server/modules/missions/runtime/agent-spec-framing.test.ts` cover the tool gate, a disagreeing reply, corrected framing, and frame consumption.
- [x] 1.3 Reuse the saved ticket when Create is repeated or the receipt write fails.
  - Evidence: server/project-router-tickets-drafts.ts, server/modules/specs/runtime/ticket-store.ts, server/ticket-repository-scope.test.ts (asserts concurrent 201 and 200 results with one ticket, and a 200 retry that repairs a failed receipt and broadcasts the existing ticket).
- [x] 1.4 Pass the mission provider and refinement request through the post-save Contract Layer path.
  - Evidence: server/project-router-tickets-drafts.ts, server/ticket-repository-scope.test.ts (asserts the existing refinement path receives the saved spec and the mission provider despite conflicting request preferences).

- [x] 1.5 Preserve the original frame boundary across a receipt failure and release it after a failed ticket write.
  - Evidence: server/project-router-tickets-drafts.ts, server/modules/missions/runtime/agent-spec-framing.ts, server/ticket-repository-scope.test.ts (asserts the durable ticket spends its frame across a restart despite a failed receipt, recovery leaves a later answered frame available, and a failed or interrupted file write leaves the frame available for a revised draft, including when another ticket takes the reserved number).
- [x] 1.6 Bind recovery to the original project after repinning.
  - Evidence: server/project-router-tickets-drafts.ts, server/modules/missions/runtime/agent-spec-framing.ts, server/ticket-repository-scope.test.ts (asserts the new project gets `draft_project_changed` with no ticket or broadcast, the original project recovers its existing ticket after repinning back, and replay cannot replace a missing ticket after its number was allocated).
- [x] 1.7 Validate the saved repository scope for mission creation and keep body validation for structured drafts.
  - Evidence: server/project-router-tickets-shared.ts, server/project-router-tickets-drafts.ts, server/ticket-repository-scope.test.ts (asserts fresh and replayed mission requests ignore invalid body IDs, reject invalid saved scope, and retain valid saved scope in order. Structured from-draft still rejects foreign body scope and preserves validated selections).
- [x] 1.8 Accept a settled draft with closing backticks on its JSON line.
  - Evidence: server/modules/missions/runtime/agent-spec-framing.ts, server/ticket-repository-scope.test.ts (asserts the API publishes the snapshot with or without valid trailing options), client/src/features/missions/components/__tests__/agent-spec-draft.test.tsx (asserts the client shows the draft and enables Create in both cases).
- [x] 1.9 Refuse fresh publication for inherited, busy, archived, and deleted mission drafts.
  - Evidence: server/project-router-tickets-drafts.ts, server/ticket-repository-scope.test.ts (asserts each refusal code and verifies absence of a ticket, receipt, and broadcast).
- [x] 1.10 Link the existing Explore and structured endpoint tests to the shared publication contract.
  - Evidence: server/from-draft.test.ts, client/src/features/specs/components/explore-spec/__tests__/ExploreSpecShell.test.tsx, client/src/features/specs/components/explore-spec/__tests__/ExploreSpecShell.publishDraft.test.tsx (assert insert response and defaults, one-click Explore POST and success callbacks, and existing-draft publication with draft ID and repository scope).

## 2. Show creation and persist the follow-up

- [x] 2.1 Expose Create only on the eligible settled draft and display progress, failures, and the saved spec number.
  - Evidence: client/src/features/missions/components/AgentConversationView.tsx, client/src/features/missions/components/AgentMessage.tsx, client/src/features/missions/components/AgentSpecDraftCard.tsx, client/src/features/missions/components/__tests__/agent-spec-draft.test.tsx (asserts Create eligibility with supplied row flags, streaming suppression, busy state, warning, retry, and created state with persisted intents).
- [x] 2.2 Send the project-scoped mission reference and prevent a second in-flight request.
  - Evidence: client/src/features/missions/components/agent-spec-draft.ts, client/src/features/missions/components/AgentMessage.tsx, client/src/features/missions/lib/agent-api.ts, client/src/features/missions/components/__tests__/agent-spec-draft.test.tsx (asserts one POST while busy, repository IDs and the mission/message reference in its body, and omission of `conversationId`).
- [x] 2.3 Persist the first receipt-backed follow-up decision with message ownership validation.
  - Evidence: server/modules/agents/runtime/agent-store.ts, server/modules/missions/runtime/agent-chat-router.ts, server/agent-message-intent.test.ts (asserts the server rejects an absent or client-supplied receipt, a mismatched conversation, and a mission repinned away from the receipt project, returns the winning decision on conflict, and returns it on reload).
- [x] 2.4 Display the separate follow-up card and reconcile Discard with the saved decision.
  - Evidence: client/src/features/missions/components/AgentSpecCreatedCard.tsx, client/src/features/missions/components/AgentMessage.tsx, client/src/features/missions/lib/agent-api.ts, client/src/features/rails/lib/rail-launch-intents.ts, client/src/features/missions/components/__tests__/agent-spec-draft.test.tsx (asserts the follow-up is hidden outside the creation project and remains dismissed after a conflict and reload while the created spec is still shown). The same suite checks that both decisions are disabled while saving and that a failed Discard can be retried.
- [x] 2.5 Render the existing rail launch card after Assign with the new spec selected and Play available.
  - Evidence: client/src/features/missions/components/AgentMessage.tsx, client/src/features/rails/lib/rail-launch-draft.ts, client/src/features/missions/components/__tests__/agent-spec-draft.test.tsx (asserts the actual card shows the saved spec and enabled Play, with no POST or PUT triggered by Assign).
- [x] 2.6 Supply localized text for Create, its states, and the follow-up controls.
  - Evidence: client/src/locales/de/agent.json, client/src/locales/en/agent.json, client/src/locales/es/agent.json, client/src/locales/fr/agent.json, client/src/locales/it/agent.json, client/src/locales/ja/agent.json, client/src/locales/pt/agent.json, client/src/locales/zh/agent.json, client/src/features/missions/components/__tests__/agent-spec-draft.test.tsx (asserts English labels and warning text; no locale-specific test evidence for the other translations).

- [x] 2.7 Gate Assign and the derived rail card on the mission rail-card setting while keeping Create available.
  - Evidence: client/src/features/missions/components/AgentConversationView.tsx, client/src/features/missions/components/AgentMessage.tsx, client/src/features/missions/lib/agent-api.ts, server/modules/missions/runtime/agent-chat-router.ts, server/agent-message-intent.test.ts (asserts 403 on Assign, false on both the mission creation and reload responses, and an intact receipt), client/src/features/missions/components/__tests__/agent-spec-draft.test.tsx (asserts Create succeeds and Assign and Play are unavailable when disabled).
- [x] 2.8 Exercise draft eligibility through the mission transcript across user replies and live turns.
  - Evidence: client/src/features/missions/components/AgentConversationView.tsx, client/src/features/missions/components/__tests__/streaming-store-regressions.test.tsx (asserts a user reply preserves Create on the latest assistant draft, streaming suspends it, and a new settled assistant draft takes over eligibility).

## 3. Guide the operator and document the card flow

- [x] 3.1 Point the operator to card Create and keep the tool write for explicit chat requests.
  - Evidence: server/modules/missions/runtime/agent-operator-prompt.ts, server/mcp/guide.ts, server/modules/missions/runtime/agent-operator-prompt.test.ts (asserts core and guide wording for card Create across both guide path descriptions, Assign and Play, explicit chat persistence without `conversationId` or `draftTicketId` in the guide, and the Contract Layer default and opt-out).
- [x] 3.2 Document the mission creation and rail handoff and index the new follow-up card.
  - Evidence: docs/internals/mission-rail-cards.md, docs/internals/source-map.md, server/modules/missions/README.md (no automated test evidence for the documentation changes).
