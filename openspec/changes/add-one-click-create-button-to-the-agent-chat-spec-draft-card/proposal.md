# Proposal

## Why

Once a mission draft is ready, saving it and setting up a rail each require another chat turn. The draft card already shows the spec the user is about to save, so the user can make those decisions directly in the conversation.

## What Changes

- Add one-click Create to the latest eligible mission spec draft, with progress, retry feedback, an incomplete-Intent warning, and a persistent spec number.
- Reuse the project’s from-draft endpoint. For mission requests it verifies the saved assistant draft and its repository scope, applies the existing framing gate, and recovers a saved Backlog ticket in its original project even if the message receipt failed. Explore continues to publish through its existing Create Spec flow.
- When mission rail cards are enabled, offer Assign and Discard after creation. Persist the choice on the message. Assign opens the existing rail launch card with the new spec and its repository scope selected. Play confirms launch.
- Direct the operator agent to Create on the card. Keep the tool commit available when the user explicitly asks in chat to save.

## Capabilities

### New Capabilities

### Modified Capabilities

- `agent-spec-framing` covers direct mission draft creation, reuse and consumption of the framing gate, operator guidance, and the post-creation rail choice.
- `explore-spec` covers the shared commit endpoint’s two request forms and preservation of the Explore publishing path.

## Impact

Mission transcript cards, localized UI strings, per-message intents, project ticket creation and broadcast, the rail launch card, and the operator prompt and MCP guide are affected. The receipt uses the existing message intent column. A system marker records the publication project and consumes the frame before the ticket write. The ticket store carries a recovery key.
