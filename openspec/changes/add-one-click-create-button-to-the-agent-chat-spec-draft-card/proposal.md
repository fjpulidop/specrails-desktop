# Proposal

## Why

Once a mission draft is ready, saving it and setting up a rail each require another chat turn. The draft already shows what will be saved, so the user can make those decisions directly on the cards.

## What Changes

- Add one-click Create at the right edge of the latest eligible mission draft’s footer. Show progress, retry feedback, an incomplete-Intent warning, or the saved spec number.
- Reuse the project’s from-draft endpoint. For mission requests it verifies the saved assistant draft and its repository scope, applies the existing framing gate, and recovers a saved Backlog ticket in its original project by checking the originating message. Explore continues to publish through its existing one-click Create Spec flow.
- When mission rail cards are enabled, show a separate compact, right-aligned Assign and Discard card and persist the choice on the message. Assign opens the existing rail launch card with the new spec and its repository scope selected. Play confirms launch.
- Direct the operator agent to Create on the card. Keep the tool commit available when the user explicitly asks in chat to save.
- In external MCP clients, guide the agent to offer Create spec and Keep editing in text, then offer Assign or Discard after saving. Require separate confirmation before launching the proposed rail.

## Capabilities

### New Capabilities

### Modified Capabilities

- `agent-spec-framing` covers direct mission draft creation, reuse and consumption of the framing gate, operator guidance, and the post-creation rail choice.
- `explore-spec` covers the shared commit endpoint’s two request forms and preservation of the Explore publishing path.

## Impact

The change touches the mission transcript and localized card copy, desktop message intents, project ticket creation and broadcast, rail launch configuration, and the operator prompt and MCP guide. The creation receipt uses the existing message intent column, and the project ticket stores its source draft message ID for recovery.
