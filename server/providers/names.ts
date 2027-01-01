const NAMES: Record<string, string> = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini', kimi: 'Kimi', opencode: 'OpenCode' }
/** An agent by the short name that the app gives it, and not by the one of its program (`displayName`). */
export const providerName = (id: string): string => NAMES[id] ?? id
