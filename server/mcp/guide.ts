// The operator guide: the in-app agent's detailed manual, split into topics
// (./operator-guide/*.ts) and written for the v2 tools. In-app sessions read a
// topic with `specrails_system(help, topic)`, which serves these topics to a
// first-party agent and the shorter v2 guide (./v2/guide.ts) to external
// clients. The mission agent always loads only its compact core
// (server/modules/missions/runtime/agent-operator-prompt.ts, whose topic index
// is rendered from GUIDE_TOPICS) and reads topics on demand. The v1 escape
// hatch (`specrails_guide`, the `specrails://guide` resource) serves the same
// text. Intentionally English (the LLM consumes it).
//
// Keep it BYTE-STABLE (no timestamps / live data): MCP clients cache resources
// and the operator core embeds the index. Only the rail-launch-cards topic
// depends on a feature flag, evaluated when the topic is read.

import { isMissionRailCardsEnabled } from '../feature-flags'
import { RAIL_LAUNCH_CARD_SECTION, RAIL_LAUNCH_CARDS_OFF, FLOW_OFFER_SECTION, TOPIC_PLATFORM_MODEL, TOPIC_MCP_CONVENTIONS, TOPIC_LIVE_USER_UPDATES, TOPIC_PERMISSIONS_AND_CONFIRMATIONS } from './operator-guide/core'
import { TOPIC_SUPPORT_AND_CORE, TOPIC_FAILURE_DIAGNOSIS_AND_RECOVERY, TOPIC_GIT_AND_LOCAL_DELIVERY, TOPIC_INTENT_AND_FRAMING, TOPIC_SPECS_AND_DRAFTS, TOPIC_CONTRACT_REFINE, TOPIC_SMASH_AND_EPICS, TOPIC_ADDENDA } from './operator-guide/specs'
import { TOPIC_RAILS_AND_LAUNCH, TOPIC_PR_DECISIONS_AND_CI, TOPIC_BACKGROUND_PROCESSES_AND_APPS, TOPIC_LOOPS, TOPIC_BUDGETS_AND_SPEND, TOPIC_INTEGRATIONS_JIRA, TOPIC_SETTINGS_AND_PROVIDERS, TOPIC_SETUP_AND_PROJECTS, TOPIC_MOBILE_APPS, TOPIC_WORKSPACE_SETUP } from './operator-guide/delivery'

export { RAIL_LAUNCH_CARD_SECTION, FLOW_OFFER_SECTION, TOPIC_WORKSPACE_SETUP }

export interface GuideTopic {
  /** Stable id passed as `specrails_system(help, topic)`. */
  id: string
  title: string
  /** One line: when to read it (rendered in both indexes). */
  when: string
  body: () => string
}

// ─── Rail launch cards (mission-rail-cards) ──────────────────────────────────
// Served while the feature is on (default): it changes the launch VERB —
// propose = emit a card the user configures and plays; launch directly only on
// an explicit "launch now".

// ─── Explore or Delegate (flow-mode) ─────────────────────────────────────────
// The offer is a card (```flow-offer); the app decides whether Intent can run,
// so the agent offers it only when the user turn says `Intent: offerable`.

