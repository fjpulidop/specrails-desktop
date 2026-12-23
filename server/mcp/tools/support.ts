import { isMcpEnabled, isTierEnabled } from '../mcp-tiers'
import { apiCall, getActiveProject, requireProject } from './types'
import type { McpToolContext } from './types'
import { serializeProject } from '../resources'

/**
 * Support triage (`specrails_system(triage)`): read-only local diagnostics, a
 * playbook per topic and the repair actions that exist. Never a Spec creation
 * path: it keeps help requests in the conversation.
 */

const SUPPORT_TOPICS = [
  'installation',
  'project_setup',
  'provider_cli',
  'mcp_connection',
  'agent_chat',
  'core_update',
  'specs',
  'building',
  'git',
  'spend',
  'plugins_integrations',
  'general_usage',
] as const

type SupportTopic = typeof SUPPORT_TOPICS[number]

interface DiagnosticResult {
  ok: boolean
  data?: unknown
  error?: string
}

interface SupportTriageInput {
  question?: string
  topic?: string
  projectId?: string
  includeDiagnostics?: boolean
}

export async function supportTriage(ctx: McpToolContext, input: SupportTriageInput): Promise<Record<string, unknown>> {
  const question = typeof input.question === 'string' ? input.question.trim() : ''
  const topic = isSupportTopic(input.topic) ? input.topic : inferTopic(question)
  const diagnostics = input.includeDiagnostics !== false ? await collectDiagnostics(ctx, input.projectId) : { skipped: true }
  return {
    mode: 'support-triage',
    doNotCreateSpec: true,
    topic,
    question: question || null,
    supportPrompt: [
      'Treat this as a help/support conversation, not new product work.',
      'Answer in the person\'s language and solve the immediate setup or usage problem: apply the fix yourself where you may, instead of listing steps for them.',
      'Do not define an Intent or save a Spec unless the person explicitly pivots from troubleshooting to new work.',
      'Prefer read-only diagnostics first. Ask at most two targeted questions if the next step depends on missing local context.',
      'If a fix needs a write, ai-spawn or destructive permission, explain the exact action and ask for confirmation before calling another tool.',
    ],
    localDiagnostics: diagnostics,
    recommendedNextSteps: nextSteps(topic),
    suggestedReadTools: suggestedTools(topic),
    availableRepairActions: repairActions(topic),
    responseChecklist: [
      'State what the diagnostics show, including any unknowns or failed probes.',
      'Say what you fixed and how you checked it. Leave the person only what they alone can do (a sign-in, a password, a decision), as the smallest next action.',
      'Name the exact Specrails surface when relevant: Add Project, Settings > MCP, the conversation, the Spec, the Inbox, Analytics, Integrations.',
      'If the issue is already resolved by state, say so and explain how to verify it.',
    ],
  }
}

function isSupportTopic(value: unknown): value is SupportTopic {
  return typeof value === 'string' && (SUPPORT_TOPICS as readonly string[]).includes(value)
}

function inferTopic(question: string): SupportTopic {
  const q = question.toLowerCase()
  if (/\b(mcp|claude desktop|cursor|external ai|token|settings.*mcp)\b/.test(q)) return 'mcp_connection'
  if (/\b(agent chat|chat panel|conversation|live or alone|build alone)\b/.test(q)) return 'agent_chat'
  if (/\b(specrails-core|core update|core version|core framework)\b/.test(q)) return 'core_update'
  if (/\b(claude|codex|gemini|kimi|provider|engine|cli|auth|login|api key|path)\b/.test(q)) return 'provider_cli'
  if (/\b(add project|project setup|repository|repositories|clone)\b/.test(q)) return 'project_setup'
  if (/\b(install|installation|setup|prerequisite|node|npm|npx|git)\b/.test(q)) return 'installation'
  if (/\b(rail|build|building|stopped|stuck|failed|verification|verify|deliver|chain|logs?)\b/.test(q)) return 'building'
  if (/\b(github|pr|pull request|remote|branch|merge)\b/.test(q)) return 'git'
  if (/\b(cost|spend|limit|analytics|tokens?)\b/.test(q)) return 'spend'
  if (/\b(plugin|integration|jira|webhook|marketplace)\b/.test(q)) return 'plugins_integrations'
  if (/\b(spec|intent|criteri(a|on)|acceptance|amend)\b/.test(q)) return 'specs'
  return 'general_usage'
}

