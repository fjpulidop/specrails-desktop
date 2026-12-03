## Why

The intent card (problem, outcome, open questions, readings) was written in English because the intent becomes spec content: it is stored on the spec and committed as `intent.md`. In a Spanish app, the person reads half the mission in Spanish and the card they must answer in English.

## What Changes

- **The app language reaches every mission turn.**
  - From the app, every send carries its UI language. From MCP, the session language. Otherwise the app's `ui_language`.
  - The turn tells the agent `App language: Spanish (es)`.
- **The card is written in that language.** The agent writes the intent-draft card in the app language: title, problem, outcome, lists, open questions and readings. Prose follows the person; spec content stays English.
- **A settled card carries an English copy.** A settled card (`ready: true`) in another language also carries `english`, the same title and intent in English. It is written once, when the intent settles.
- **Everything persisted keeps the English copy.**
  - Delegate: `commit_draft` attaches it to the spec.
  - Explore: from the card or from MCP `card_decide explore`, the Intent's placeholder spec, its brief and `intent.md` use it.
  - The mission's card keeps the person's language, and so does the Explore confirmation.

## Capabilities

### New Capabilities

- `intent-card-language`: intent cards in the app language, an English intent on specs.

### Modified Capabilities

None.

## Impact

- Server:
  - `parseIntentDraft` / `specIntentOf` (`specs/domain/intent.ts`, with its byte-identical client copy);
  - `agent-spec-framing.ts`;
  - the turn note in `agent-chat-manager.ts` and the send route;
  - the MCP v2 mission send and Explore;
  - the operator core line and the `intent-and-framing` guide topic.
- Client:
  - `sendAgentMessage` sends the UI language;
  - the intent card and Explore pass the English copy to the Intent start.
- Tests. No migration.
