# terminals

The project terminals: the bottom panel ([BottomPanel](components/terminal/BottomPanel.tsx)) with its sidebar, top
bar, search, shell-integration marks (prompt gutter, command timing) and the AI CLI launch menu, all backed by
[TerminalsContext](context/TerminalsContext.tsx). PTYs live on the server
([server/modules/terminals](../../../../server/modules/terminals/README.md)): `/api/projects/<id>/terminals` and the
`/ws/terminal/<sessionId>` socket.

<!-- audit-client-features:begin (generated: public subpaths and feature dependencies; edit outside this block) -->
## Public subpaths

These are the explicit entry points consumed by application composition or other
features. Keep imports focused on a subpath so importing a model does not eagerly
load every UI component. Changes to this surface require updating the boundary manifest.

- [components/terminal/BottomPanel.tsx](components/terminal/BottomPanel.tsx)
- [components/terminal/PanelChevronButton.tsx](components/terminal/PanelChevronButton.tsx)
- [components/terminal/TerminalViewport.tsx](components/terminal/TerminalViewport.tsx)
- [context/TerminalsContext.tsx](context/TerminalsContext.tsx)

## Feature dependencies

- [providers](../providers/README.md)
- [settings](../settings/README.md)

Dependencies record existing collaboration; they do not claim every feature is
independent or that this is a hexagonal frontend. Pure models should not gain
React, network or native-shell dependencies. Bind effects in hooks and adapters.
<!-- audit-client-features:end -->

## Rules

- **xterm instances are never disposed** until their session is killed. They live in a ref map; each container node
  sits in a hidden host and [TerminalViewport](components/terminal/TerminalViewport.tsx) reparents the active one into
  the panel and back. Never unmount xterm to hide a terminal.
- **The server is the truth**: switching project re-reads `GET /terminals` and reconciles local handles against it.
- **A terminal may be shared by the commands of a mission** (`create(…, { conversationId, shared, run })`), and then it stays
  when one of them ends. [FollowedRun](lib/followed-run.ts) reads the output of each from the rows of the real terminal, with
  its colours and progress bars resolved: the socket's `command` frames, applied in their place among the bytes (`whenRead`),
  say between which rows. A command with a terminal of its own reads all of it, and ends with it.
- Inside a mission the terminal is a tab of its column ([MissionTerminalTabs](../missions/components/MissionTerminalTabs.tsx)); the bottom panel and its status-bar toggle remain only where no mission is open ([terminal-placement](../../lib/terminal-placement.ts)).
- Panel visibility and height are per project in `localStorage`.
- xterm and its addons load on demand ([xterm-runtime](lib/xterm-runtime.ts)); the app shell never ships them.
- A finished command notifies only while the window is unfocused, debounced
  ([terminal-notifications](lib/terminal-notifications.ts)). Search colours come from the active theme's palette,
  normalised to `#rrggbb` ([search-decorations](lib/search-decorations.ts)).

Run the adjacent tests with `npm run test --prefix client -- src/features/terminals`.
For moves, update imports and mocks together, then run client coverage and typecheck.
Validate navigation with `node scripts/audit-client-features.mjs --check`.
