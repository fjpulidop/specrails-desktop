import type { ComponentType } from 'react'
import { SlidersHorizontal, Wallet, Activity, TerminalSquare, KeyRound, GitBranch, Bot, Network, ShieldCheck, Trash2, ScrollText, type LucideIcon } from 'lucide-react'
import { useDesktop } from '../../../hooks/useDesktop'
import { LiveSettingAnchor } from './SettingAnchor'
import { ProjectSubagentsSection } from './SubagentsSettingsSection'
import { ProjectSessionRenewalSection } from './SessionRenewalSettingsSection'
import { ProjectAgentInstructionsSection } from './ProjectAgentInstructionsSection'
import { TerminalSettingsSection } from './TerminalSettingsSection'
import { RecentlyDeletedSection } from './RecentlyDeletedSection'
import { ProjectRepositoriesSection } from './ProjectRepositoriesSection'
import { AgentRuntimeSettingsSection } from './AgentRuntimeSettingsSection'
import { ProjectAgentEnvModeSection } from './AgentEnvModeSection'
import { ProjectExecutionSlotsSection } from './ExecutionSlotsSettingsSection'
import { ProjectEnvFilesSection } from './EnvFilesSection'
import { ProjectRulesSection } from './ProjectRulesSection'
import { ProjectSpecRulesSection } from '../../specs/components/spec-panel/ProjectSpecRulesSection'
import {
  ProjectIntegrationBranchSection,
  ProjectBudgetSection,
  ProjectAgentAuditSection,
  ProjectWorktreeEnvSection,
} from './ProjectSettingsSections'

function ProjectTerminalSection() {
  return <TerminalSettingsSection mode="project" />
}

interface ProjectSettingsSection {
  id: string
  icon: LucideIcon
  /** settings-namespace key for the nav label. */
  labelKey: string
  /** Section bodies rendered in order inside the pane. */
  panes: readonly ComponentType[]
}

/**
 * Single source of truth for project settings. The project settings modal (both UI
 * modes) renders every pane in this order on one page, with a sticky section
 * index beside it (a select below 900px). Adding a section here adds it to
 * the page and to that index.
 */
export const PROJECT_SETTINGS_SECTIONS = [
  { id: 'general', icon: SlidersHorizontal, labelKey: 'projectDialog.nav.general', panes: [ProjectRepositoriesSection] },
  { id: 'agentInstructions', icon: ScrollText, labelKey: 'projectDialog.nav.agentInstructions', panes: [ProjectAgentInstructionsSection] },
  { id: 'agentRuntime', icon: Bot, labelKey: 'projectDialog.nav.agentRuntime', panes: [AgentRuntimeSettingsSection] },
  { id: 'subagents', icon: Network, labelKey: 'projectDialog.nav.subagents', panes: [ProjectSubagentsSection, ProjectSessionRenewalSection] },
  { id: 'branch', icon: GitBranch, labelKey: 'projectDialog.nav.branch', panes: [ProjectIntegrationBranchSection] },
  { id: 'environment', icon: KeyRound, labelKey: 'projectDialog.nav.environment', panes: [ProjectWorktreeEnvSection, ProjectEnvFilesSection, ProjectAgentEnvModeSection, ProjectExecutionSlotsSection] },
  { id: 'budget', icon: Wallet, labelKey: 'projectDialog.nav.budget', panes: [ProjectBudgetSection] },
  { id: 'audit', icon: Activity, labelKey: 'projectDialog.nav.audit', panes: [ProjectAgentAuditSection] },
  { id: 'rules', icon: ShieldCheck, labelKey: 'projectDialog.nav.rules', panes: [ProjectSpecRulesSection, ProjectRulesSection] },
  { id: 'terminal', icon: TerminalSquare, labelKey: 'projectDialog.nav.terminal', panes: [ProjectTerminalSection] },
  { id: 'recentlyDeleted', icon: Trash2, labelKey: 'projectDialog.nav.recentlyDeleted', panes: [RecentlyDeletedSection] },
] as const satisfies readonly ProjectSettingsSection[]

/**
 * `data-setting-id` of each pane (see `lib/settings-registry.ts`): the ⌘K `/`
 * scope lands on these. A test pins this map to the registry.
 */
export const PROJECT_PANE_ANCHORS: ReadonlyMap<ComponentType, string> = new Map<ComponentType, string>([
  [ProjectRepositoriesSection, 'repositories'],
  [ProjectAgentInstructionsSection, 'agentInstructionsProject'],
  [AgentRuntimeSettingsSection, 'verificationCommands'],
  [ProjectSubagentsSection, 'subagentsProject'],
  [ProjectSessionRenewalSection, 'projectSessionRenewal'],
  [ProjectIntegrationBranchSection, 'integrationBranch'],
  [ProjectWorktreeEnvSection, 'worktreeEnv'],
  [ProjectEnvFilesSection, 'envFiles'],
  [ProjectAgentEnvModeSection, 'agentEnv'],
  [ProjectExecutionSlotsSection, 'executionSlots'],
  [ProjectBudgetSection, 'projectBudget'],
  [ProjectAgentAuditSection, 'agentAudit'],
  [ProjectSpecRulesSection, 'specRules'],
  [ProjectRulesSection, 'projectRules'],
  [ProjectTerminalSection, 'terminalProject'],
  [RecentlyDeletedSection, 'recentlyDeleted'],
])

/** What of `project.settings_changed` each pane shows. The instructions have a message of their own. */
const PANE_SETTINGS: ReadonlyMap<ComponentType, readonly string[]> = new Map<ComponentType, readonly string[]>([
  [ProjectRepositoriesSection, ['repositories']],
  [AgentRuntimeSettingsSection, ['checks']],
  [ProjectSubagentsSection, ['allowSubagents', 'subagentRuntime']],
  [ProjectSessionRenewalSection, ['sessionRenewal']],
  [ProjectIntegrationBranchSection, ['integrationBranch']],
  [ProjectWorktreeEnvSection, ['worktreeEnvPassthrough']],
  [ProjectEnvFilesSection, ['worktreeEnvFiles']],
  [ProjectAgentEnvModeSection, ['agentEnvMode']],
  [ProjectBudgetSection, ['budgets']],
  [ProjectAgentAuditSection, ['agentAuditRetentionDays']],
  [ProjectSpecRulesSection, ['rules']],
  [ProjectTerminalSection, ['terminal']],
])

/** A pane wrapped in its ⌘K anchor, which reads it again when what it shows changes on another computer. */
export function ProjectSettingsPane({ Pane }: { Pane: ComponentType }) {
  const anchor = PROJECT_PANE_ANCHORS.get(Pane)
  const { activeProjectId } = useDesktop()
  return anchor ? <LiveSettingAnchor id={anchor} shows={PANE_SETTINGS.get(Pane) ?? []} projectId={activeProjectId}><Pane /></LiveSettingAnchor> : <Pane />
}
