# Proposal

## Why

Saving a finished mission spec and preparing a rail each required a separate chat turn. The draft already shows what will be saved, so the mission can offer those decisions directly on the cards.

## What Changes

- Add one-click Create at the right edge of the latest eligible mission draft’s footer, with progress, retry feedback, an incomplete-Intent warning, and a persisted created state with the spec number.
- Reuse the from-draft endpoint to publish the saved assistant draft to Backlog. Validate its repository scope and existing framing gate on the server. Publishing closes both answered and pending framing from before that commit. Recover interrupted publication in the original project by checking the originating message on the ticket. Explore keeps its existing one-click flow through the same endpoint.
- With mission rail cards enabled, show a compact right-aligned Assign and Discard card and persist the choice on the message. Assign opens the existing rail launch card with the new spec and its repository scope selected. Play confirms launch.
- Direct the embedded operator to carry agreed repository IDs into each draft revision and use card Create when ready. Keep the tool commit for explicit chat requests. Guide external MCP agents to offer Create spec or Keep editing in text and, after saving, Assign or Discard. Keep launch confirmation separate.

## Capabilities

### New Capabilities

### Modified Capabilities

- `agent-spec-framing` covers direct mission draft creation, reuse and consumption of the framing gate, the post-creation rail choice, and embedded and external operator guidance.
- `explore-spec` covers the shared commit endpoint’s two request forms and preservation of the Explore publishing path.

## Impact

The change touches the mission transcript and localized card copy, desktop message intents, project ticket creation and broadcast, rail launch configuration, the embedded operator prompt, and both external MCP guides. The creation receipt uses the existing message intent column, and the project ticket stores its source draft message ID for recovery.
