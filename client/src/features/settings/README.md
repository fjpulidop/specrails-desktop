# settings

App and project settings: the app Settings dialog ([GlobalSettingsPage](pages/GlobalSettingsPage.tsx),
sections in `APP_SETTINGS_SECTIONS`, `lib/app-settings-events.ts`), the project settings dialog
([SettingsPage](pages/SettingsPage.tsx), sections in
[project-settings-section-ids](lib/project-settings-section-ids.ts)), their section components, and
the theme and language contexts ([ThemeContext](context/ThemeContext.tsx),
[LanguageContext](context/LanguageContext.tsx)).

<!-- audit-client-features:begin (generated: public subpaths and feature dependencies; edit outside this block) -->
## Public subpaths

These are the explicit entry points consumed by application composition or other
features. Keep imports focused on a subpath so importing a model does not eagerly
load every UI component. Changes to this surface require updating the boundary manifest.

- [components/SettingsCard.tsx](components/SettingsCard.tsx)
- [components/theme-effects/Starfield.tsx](components/theme-effects/Starfield.tsx)
- [components/theme-effects/ThemeEffectLayer.tsx](components/theme-effects/ThemeEffectLayer.tsx)
- [context/LanguageContext.tsx](context/LanguageContext.tsx)
- [context/ThemeContext.tsx](context/ThemeContext.tsx)
- [lib/effects-prefs.ts](lib/effects-prefs.ts)
- [lib/paired-phones.ts](lib/paired-phones.ts)
- [lib/project-settings-section-ids.ts](lib/project-settings-section-ids.ts)
- [lib/settings-registry.ts](lib/settings-registry.ts)
- [lib/terminal-settings-events.ts](lib/terminal-settings-events.ts)
- [lib/terminal-settings-types.ts](lib/terminal-settings-types.ts)
- [lib/theme-palette.ts](lib/theme-palette.ts)
- [lib/themes.ts](lib/themes.ts)
- [pages/GlobalSettingsPage.tsx](pages/GlobalSettingsPage.tsx)
- [pages/SettingsPage.tsx](pages/SettingsPage.tsx)

## Feature dependencies

- [cloud-profiles](../cloud-profiles/README.md)
- [diagnostics](../diagnostics/README.md)
- [integrations](../integrations/README.md)
- [missions](../missions/README.md)
- [projects](../projects/README.md)
- [providers](../providers/README.md)
- [specs](../specs/README.md)
- [subscription-usage](../subscription-usage/README.md)
- [user-environment](../user-environment/README.md)

Dependencies record existing collaboration; they do not claim every feature is
independent or that this is a hexagonal frontend. Pure models should not gain
React, network or native-shell dependencies. Bind effects in hooks and adapters.
<!-- audit-client-features:end -->

## Opening a setting

Entry points call `openAppSettings(section, settingId)` or
`openProjectSettings(section, settingId, projectId)`; the shell opens the dialog over the current
view, which stays mounted beneath it. `ProjectSettingsDialog` presents the same sections in the
native surface and the web modal; its body owns vertical scrolling and contains overscroll.

## Settings registry

[settings-registry](lib/settings-registry.ts) lists every settings block ⌘K can open (scope, section,
id). Each id is also the block's `data-setting-id` anchor ([SettingAnchor](components/SettingAnchor.tsx))
and the `palette.settings.entries.<id>` i18n key in all 8 locales. A test fails on a registry id with
no anchor or an anchor with no entry; add both together. A pane whose settings travel with a cloud
profile takes `LiveSettingAnchor` with the keys it shows, which reads it again when they change on
another computer. The project section ids are kept apart from
[project-settings-sections](components/project-settings-sections.tsx) so the palette can list them
without loading the panes; a test pins the two lists together.

Run the adjacent tests with `npm run test --prefix client -- src/features/settings`.
For moves, update imports and mocks together, then run client coverage and typecheck.
Validate navigation with `node scripts/audit-client-features.mjs --check`.
