# plugins

The Plugins manager ([PluginsPage](pages/PluginsPage.tsx)): one catalog of app-wide plugins (Tapflow, Headroom AI)
and per-project ones (Jira, Serena), their install, configure and on/off actions. Tapflow's panel
([TapflowPanel](components/TapflowPanel.tsx)) talks to `/api/global-plugins/tapflow` and follows the
`plugin.tapflow_status` broadcast; its server side is [server/modules/tapflow](../../../../server/modules/tapflow/README.md).
The Jira wizard and card come from [integrations](../integrations/README.md).

<!-- audit-client-features:begin (generated: public subpaths and feature dependencies; edit outside this block) -->
## Public subpaths

These are the explicit entry points consumed by application composition or other
features. Keep imports focused on a subpath so importing a model does not eagerly
load every UI component. Changes to this surface require updating the boundary manifest.

- [lib/plugin-windows.ts](lib/plugin-windows.ts)
- [pages/PluginsPage.tsx](pages/PluginsPage.tsx)

## Feature dependencies

- [integrations](../integrations/README.md)
- [providers](../providers/README.md)

Dependencies record existing collaboration; they do not claim every feature is
independent or that this is a hexagonal frontend. Pure models should not gain
React, network or native-shell dependencies. Bind effects in hooks and adapters.
<!-- audit-client-features:end -->

## Rules

- The manager opens in its own window ([plugin-windows](lib/plugin-windows.ts)): the host command `plugin_window_open`
  in the desktop app, a `?pluginsWindow=1` popup in a browser. Reopening focuses the open window without resetting its
  forms.
- Tapflow's installer runs in an app-scope terminal (`TAPFLOW_TERMINAL_SCOPE`, `__app__`) that the server opened; the
  panel attaches to it rather than starting its own.

Run the adjacent tests with `npm run test --prefix client -- src/features/plugins`.
For moves, update imports and mocks together, then run client coverage and typecheck.
Validate navigation with `node scripts/audit-client-features.mjs --check`.
