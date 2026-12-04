# Design

## Context

`AgentSpecDraftCard` already receives `createdTicketId`. The header picks its label from it, and the footer is gated on `createdTicketId == null && onCreate && !superseded`. Verification in the session found no second card or path with a different appearance inside this card. See proposal.md.

## Goals / Non-Goals

**Goals:**
- One created indicator, in the header, using the existing localized `specDraft.created` key.

## Decisions

- Drive the header label purely from `createdTicketId != null`; the footer renders only for the not-yet-created case. No new props or state.

## Blast radius

- `client/src/features/missions/components/AgentSpecDraftCard.tsx`: header shows created text via `createdTicketId`; footer no longer carries the created message.
- `client/src/features/missions/components/__tests__/agent-spec-draft.test.tsx`: test for the header switch, single "Spec #42 created" occurrence and no Create button.

## Rejected alternatives

None were recorded.

## Non-Goals

- No server, API or locale file changes.
- No change to the Assign/Discard follow-up card.

## Assumptions

- The diff could not be read through git here; the final behaviour was derived from the current source and test files. The component and test are taken as the full change.
- The user messages ("Verificar el flujo del agente", "puedo probar en local?", "Start the app") are verification and run requests with no code change of their own; no intent constraint was superseded by them.
- The `specDraft.created` key exists in the locale files for en, es, de, fr, it, pt, ja and zh (found by search); its exact per-language text was not reviewed.
