# Tasks

## 1. Draft card header

- [x] 1.1 Show the localized created text with the ticket number in the card header when `createdTicketId` is set, keeping "Spec draft" otherwise
  - Evidence: client/src/features/missions/components/AgentSpecDraftCard.tsx, client/src/features/missions/components/__tests__/agent-spec-draft.test.tsx ([spec:agent-spec-framing/draft-card-header-reflects-draft-or-created-state] asserts heading "Spec draft" before and heading "Spec #42 created" after, no "Spec draft" text)
- [x] 1.2 Render the footer only while the card is not created, so the created message is not duplicated and Create disappears
  - Evidence: client/src/features/missions/components/AgentSpecDraftCard.tsx, client/src/features/missions/components/__tests__/agent-spec-draft.test.tsx ([spec:agent-spec-framing/draft-card-header-reflects-draft-or-created-state] asserts "Spec #42 created" appears once and no Create button)
- [x] 1.3 Keep the Assign/Discard follow-up flow working with the created card
  - Evidence: no source change; existing AgentMessage tests in client/src/features/missions/components/__tests__/agent-spec-draft.test.tsx ([spec:agent-spec-framing/decide-whether-to-assign-a-created-mission-spec] follow-up and discard scenarios using "Spec #42 created")
