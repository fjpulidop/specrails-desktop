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
  'accounting/domain/spend-sum.ts': [],
  'subscription-usage/domain.ts': [],
  'subscription-usage/ports.ts': ['./domain'],
  'subscription-usage/application.ts': ['./domain'],
  // Event journal (MCP v2 wait): classification and waiters stay free of SQLite.
  'events-journal/domain.ts': [],
  'events-journal/ports.ts': ['./domain'],
  'events-journal/application.ts': ['./domain', './ports'],
  'events-journal/index.ts': ['./application', './domain', './ports', './runtime'],
  // Provider quota: pure rules, no infrastructure.
  'provider-quota/domain.ts': [],
  'provider-quota/ports.ts': ['./domain'],
  // Power (sleep assertion): pure rules and a controller whose process access is injected.
  'power/domain.ts': [],
  'power/ports.ts': ['./domain'],
  'power/application.ts': ['./domain', './ports'],
  'power/index.ts': ['./application', './domain', './ports', './registry'],
  // Schedule: what waits for an hour. The moment, the Specs and the door that launches them are always given from outside.
  'schedule/domain/schedule.ts': [],
  'schedule/domain/hours.ts': ['./schedule'],
  'schedule/domain/hour-said.ts': ['./hours'],
  'schedule/domain/seen.ts': ['./schedule'],
  'schedule/domain/moment.ts': ['./schedule', './seen'],
  'schedule/domain/limits.ts': ['./moment', './schedule', './seen'],
  'schedule/domain/looks.ts': ['./hours', './schedule'],
  'schedule/domain/view.ts': ['./hours', './limits', './moment', './schedule', './seen'],
  'schedule/domain/night.ts': ['./hours', './limits', './moment', './schedule', './seen', './view'],
  'schedule/domain/pass.ts': ['./limits', './looks', './moment', './schedule', './seen'],
  'schedule/domain/changes.ts': ['./hour-said', './hours', './limits', './moment', './schedule', './seen', './view', 'crypto'],
  'schedule/ports.ts': ['./domain/moment', './domain/pass', './domain/schedule', './domain/seen', './domain/view'],
  'schedule/domain/for-person.ts': ['./view'],
  'schedule/domain/plan-said.ts': ['./changes', './hour-said', './limits', './schedule'],
  'schedule/domain/schedule-plan.ts': ['./plan-said', './schedule'],
  'schedule/application.ts': ['./domain/changes', './domain/for-person', './domain/hours', './domain/limits', './domain/moment', './domain/night', './domain/pass', './domain/plan-said', './domain/schedule', './domain/view', './ports'],
  'schedule/index.ts': ['./application', './domain/changes', './domain/hour-said', './domain/hours', './domain/limits', './domain/moment', './domain/night', './domain/pass', './domain/plan-said', './domain/schedule', './domain/schedule-plan', './domain/seen', './domain/view', './ports'],
  // Which commands may run on this computer: what of a command counts, and how it is shown.
  'accepted-commands/domain/command-hash.ts': ['crypto'],
  'accepted-commands/domain/command-line.ts': [],
  // Cloud profiles: what computers and the cloud say to each other, how two versions become one and how it is sealed.
  'specs/domain/spec-progress.ts': [],
  'cloud-profiles/domain/asking.ts': ['./contract', './orders'],
  'cloud-profiles/domain/contract.ts': ['../../accounting/domain/spend-sum', '../../specs/domain/spec-ownership', '../../specs/domain/spec-progress', './orders'],
  'cloud-profiles/domain/encryption.ts': [],
  'cloud-profiles/domain/left-alone.ts': ['../../specs/domain/spec-record', './contract', './merge'],
  'cloud-profiles/domain/live-link.ts': [],
  'cloud-profiles/domain/merge.ts': ['../../specs/domain/intent-card', '../../specs/domain/spec-record', './contract'],
  'cloud-profiles/domain/notice-box.ts': ['./notice-texts', 'zod'],
  'cloud-profiles/domain/notice-rule.ts': ['../../specs/domain/spec-chain', '../../specs/domain/spec-progress', '../../specs/domain/spec-record', './contract', './notice-box', './notice-texts'],
  'cloud-profiles/domain/notice-texts.ts': [],
  'cloud-profiles/domain/order-state.ts': ['./orders'],
  'cloud-profiles/domain/orders.ts': ['../../specs/domain/spec-history', './live-link', './pictures', 'zod'],
  'cloud-profiles/domain/pictures.ts': ['./encryption', 'zod'],
  'cloud-profiles/domain/phone-calls.ts': [],
  'cloud-profiles/domain/plans.ts': ['../../accounting/runtime/mission-usage', '../../provider-quota/domain', '../../subscription-usage/application', '../../subscription-usage/domain', './contract'],
  'cloud-profiles/domain/schedule-there.ts': [],
  'cloud-profiles/domain/shapes.ts': ['../../specs/domain/spec-record', './contract'],
  'cloud-profiles/ports.ts': ['../specs/domain/spec-history', '../specs/domain/spec-ownership', './domain/contract', './domain/encryption'],
  // What the person writes in a mission: whether it is a yes, looked at as words and nothing else.
  'missions/domain/person-yes.ts': ['./person-yes-words'],
  'missions/domain/person-yes-words.ts': [],
  // Per-project agent instructions: pure resolution; the file store and HTTP are adapters.
  'agent-instructions/domain.ts': [],
  'agent-instructions/index.ts': ['./domain'],
  'project-settings/domain.ts': ['../../shared/git-branch-name', '../../shared/session-renewal-settings', '../../shared/execution-slots'],
  'project-settings/ports.ts': ['./domain'],
  'project-settings/application.ts': ['./domain', './ports'],
  'project-settings/index.ts': ['./domain', './ports', './application'],
  'execution/domain/agent-env.ts': [],
  'execution/domain/daily-budget.ts': [],
  'execution/domain/spend-caps.ts': ['./daily-budget'],
  'execution/index.ts': ['./domain/daily-budget', './domain/agent-env', './domain/spend-caps'],
  'agent-sessions/domain/protocol.ts': [],
  'agent-sessions/domain/errors.ts': ['./protocol'],
  'agent-sessions/domain/projection.ts': ['./protocol', './turn-pieces', './turn-work'],
  // A turn as the pieces it is made of, and what the calls of one did: pure rules (the lines of an edit are counted with `diff`).
  'agent-sessions/domain/turn-pieces.ts': ['./turn-work'],
  'agent-sessions/domain/turn-work.ts': ['diff'],
  'agent-sessions/domain/host-state.ts': [],
  'agent-sessions/domain/availability.ts': [],
  'agent-sessions/domain/subagent-policy.ts': ['./protocol'],
  'agent-sessions/domain/turn-telemetry.ts': [],
  // Automatic session renewal: the pure decision over the shared settings shape.
  'agent-sessions/domain/renewal-policy.ts': ['../../../shared/session-renewal-settings'],
  // The person's own provider setup: pure parsing, inventory and carried-settings rules.
  'user-environment/domain.ts': [],
  'user-environment/index.ts': ['./domain', './adapters/detect', './adapters/carry', './adapters/settings', './adapters/http'],
  'agent-sessions/ports.ts': ['./domain/projection', './domain/protocol'],
  'agent-sessions/application/session-event-pump.ts': ['../domain/projection', '../domain/protocol', '../ports'],
  'agent-sessions/index.ts': ['./domain/protocol', './domain/errors', './domain/subagent-policy', './domain/projection', './domain/turn-pieces', './domain/turn-work', './domain/host-state', './application/session-event-pump', './ports', './domain/availability', './domain/turn-telemetry', './domain/renewal-policy'],
  'terminals/domain/app-resources.ts': ['./mission-resources'],
  'terminals/domain/app-urls.ts': [],
  'terminals/domain/mission-resources.ts': [],
  'terminals/domain/run-ports.ts': ['./mission-resources'],
  'terminals/domain/safe-command.ts': [],
  'terminals/domain/lasting-command.ts': [],
  'terminals/domain/shared-shell.ts': [],
  'terminals/domain/worktree-leftovers.ts': ['./mission-resources'],
  // Loop scorecard: metric rules stay pure; SQLite and HTTP are adapters.
  'audit/domain.ts': [],
  'audit/ports.ts': ['./domain'],
  // The stream tap recognises in-turn policy denials with the policy's own (pure) marker parser.
  'audit/application.ts': ['./domain', './ports', '../agent-policy/domain/denial'],
  'audit/index.ts': ['./application', './domain', './ports'],
  // Agent policy: pure rules (git rules shared with the app's push path), shell reader, denial marker, settings merge.
  'agent-policy/domain/shell.ts': [],
  'agent-policy/domain/rules.ts': ['../../../git-guardrails', './shell', './busy-wait', './detached', './slots', './private-api', './globs', './readings'],
  'agent-policy/domain/globs.ts': [],
  'agent-policy/domain/readings.ts': ['./globs'],
  'agent-policy/domain/private-api.ts': ['./shell'],
  // Execution-slot steering reads the host's ledger with the shared (pure) setting rules.
  'agent-policy/domain/slots.ts': ['./shell', '../../../shared/execution-slots'],
  'agent-policy/domain/busy-wait.ts': ['./shell'],
  'agent-policy/domain/detached.ts': ['./shell'],
  'agent-policy/domain/denial.ts': ['./rules'],
  'agent-policy/domain/settings.ts': [],
  'agent-policy/domain/run-profile.ts': [],
  'agent-policy/domain/report.ts': ['./rules'],
  'agent-policy/index.ts': ['./domain/rules', './domain/denial', './domain/settings', './adapters/commands', './adapters/install', './adapters/spool', './adapters/ingest', './domain/report', './domain/busy-wait'],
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
  // Ticket non-goals ("Out of scope"): validation and bounds.
  'specs/domain/non-goals.ts': [],
  // Spec intent (intent-mode): validation, Markdown form, agent block, answer merge.
  'specs/domain/intent.ts': [],
  // The Spec as the one record of a piece of work, and what is written from it.
  'specs/domain/spec-record.ts': [],
  // What changed in a Spec and what it said each time, and what arrives of it from another computer.
  'specs/domain/spec-history.ts': ['./intent', './spec-record'],
  // Who may work on a Spec: a port for whoever knows of other computers, and what is so without one.
  'specs/domain/spec-ownership.ts': ['./spec-progress', './spec-record'],
  'specs/domain/spec-markdown.ts': ['./intent-card', './spec-record'],
  'specs/domain/auto-check.ts': ['./intent-card', './spec-record'],
  // The Intent as the person agrees to it stands on the record, which knows nothing of it.
  'specs/domain/intent-card.ts': ['./spec-record'],
  // What earlier Specs settled that touches what is being defined.
  'specs/domain/decided-before.ts': ['./spec-record'],
  'specs/domain/spec-delivery.ts': ['./spec-record'],
  'specs/domain/spec-chain.ts': ['./spec-record'],
  'specs/domain/rail-archive.ts': ['./spec-chain', './spec-record'],
  // The harness decides over the Spec alone: what a reader, a reviewer, the gate and the supervisor are given and say.
  'harness/domain/verification.ts': [],
  'harness/domain/delivery-answer.ts': [],
  'harness/domain/instructions.ts': ['../../specs/domain/intent-card', '../../specs/domain/spec-record'],
  // Defining: what an agent sends, what it is told and what it is owed, all over the Intent alone.
  'harness/domain/intent-answer.ts': ['../../specs/domain/spec-record', './rest-of-plan'],
  'harness/domain/intent-input.ts': ['../../specs/domain/intent-card', '../../specs/domain/spec-record', './intent-news'],
  'harness/domain/intent-news.ts': ['../../specs/domain/intent-card', '../../specs/domain/spec-record'],
  'harness/domain/intent-sketch.ts': ['../../specs/domain/intent-card', '../../specs/domain/spec-record'],
  'harness/domain/intent-reader.ts': ['../../specs/domain/intent-card', '../../specs/domain/spec-record'],
  'harness/domain/rest-of-plan.ts': [],
  'harness/domain/reviewer.ts': ['../../specs/domain/spec-record', './instructions', './verification'],
  // Whether an engine takes work, from how its last turns ended: pure, over what it is given.
  'harness/domain/engine-wait.ts': [],
  'harness/domain/supervisor.ts': ['../../specs/domain/spec-record', './engine-wait', './instructions'],
  // Project rules inventory (.specrails/rules.json, annex D.5): pure parsing.
  'project-rules/domain.ts': [],
  // Inbox (needs-you read-model): pure vocabulary; the collector depends only on its own port.
  'inbox/domain.ts': [],
  'inbox/ports.ts': ['./domain'],
  'inbox/application.ts': ['./domain', './ports'],
  'inbox/index.ts': ['./application', './domain', './ports'],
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