export const GUIDE_TOPICS: readonly GuideTopic[] = [
  { id: "platform-model", title: "Platform model", when: "projects, repositories, workspaces, spec statuses, rails, jobs", body: () => TOPIC_PLATFORM_MODEL },
  { id: "mcp-conventions", title: "MCP conventions", when: "results, errors, discovery, waiting, code and context reads", body: () => TOPIC_MCP_CONVENTIONS },
  { id: "live-user-updates", title: "Live user updates", when: "full mid-turn update and acknowledgement protocol", body: () => TOPIC_LIVE_USER_UPDATES },
  { id: "permissions-and-confirmations", title: "Permissions and confirmations", when: "action tiers, the ladder vs external-client tiers", body: () => TOPIC_PERMISSIONS_AND_CONFIRMATIONS },
  { id: "support-and-core", title: "Support and specrails-core", when: "support questions, missing agents/skills/commands, Core updates", body: () => TOPIC_SUPPORT_AND_CORE },
  { id: "failure-diagnosis-and-recovery", title: "Failure diagnosis and recovery", when: "a run failed or stopped: diagnosis, Resume vs Relaunch, scoped repairs", body: () => TOPIC_FAILURE_DIAGNOSIS_AND_RECOVERY },
  { id: "git-and-local-delivery", title: "Git and local delivery", when: "git/GitHub questions, worktrees, Checkout, Integrate locally", body: () => TOPIC_GIT_AND_LOCAL_DELIVERY },
  { id: "intent-and-framing", title: "Intent and framing", when: "BEFORE your first intent-draft: block, interview, #noframe, the gate", body: () => TOPIC_INTENT_AND_FRAMING },
  { id: "specs-and-drafts", title: "Specs and drafts", when: "creating or refining a spec: grounding, spec-draft card, persisting", body: () => TOPIC_SPECS_AND_DRAFTS },
  { id: "contract-refine", title: "Contract Refine", when: "the Contract Layer enrichment", body: () => TOPIC_CONTRACT_REFINE },
  { id: "smash-and-epics", title: "SMASH and epics", when: "splitting a big spec (SMASH), epics", body: () => TOPIC_SMASH_AND_EPICS },
  { id: "addenda", title: "Spec addenda", when: "iterating on an existing spec with addenda", body: () => TOPIC_ADDENDA },
  { id: "rails-and-launch", title: "Rails and launch", when: "configuring and launching rails, isolation, results, refusals", body: () => TOPIC_RAILS_AND_LAUNCH },
  { id: "rail-launch-cards", title: "Rail launch cards", when: "BEFORE proposing a launch: the rail-launch card, run-failure briefings", body: () => `# Rail launch cards\n${isMissionRailCardsEnabled() ? RAIL_LAUNCH_CARD_SECTION : RAIL_LAUNCH_CARDS_OFF}` },
  { id: "pr-decisions-and-ci", title: "PR decisions and CI", when: "PR continuation, named PRs, revisions, review comments, Fix PR CI", body: () => TOPIC_PR_DECISIONS_AND_CI },
  { id: "background-processes-and-apps", title: "Background processes and apps", when: "dev servers, watchers, apps, network URLs", body: () => TOPIC_BACKGROUND_PROCESSES_AND_APPS },
  { id: "mobile-apps", title: "Mobile apps and app flows", when: "iOS/Android app on a device, its tests, log and crashes; app flows", body: () => TOPIC_MOBILE_APPS },
  { id: "loops", title: "Loops", when: "saved loop workflows, built-ins, turn limits", body: () => TOPIC_LOOPS },
  { id: "budgets-and-spend", title: "Budgets and spend", when: "spend, analytics, budgets and caps", body: () => TOPIC_BUDGETS_AND_SPEND },
  { id: "integrations-jira", title: "Jira and plugins", when: "Jira and plugins", body: () => TOPIC_INTEGRATIONS_JIRA },
  { id: "settings-and-providers", title: "Providers, profiles and settings", when: "providers, profiles, gated surfaces, cost authority", body: () => TOPIC_SETTINGS_AND_PROVIDERS },
  { id: "setup-and-projects", title: "Setup and projects", when: "adding a project, quick setup", body: () => TOPIC_SETUP_AND_PROJECTS },
  { id: "workspace-setup", title: "Workspace setup", when: "BEFORE a workspace-plan: finding repositories, new or extended projects", body: () => TOPIC_WORKSPACE_SETUP },
  { id: "explore-or-delegate", title: "Explore or Delegate", when: "implementing an EXISTING spec when Intent is offerable (flow-offer)", body: () => `# Explore or Delegate\n${FLOW_OFFER_SECTION}` },
]

/** Every topic id, in index order. */
export const GUIDE_TOPIC_IDS: readonly string[] = GUIDE_TOPICS.map((topic) => topic.id)

/** Normalise a requested topic id (`Rails_and Launch` → `rails-and-launch`). */
export function normalizeGuideTopicId(value: string): string {
  return value.trim().toLowerCase().replace(/[\s_]+/g, '-')
}

/** The topic with this id (normalised), or null. */
export function findGuideTopic(id: string): GuideTopic | null {
  const wanted = normalizeGuideTopicId(id)
  return GUIDE_TOPICS.find((topic) => topic.id === wanted) ?? null
}

/** One line per topic: `- \`id\` — when`. Shared by both indexes. */
export function guideTopicIndexLines(): string {
  return GUIDE_TOPICS.map((topic) => `- \`${topic.id}\` — ${topic.when}`).join('\n')
}

/** The operator guide's index (the v1 `specrails_guide` without a topic). */
export function guideIndex(): string {
  return `# Specrails Desktop — Agent Guide (topic index)

Specrails is a local dashboard + pipeline runner that manages software projects
(shared backlogs with one or more repository members) and drives AI coding
agents (Claude Code, Codex, Gemini, Kimi Code) to implement specs. Read a topic
with \`specrails_system(action: 'help', topic: '<id>')\`. Start with
\`platform-model\`, \`mcp-conventions\` and \`permissions-and-confirmations\`
(Permissions differ between external clients and the in-app agent). Topics
written for the in-app agent say so; the rules apply to both unless noted.

${guideTopicIndexLines()}
`
}

/** The complete guide (index + every topic), served as `specrails://guide`. */
export function fullGuide(): string {
  return [guideIndex(), ...GUIDE_TOPICS.map((topic) => topic.body())].join('\n---\n\n')
}
