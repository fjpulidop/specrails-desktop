const NAMES: Readonly<Record<string, string>> = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini', kimi: 'Kimi', opencode: 'OpenCode' }

/** A provider as the app calls it; one that the app has no name for, by its id. */
export const providerName = (id: string): string => NAMES[id] ?? id
