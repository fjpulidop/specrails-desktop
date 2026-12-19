import fs from 'node:fs'
import path from 'node:path'
import { moduleReferences } from '../../scripts/module-references.mjs'
import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'
import manifest from './boundaries.json'

// These core contracts are deliberately independent of the generated inventory:
// regenerating runtime dependencies cannot authorize infrastructure in a core.
const coreDependencies: Record<string, string[]> = {
  // Cost attribution of Core turns: pure split rules on the shared integer allocation.
  'accounting/domain/cost-attribution.ts': ['../../../util/distribute-int'],
  // Consumption by agent: tokens by kind in one meaning for every provider (pure).
  'accounting/domain/agent-usage.ts': [],
  'subscription-usage/domain.ts': [],
  'subscription-usage/ports.ts': ['./domain'],
  'subscription-usage/application.ts': ['./domain'],
  // Event journal (MCP v2 wait): classification and waiters stay free of SQLite.
  'events-journal/domain.ts': [],
  'events-journal/ports.ts': ['./domain'],
  'events-journal/application.ts': ['./domain', './ports'],
  'events-journal/index.ts': ['./application', './domain', './ports', './runtime'],
  // Provider quota and launch preflight: pure rules, no infrastructure.
  'provider-quota/domain.ts': [],
  'provider-quota/ports.ts': ['./domain'],
  'launch-preflight/domain.ts': [],
  // Power (sleep assertion): pure rules and a controller whose process access is injected.
  'power/domain.ts': [],
  'power/ports.ts': ['./domain'],
  'power/application.ts': ['./domain', './ports'],
  'power/index.ts': ['./application', './domain', './ports', './registry'],
  // Run capacity: pure admission rules; the queue and its probes are injected.
  'capacity/domain.ts': [],
  'capacity/index.ts': ['./domain', './admission'],
  // Per-project agent instructions: pure resolution; the file store and HTTP are adapters.
  'agent-instructions/domain.ts': [],
  'agent-instructions/index.ts': ['./domain'],
  'project-settings/domain.ts': ['../../shared/git-branch-name', '../../shared/agent-role-settings', '../../shared/session-renewal-settings', '../../shared/execution-slots'],
  'project-settings/ports.ts': ['./domain'],
  'project-settings/application.ts': ['./domain', './ports'],
  'project-settings/index.ts': ['./domain', './ports', './application'],
  'execution/domain/scheduling.ts': [],
  'execution/domain/job-accounting.ts': [],
  'execution/domain/usage.ts': ['./job-accounting'],
  'execution/domain/agent-env.ts': [],
  'execution/ports.ts': ['./domain/job-accounting', './domain/usage'],
  'execution/application/record-job-invocations.ts': ['../../../util/distribute-int', '../domain/job-accounting', '../ports'],
  'execution/domain/daily-budget.ts': [],
  'execution/domain/spend-caps.ts': ['./daily-budget'],
  'execution/application/enforce-budget.ts': ['../domain/daily-budget'],
  'execution/application/recover-job-usage.ts': ['../domain/usage', '../ports'],
  'execution/index.ts': ['./domain/scheduling', './application/record-job-invocations', './domain/job-accounting', './ports', './application/recover-job-usage', './domain/usage', './application/enforce-budget', './domain/daily-budget', './domain/spend-caps', './domain/agent-env'],
  'delivery/domain/state.ts': [],
  'delivery/domain/decision-policy.ts': ['./state'],
  'delivery/domain/merge-preview.ts': [],
  'delivery/domain/launch-overlap.ts': [],
  'delivery/domain/retained-worktrees.ts': [],
  'delivery/domain/static-check.ts': [],
  'delivery/domain/review-wip.ts': ['./state'],
  'delivery/index.ts': ['./domain/decision-policy', './domain/state', './domain/review-wip'],
  'agent-sessions/domain/protocol.ts': [],
  'agent-sessions/domain/errors.ts': ['./protocol'],
  'agent-sessions/domain/projection.ts': ['./protocol'],
  'agent-sessions/domain/host-state.ts': [],
  'agent-sessions/domain/availability.ts': [],
  'agent-sessions/domain/subagent-policy.ts': ['./protocol'],
  'agent-sessions/domain/turn-telemetry.ts': [],
  // Automatic session renewal: the pure decision over the shared settings shape.
  'agent-sessions/domain/renewal-policy.ts': ['../../../shared/session-renewal-settings'],
  'agent-roles/domain.ts': ['../../shared/agent-role-settings'],
  'agent-roles/index.ts': ['./domain', './adapters/materialize', './adapters/http', './adapters/runtime'],
  // The person's own provider setup: pure parsing, inventory and carried-settings rules.
  'user-environment/domain.ts': [],
  'user-environment/index.ts': ['./domain', './adapters/detect', './adapters/carry', './adapters/settings', './adapters/http'],
  'agent-sessions/ports.ts': ['./domain/projection', './domain/protocol'],
  'agent-sessions/application/session-event-pump.ts': ['../domain/projection', '../domain/protocol', '../ports'],
  'agent-sessions/index.ts': ['./domain/protocol', './domain/errors', './domain/subagent-policy', './domain/projection', './domain/host-state', './application/session-event-pump', './ports', './domain/availability', './domain/turn-telemetry', './domain/renewal-policy'],
  'conversations/domain/recovery-context.ts': [],
  'conversations/domain/draft-stream.ts': [],
  'conversations/index.ts': ['./domain/recovery-context', './domain/draft-stream'],
  'terminals/domain/app-resources.ts': ['./mission-resources'],
  'terminals/domain/app-urls.ts': [],
  'terminals/domain/mission-resources.ts': [],
  'terminals/domain/run-ports.ts': ['./mission-resources'],
  'terminals/domain/worktree-leftovers.ts': ['./mission-resources'],
  // Failure recovery: pure diagnosis vocabulary and rules (the provider-limit and provider-outage classifiers are themselves pure).
  'recovery/domain.ts': ['../../provider-limit', '../../provider-outage', './continuation'],
  'recovery/index.ts': ['./domain', './continuation', './analysis', './verification-tests'],
  // Loop scorecard: metric rules stay pure; SQLite and HTTP are adapters.
  'scorecard/domain.ts': [],
  'scorecard/index.ts': ['./domain'],
  'audit/domain.ts': [],
  'audit/ports.ts': ['./domain'],
  // The stream tap recognises in-turn policy denials with the policy's own (pure) marker parser.
  'audit/application.ts': ['./domain', './ports', '../agent-policy/domain/denial'],
  'audit/index.ts': ['./application', './domain', './ports'],
  // Agent policy: pure rules (git rules shared with the app's push path), shell reader, denial marker, settings merge.
  'agent-policy/domain/shell.ts': [],
  'agent-policy/domain/rules.ts': ['../../../git-guardrails', './shell', './busy-wait', './slots'],
  // Execution-slot steering reads the host's ledger with the shared (pure) setting rules.
  'agent-policy/domain/slots.ts': ['./shell', '../../../shared/execution-slots'],
  'agent-policy/domain/busy-wait.ts': ['./shell'],
  'agent-policy/domain/denial.ts': ['./rules'],
  'agent-policy/domain/settings.ts': [],
  'agent-policy/domain/run-dirs.ts': [],
  'agent-policy/domain/report.ts': ['./rules'],
  'agent-policy/index.ts': ['./domain/rules', './domain/denial', './domain/settings', './adapters/install', './adapters/spool', './adapters/ingest', './domain/report', './domain/busy-wait'],
  // Execution slots: pure declarations, environment and state rules on the shared setting; the store and Core are ports.
  'execution-slots/domain.ts': ['../../shared/execution-slots'],
  'execution-slots/ports.ts': ['./domain'],
  'execution-slots/application.ts': ['./domain', './ports'],
  'execution-slots/index.ts': ['./domain', './application', './ports'],
  // Restart continuity: pure marker/offer rules; use cases depend only on their own port.
  'continuity/domain.ts': [],
  'continuity/ports.ts': ['./domain'],
  'continuity/application.ts': ['./domain', './ports'],
  'continuity/index.ts': ['./application', './domain', './ports'],
  // Delegated plan steps: pure state machine and scheduling; use cases depend only on their own ports.
  'delegation/domain.ts': [],
  'delegation/ports.ts': ['./domain'],
  'delegation/application.ts': ['./domain', './ports'],
  'delegation/index.ts': ['./domain', './application', './ports', './adapters/sqlite', './adapters/git', './adapters/run-status', './adapters/settings', './adapters/orchestrator-waits', './adapters/http'],
  // Intent: pure state machine; use cases depend only on their own ports.
  'intent/domain.ts': [],
  'intent/ports.ts': ['./domain'],
  'intent/application.ts': ['./domain', './ports'],
  'intent/index.ts': ['./application', './domain', './ports'],
  // Spec triage: pure rules (canonical inputs, parsing, recommendation).
  'specs/domain/triage.ts': [],
  // Ticket non-goals ("Out of scope"): validation, extraction, rendering.
  'specs/domain/non-goals.ts': [],
  // Spec intent (intent-mode): validation, Markdown form, agent block, answer merge.
  'specs/domain/intent.ts': [],
  // Spec lifecycle timeline and hand-off export: pure vocabulary, paging, cost folding and renderers.
  'specs/domain/timeline.ts': [],
  'specs/domain/handoff-labels.ts': [],
  'specs/domain/handoff.ts': ['./handoff-labels'],
  // The Spec as the one record of a piece of work, and what is written from it.
  'specs/domain/spec-record.ts': [],
  'specs/domain/spec-markdown.ts': ['./spec-record'],
  'specs/domain/spec-delivery.ts': ['./spec-record'],
  'specs/domain/spec-chain.ts': ['./spec-record'],
  // The harness decides over the Spec alone: what a reader, a reviewer, the gate and the supervisor are given and say.
  'harness/domain/verification.ts': [],
  'harness/domain/instructions.ts': ['../../specs/domain/spec-record'],
  'harness/domain/intent-reader.ts': ['../../specs/domain/spec-record'],
  'harness/domain/reviewer.ts': ['../../specs/domain/spec-record', './verification'],
  'harness/domain/supervisor.ts': ['../../specs/domain/spec-record'],
  // Project rules inventory (.specrails/rules.json, annex D.5): pure parsing.
  'project-rules/domain.ts': [],
  // Inbox (needs-you read-model): pure vocabulary; the collector depends only on its own port.
  'machine-installs/domain.ts': [],
  'machine-installs/application.ts': ['./domain'],
  'tapflow/domain.ts': [],
  'tapflow/application.ts': ['./domain'],
  'tapflow/index.ts': ['./domain', './application', './adapters/http', './runtime'],
  'machine-installs/index.ts': ['./application', './domain'],
  'inbox/domain.ts': ['../../shared/run-question'],
  'inbox/ports.ts': ['./domain'],
  'inbox/application.ts': ['./domain', './ports'],
  'inbox/index.ts': ['./application', './domain', './ports'],
  // Live board (every run across projects): pure columns/lanes; the collector depends only on its own ports.
  'live-board/domain.ts': ['../../shared/run-question'],
  'live-board/ports.ts': ['./domain'],
  'live-board/application.ts': ['./domain', './ports'],
  'live-board/index.ts': ['./application', './domain', './ports'],
  // Onboarding (sample project): pure preset/naming rules; the use cases depend only on their own ports.
  'onboarding/domain.ts': [],
  'onboarding/ports.ts': ['./domain'],
  'onboarding/application.ts': ['./domain', './ports'],
  // Progressive disclosure (interface level): pure visibility rules; the use cases depend only on their own ports.
  'disclosure/domain.ts': [],
  'disclosure/ports.ts': ['./domain'],
  'disclosure/application.ts': ['./domain', './ports'],
  'disclosure/index.ts': ['./domain', './application', './ports'],
  // Diagnostics: crash-marker, stall and problem-report rules; use cases depend only on their own ports.
  'diagnostics/domain.ts': [],
  'diagnostics/ports.ts': ['./domain'],
  'diagnostics/application.ts': ['./domain', './ports'],
  'diagnostics/index.ts': ['./application', './domain', './ports'],
  // Repository access for agents: pure clone/search rules; GitHub is an injected port.
  'repository-access/domain.ts': [],
  'repository-access/ports.ts': ['./domain'],
  'repository-access/application.ts': ['./domain', './ports'],
  'repository-access/index.ts': ['./application', './domain', './ports'],
  // Workspace plans: pure plan rules (on the pure access rules); the setup runs over its own port.
  'workspace-setup/domain.ts': ['../repository-access/domain'],
  'workspace-setup/ports.ts': ['../repository-access/domain'],
  'workspace-setup/application.ts': ['./domain', './ports'],
  'workspace-setup/index.ts': ['./application', './domain', './ports'],
}
function imports(file: string): string[] {
  return moduleReferences(file, fs.readFileSync(file, 'utf8')).map(ref =>
    ref.kind === 'dynamic-import' || ref.kind === 'require'
      ? ref.literal === 'string' ? ref.specifier as string : '<dynamic dependency>'
      : ref.specifier as string)
}
describe('module contracts', () => {
  it('matches the reviewed source, dependency and public-entry inventory', () => {
    execFileSync(process.execPath, ['scripts/audit-server-modules.mjs', '--check'], { cwd: path.resolve(__dirname, '../..'), stdio: 'pipe' })
  })
  for (const [file, allowed] of Object.entries(coreDependencies)) {
    it(`${file} depends only on its core contracts`, () => {
      expect(imports(path.join(__dirname, file)).filter(ref => !allowed.includes(ref))).toEqual([])
    })
  }
  it('requires an explicit core rule for every domain/application/port file', () => {
    const cores: string[] = []
    for (const [name, module] of Object.entries(manifest)) {
      for (const file of Object.keys(module.dependencies)) {
        if (/^(domain\/|application\/|domain\.ts$|application\.ts$|ports\.ts$|index\.ts$)/.test(file)) cores.push(`${name}/${file}`)
      }
    }
    expect(cores.sort()).toEqual(Object.keys(coreDependencies).sort())
  })
  it('missions never depend on Intent or delivery (Intent reaches missions through an injected port)', () => {
    const rules: Record<string, string[]> = manifest.missions.dependencies
    const offending = Object.entries(rules).flatMap(([file, refs]) => refs
      .filter((ref) => /(^|\/)(intent|delivery)\//.test(ref) || ref === '../../intent')
      .map((ref) => `${file} -> ${ref}`))
    expect(offending).toEqual([])
  })
  it('delivery workflow modules form an acyclic dependency graph', () => {
    const rules: Record<string, string[]> = manifest.delivery.dependencies
    const done = new Set<string>(), active: string[] = []
    function visit(file: string) {
      if (done.has(file)) return
      if (active.includes(file)) throw new Error(`Workflow dependency cycle: ${[...active, file].join(' -> ')}`)
      active.push(file)
      for (const ref of rules[file] ?? []) {
        if (!ref.startsWith('.')) continue
        const target = path.posix.normalize(path.posix.join(path.posix.dirname(file), ref)) + '.ts'
        if (target.startsWith('adapters/decisions/') && target in rules) visit(target)
      }
      active.pop(); done.add(file)
    }
    Object.keys(rules).filter(file => file.startsWith('adapters/decisions/')).forEach(visit)
  })
})
