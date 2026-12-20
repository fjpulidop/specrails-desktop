// The operator guide: the in-app agent's detailed manual, split into topics
// (./operator-guide/*.ts). In-app sessions read a topic with
// `specrails_system(help, topic)`, which serves these topics to a first-party
// agent and the shorter v2 guide (./v2/guide.ts) to external clients. The
// mission agent always loads only its compact core
// (server/modules/missions/runtime/agent-operator-prompt.ts, whose topic index
// is rendered from GUIDE_TOPICS) and reads topics on demand; where a topic and
// the core disagree, the core wins. Intentionally English (the LLM consumes it).
//
// Keep it BYTE-STABLE (no timestamps, no live data, no flags): the operator
// core embeds the index.

import { TOPIC_PLATFORM_MODEL, TOPIC_MCP_CONVENTIONS, TOPIC_LIVE_USER_UPDATES, TOPIC_PERMISSIONS_AND_CONFIRMATIONS } from './operator-guide/core'
import { TOPIC_INTENT_AND_FRAMING, TOPIC_SPECS_AND_DRAFTS, TOPIC_EXPLORE_OR_DELEGATE, TOPIC_RAIL_LAUNCH_CARDS, TOPIC_CHAINS, TOPIC_DELIVERING, TOPIC_FAILURE_DIAGNOSIS_AND_RECOVERY } from './operator-guide/specs'
import { TOPIC_BACKGROUND_PROCESSES_AND_APPS, TOPIC_MOBILE_APPS, TOPIC_WORKSPACE_SETUP, TOPIC_SPEND_AND_LIMITS, TOPIC_INTEGRATIONS_JIRA, TOPIC_SETTINGS_AND_PROVIDERS, TOPIC_SETUP_AND_PROJECTS, TOPIC_SUPPORT_AND_CORE } from './operator-guide/operations'

interface GuideTopic {
  /** Stable id passed as `specrails_system(help, topic)`. */
  id: string
  title: string
  /** One line: when to read it (rendered in both indexes). */
  when: string
  body: () => string
}

const topic = (id: string, title: string, when: string, text: string): GuideTopic => ({ id, title, when, body: () => text })

export const GUIDE_TOPICS: readonly GuideTopic[] = [
  topic('platform-model', 'Platform model', 'projects, repositories, Intents, Specs and their states, rails, chains, missions', TOPIC_PLATFORM_MODEL),
  topic('mcp-conventions', 'MCP conventions', 'refs, results and errors, orientation, waiting, code and Git reads', TOPIC_MCP_CONVENTIONS),
  topic('live-user-updates', 'Live user updates', 'messages that arrive mid-turn and how to acknowledge them', TOPIC_LIVE_USER_UPDATES),
  topic('permissions-and-confirmations', 'Permissions and confirmations', 'live or alone, what needs a yes, what only the person does', TOPIC_PERMISSIONS_AND_CONFIRMATIONS),
  topic('intent-and-framing', 'Defining an Intent', 'BEFORE defining work: the Intent, criteria, the fresh reader, steps of a plan', TOPIC_INTENT_AND_FRAMING),
  topic('specs-and-drafts', 'Specs on the board', 'reading Specs, older cards, what only the person changes', TOPIC_SPECS_AND_DRAFTS),
  topic('explore-or-delegate', 'Building: live or alone', 'how a saved Spec is built, with the person or alone', TOPIC_EXPLORE_OR_DELEGATE),
  topic('rail-launch-cards', 'A Spec built alone on a rail', 'a rail: launching it, its rules, the supervisor, the list of rails', TOPIC_RAIL_LAUNCH_CARDS),
  topic('chains', 'Chains of Specs', 'several Specs built in order on one branch and one pull request', TOPIC_CHAINS),
  topic('delivering', 'Proofs, verification and delivery', 'WHILE building: decide, amend, prove, verify, the deliver gate and its review', TOPIC_DELIVERING),
  topic('failure-diagnosis-and-recovery', 'When a Spec stops or something fails', 'a stopped Spec, a failed verification, a refused delivery, a failure of Specrails', TOPIC_FAILURE_DIAGNOSIS_AND_RECOVERY),
  topic('background-processes-and-apps', 'Background processes and apps', 'dev servers, watchers, app URLs', TOPIC_BACKGROUND_PROCESSES_AND_APPS),
  topic('mobile-apps', 'Mobile apps', 'an iOS or Android app: its tests', TOPIC_MOBILE_APPS),
  topic('workspace-setup', 'Workspace setup', 'BEFORE a workspace-plan: finding repositories, new or extended projects', TOPIC_WORKSPACE_SETUP),
  topic('spend-and-limits', 'Spend and limits', 'spend, subscription usage, quotas, spend limits', TOPIC_SPEND_AND_LIMITS),
  topic('integrations-jira', 'Jira and plugins', 'Jira and plugins', TOPIC_INTEGRATIONS_JIRA),
  topic('settings-and-providers', 'Providers and settings', 'providers, app and project settings, verification commands, rule defaults', TOPIC_SETTINGS_AND_PROVIDERS),
  topic('setup-and-projects', 'Setup and projects', 'adding, cloning or creating a project, its repositories', TOPIC_SETUP_AND_PROJECTS),
  topic('support-and-core', 'Support', 'support questions, health, updates, problem reports', TOPIC_SUPPORT_AND_CORE),
]

/** Normalise a requested topic id (`Rail_launch Cards` → `rail-launch-cards`). */
export function normalizeGuideTopicId(value: string): string {
  return value.trim().toLowerCase().replace(/[\s_]+/g, '-')
}

/** The topic with this id (normalised), or null. */
export function findGuideTopic(id: string): GuideTopic | null {
  const wanted = normalizeGuideTopicId(id)
  return GUIDE_TOPICS.find((entry) => entry.id === wanted) ?? null
}

/** One line per topic: `- \`id\` — when`. Rendered into the operator core's index. */
export function guideTopicIndexLines(): string {
  return GUIDE_TOPICS.map((entry) => `- \`${entry.id}\` — ${entry.when}`).join('\n')
}
