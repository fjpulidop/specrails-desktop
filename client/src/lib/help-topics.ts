import type { DocsTarget } from './docs-events'

/**
 * Where each in-app "Learn more" hint lands in the user guide. A topic maps to
 * a guide page (`docs/guide/<locale>/<category>/<n>-<slug>.md`) and to a
 * heading carrying an explicit, locale-independent anchor (`## Title {#anchor}`).
 *
 * Adding a topic: add it here, give the target heading its `{#anchor}` in all
 * 8 locales' guide, and add `help.topics.<id>` to `common.json` in all 8
 * locales. `help-topics.test.ts` fails on a dead anchor or a missing name.
 */
export const HELP_TOPICS = {
  themes: { category: 'settings', slug: 'themes', anchor: 'themes' },
  codeExplorer: { category: 'insights', slug: 'code-explorer', anchor: 'code-explorer' },
  integratedTerminal: { category: 'insights', slug: 'the-integrated-terminal', anchor: 'integrated-terminal' },
  aiProviders: { category: 'integrations', slug: 'ai-providers', anchor: 'ai-providers' },
  mcpServer: { category: 'integrations', slug: 'mcp-server', anchor: 'mcp-server' },
  mobileCompanion: { category: 'integrations', slug: 'mobile-companion', anchor: 'mobile-companion' },
  cloudProfiles: { category: 'cloud', slug: 'profiles', anchor: 'cloud-profiles' },
  existingProjects: { category: 'settings', slug: 'existing-projects', anchor: 'existing-projects' },
  updates: { category: 'settings', slug: 'updates', anchor: 'updates' },
  dailyBudget: { category: 'insights', slug: 'spend-and-limits', anchor: 'daily-budget' },
  specsBoard: { category: 'specs', slug: 'specs-and-the-board', anchor: 'specs-backlog' },
  scheduledRails: { category: 'building', slug: 'scheduled-rails', anchor: 'schedule' },
  recentlyDeleted: { category: 'specs', slug: 'specs-and-the-board', anchor: 'recently-deleted' },
  accessibility: { category: 'settings', slug: 'accessibility', anchor: 'accessibility' },
  inbox: { category: 'getting-started', slug: 'the-inbox', anchor: 'inbox' },
  attention: { category: 'getting-started', slug: 'the-inbox', anchor: 'attention' },
  serverRecovery: { category: 'settings', slug: 'server-recovery-and-problem-reports', anchor: 'server-recovery' },
  glossaryMission: { category: 'getting-started', slug: 'glossary', anchor: 'mission' },
  glossarySpec: { category: 'getting-started', slug: 'glossary', anchor: 'spec' },
  glossaryRail: { category: 'getting-started', slug: 'glossary', anchor: 'rail' },
  interfaceLevel: { category: 'getting-started', slug: 'glossary', anchor: 'interface-level' },
} as const satisfies Record<string, DocsTarget & { anchor: string }>

export type HelpTopicId = keyof typeof HELP_TOPICS

export function helpTarget(topic: HelpTopicId): DocsTarget {
  const { category, slug, anchor } = HELP_TOPICS[topic]
  return { category, slug, anchor }
}

/** App settings section → its guide topic (sections without a guide page, or whose own fields carry a hint, are absent). */
export const APP_SETTINGS_HELP = {
  appearance: 'themes',
  effects: 'themes',
  code: 'codeExplorer',
  terminal: 'integratedTerminal',
  notifications: 'attention',
  specrailsAgents: 'aiProviders',
  subscriptionUsage: 'aiProviders',
  mcp: 'mcpServer',
  mobile: 'mobileCompanion',
  profiles: 'cloudProfiles',
  projects: 'existingProjects',
  updates: 'updates',
  about: 'serverRecovery',
} as const satisfies Record<string, HelpTopicId>