async function collectDiagnostics(ctx: McpToolContext, projectId: string | undefined): Promise<Record<string, unknown>> {
  const projects = ctx.registry.listProjects().map((p) => ({ ...serializeProject(p), available: !!ctx.registry.getContext(p.id) }))
  const selectedProjectId = projectId ?? getActiveProject(ctx) ?? undefined
  return {
    mcp: {
      enabled: isMcpEnabled(ctx.desktopDb),
      tierWrite: isTierEnabled(ctx.desktopDb, 'write'),
      tierAiSpawn: isTierEnabled(ctx.desktopDb, 'ai-spawn'),
      tierDestructive: isTierEnabled(ctx.desktopDb, 'destructive'),
    },
    activeProjectId: getActiveProject(ctx),
    projectCount: projects.length,
    projects,
    prerequisites: await safeDiagnostic(() => apiCall(ctx, 'GET', '/setup-prerequisites?diagnostic=1')),
    availableProviders: await safeDiagnostic(() => apiCall(ctx, 'GET', '/available-providers')),
    coreUpdate: await safeDiagnostic(() => apiCall(ctx, 'GET', '/core-update/status')),
    project: selectedProjectId
      ? safeLocal(() => serializeProject(requireProject(ctx, selectedProjectId).project))
      : { ok: false, error: 'No active project or projectId was provided. Project-specific diagnostics need specrails_projects(select) or a project.' },
  }
}

