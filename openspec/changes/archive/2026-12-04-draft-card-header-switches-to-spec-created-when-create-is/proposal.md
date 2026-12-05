# Proposal

## Why

After pressing Create on a spec draft card in the agent chat, the card gave a contradictory signal: the header kept saying "Spec draft" while a separate "Spec #N created" message sat in the footer. The card looked like a draft and a created spec at once. The Intent session asked to verify the agent flow; the card has no second path with a different look, so the header is the single place that carries the created state.

## What Changes

- `AgentSpecDraftCard` header shows the localized `specDraft.created` text with the ticket number when `createdTicketId` is set, and the localized `specDraft.heading` ("Spec draft") otherwise.
- The footer is rendered only while the card has no created ticket, is not superseded and has an `onCreate` handler; the "Spec #N created" message is no longer in the footer.
- The test `agent-spec-draft.test.tsx` asserts the header switch, that "Spec draft" disappears, that "Spec #42 created" appears exactly once and that Create is gone.
- No locale files changed: the existing `specDraft.created` key is used, so text stays localized.

## Capabilities

### New Capabilities

### Modified Capabilities
- `agent-spec-framing`: adds a requirement on how the draft card header reflects the draft versus created state (complements "Create a mission spec from its draft card").

## Impact

- `client/src/features/missions/components/AgentSpecDraftCard.tsx` (UI only).
- `client/src/features/missions/components/__tests__/agent-spec-draft.test.tsx`.
- No server, API, database or locale changes.
