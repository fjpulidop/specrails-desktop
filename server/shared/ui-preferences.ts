/** What the theme and the language of the app may be. Kept apart from the client's own lists so no client code enters the server bundle. */

/** Mirror of THEME_IDS in `client/src/features/settings/lib/themes.ts`. */
export const THEME_ID_ALLOWLIST: ReadonlySet<string> = new Set(['system', 'graphite', 'graphite-light', 'dracula', 'aurora-light', 'obsidian-dark', 'code-rain', 'specrails', 'galaxy'])
/** Mirror of LANGUAGE_IDS in `client/src/lib/i18n.ts`. */
export const LANGUAGE_ID_ALLOWLIST: ReadonlySet<string> = new Set(['en', 'es', 'fr', 'de', 'pt', 'it', 'zh', 'ja'])