async function safeDiagnostic(fn: () => Promise<unknown>): Promise<DiagnosticResult> {
  try {
    return { ok: true, data: await fn() }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

function safeLocal(fn: () => unknown): DiagnosticResult {
  try {
    return { ok: true, data: fn() }
  } catch (err) {
    return { ok: false, error: err instanceof Error ? err.message : String(err) }
  }
}

function nextSteps(topic: SupportTopic): string[] {
  switch (topic) {
    case 'installation':
      return [
        'Read prerequisites and availableProviders from localDiagnostics.',
        'If Node/npm/npx/git or a provider CLI is missing, offer to install it with specrails_system(terminals, op:"run"), which asks for the person\'s yes, then recheck with specrails_projects(prerequisites, options.recheck:true). Specrails may need a restart to see a new tool.',
        'Signing in to a provider CLI is the person\'s to do: leave them the exact command.',
      ]
    case 'project_setup':
      return [
        'Check whether the project is registered (projects in localDiagnostics) and loaded.',
        'If no project fits, ask for the folder or Git URL and use specrails_projects(add | clone | create_repository).',
        'For several repositories in one project, use specrails_projects(repositories | repository_add).',
      ]
    case 'provider_cli':
      return [
        'Compare availableProviders with the providers the project uses.',
        'When the local probe is missing or ambiguous, check the provider CLI yourself with specrails_system(terminals, op:"run"), for instance "which codex".',
        'For sign-in failures, point them to the provider CLI login or API-key flow, then retry specrails_providers(test).',
      ]
    case 'mcp_connection':
      return [
        'Check localDiagnostics.mcp.enabled and explain that external clients also need the Settings > MCP config and token.',
        'If MCP is off, tell the person to enable it in Settings > MCP; do not try to change the MCP enable flag through a tool.',
        'If a tier blocks an action, name the exact tier to enable in Settings > MCP.',
      ]
    case 'agent_chat':
      return [
        'Explain live or alone: reads, writes and AI work run in both; a destructive action on Specrails needs the person\'s yes live and is not available while a Spec is built alone.',
        'If a tool was refused, say why in plain words (the refusal says it); never work around it.',
        'If the conversation cannot act, check the MCP enabled state and the provider state first.',
      ]
    case 'core_update':
      return [
        'Read coreUpdate from localDiagnostics: current, latest and whether automatic updates run.',
        'If an update is available and automatic updates are off, offer specrails_system(updates, op:"check") then op:"apply" with confirmation.',
        'If Core still misbehaves on the latest version, build specrails_system(report) and report it as a bug.',
      ]
    case 'specs':
      return [
        'Use specrails_specs(record) to explain where a Spec stands and why.',
        'A Spec is saved by the person from an Intent; its criteria change only through an amendment the person accepts.',
        'Only create or change Specs when the person asks for that work, not when they ask how Specrails works.',
      ]
    case 'building':
      return [
        'Read the Spec with specrails_specs(record): a stopped Spec names the rule that stopped it and why.',
        'Read the Inbox (specrails_inbox(list)) for what waits for the person: a stop, an amendment, a delivery, a held chain.',
        'Fix the cause the rule names (machine, limit, missing access, no progress) before building again; never build again blindly.',
      ]
    case 'git':
      return [
        'Use specrails_integrations read-only git_info (options.op remote|branch), git_status, git_gh (gh_auth, gh_repo) and git_pr for Git and pull request questions.',
        'A Spec is delivered through its deliver gate, not through this support tool.',
        'If there is no GitHub remote, explain that delivery stays local.',
      ]
    case 'spend':
      return [
        'Use specrails_insights(spend) for actual cost questions.',
        'Distinguish the app-wide spend limits from a project\'s own limits (specrails_settings(get, section:"budget")).',
        'Prefix cost with ~ when the provider reports estimates.',
      ]
    case 'plugins_integrations':
      return [
        'Use specrails_integrations plugins_list/plugins_health/plugins_preview before suggesting install/uninstall.',
        'For Jira, read jira_connection and jira_outbox before changing anything.',
        'Changing plugins or integrations needs explicit confirmation; uninstalling is destructive and needs the person\'s yes (not available while a Spec is built alone).',
      ]
    case 'general_usage':
      return [
        'Use specrails_system(help) with topic or query to find the relevant area.',
        'Explain the app path first, then offer to do safe read/write actions from the conversation when appropriate.',
        'Keep the answer short and operational; ask one targeted question if the requested surface is unclear.',
      ]
  }
}

function suggestedTools(topic: SupportTopic): string[] {
  switch (topic) {
    case 'installation':
      return ['specrails_system(triage)', 'specrails_projects(prerequisites)', 'specrails_providers(list)']
    case 'project_setup':
      return ['specrails_projects(list|get|repositories)', 'specrails_projects(prerequisites)']
    case 'provider_cli':
      return ['specrails_providers(list|test)', 'specrails_projects(prerequisites)']
    case 'mcp_connection':
      return ['specrails_settings(get)', 'specrails_system(help)']
    case 'agent_chat':
      return ['specrails_settings(get)', 'specrails_missions(search)', 'specrails_system(help)']
    case 'core_update':
      return ['specrails_system(updates|health)', 'specrails_system(report)']
    case 'specs':
      return ['specrails_specs(record)', 'specrails_system(help)']
    case 'building':
      return ['specrails_specs(record)', 'specrails_inbox(list)', 'specrails_wait(until)']
    case 'git':
      return ['specrails_integrations(git_info|git_status|git_gh|git_pr)']
    case 'spend':
      return ['specrails_insights(spend)', 'specrails_settings(get)']
    case 'plugins_integrations':
      return ['specrails_integrations(plugins_list|plugins_health|plugins_preview|jira_connection)']
    case 'general_usage':
      return ['specrails_system(help)']
  }
}

function repairActions(topic: SupportTopic): string[] {
  if (topic === 'core_update' || topic === 'installation') {
    return ['specrails_system(updates, op:"check") then op:"apply" with options.target core - apply is destructive (it needs the person\'s yes) and only makes sense when a newer Core is available.']
  }
  if (topic === 'provider_cli') return ['specrails_providers(test, provider) - re-detects a CLI provider after the person installed or signed in to it.']
  return []
}
