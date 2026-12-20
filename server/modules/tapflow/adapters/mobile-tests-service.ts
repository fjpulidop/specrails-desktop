/**
 * The app's own tests for a project and the mission asking: where they run (the checkout of the Spec the
 * mission is building, else the project's repository), the run's card in the mission, and the WS notice.
 * Reached through the in-app agent's MCP tool.
 */
import type { ProjectContext } from '../../../project-registry'
import { resolveProjectRepository } from '../../../project-repositories'
import { backgroundProcessHooks } from '../../terminals/runtime/background-process-service'
import { missionCheckout } from '../../terminals/runtime/mission-checkout'
import { getAgentChatManager } from '../../missions/runtime/agent-chat-registry'
import { suiteSummary, type TestScope } from '../app-tests'
import type { MobilePlatform } from '../mobile-project'
import { createMobileTestSuitesStore, type MobileTests, type MobileTestSuiteRun } from './mobile-tests'

type Ctx = Pick<ProjectContext, 'db' | 'desktopDb' | 'project' | 'broadcast'>

/** The working copy whose tests a mission runs: the checkout of the Spec it is building, else the project's repository. */
function testsRoot(c: Pick<ProjectContext, 'project'>, conversationId?: string | null): string {
  return missionCheckout(c.project, conversationId)?.path ?? resolveProjectRepository(c.project).path
}

/** A mission of this project (pinned to it), or null: another project's mission never gets this project's run. */
function missionOf(c: Pick<ProjectContext, 'desktopDb' | 'project'>, conversationId: string | null | undefined): string | null {
  if (!conversationId) return null
  try {
    const row = c.desktopDb.prepare('SELECT pinned_project_id FROM agent_conversations WHERE id = ? AND deleted_at IS NULL').get(conversationId) as { pinned_project_id: string | null } | undefined
    return row?.pinned_project_id === c.project.id ? conversationId : null
  } catch { return null }
}

const MOBILE_TESTS_CARD_KIND = 'mobile-tests'
const cardKey = (runId: string) => `mobile-tests:${runId}`

/** What an agent, a card or a route shows of a run: each suite's counts and its first failures. */
function mobileTestsView(run: MobileTestSuiteRun, failuresPerSuite = 10) {
  return {
    runId: run.runId, state: run.state, platforms: run.platforms, scopes: run.scopes, detail: run.detail, createdAt: run.createdAt, updatedAt: run.updatedAt,
    summary: run.suites.map(suiteSummary),
    suites: run.suites.map((suite) => ({
      kind: suite.kind, platform: suite.platform, label: suite.label, status: suite.status, total: suite.total, passed: suite.passed, failed: suite.failed, skipped: suite.skipped,
      durationMs: suite.durationMs, detail: suite.detail, command: suite.command, ...(suite.issues ? { issues: suite.issues } : {}),
      failures: suite.failures.slice(0, failuresPerSuite).map((failure) => ({ name: failure.name, message: failure.message.slice(0, 600), file: failure.file, line: failure.line, ...(failure.severity ? { severity: failure.severity } : {}) })),
      ...(suite.failures.length > failuresPerSuite ? { moreFailures: suite.failures.length - failuresPerSuite } : {}),
    })),
  }
}

export function createMobileTestsService(tests: () => MobileTests) {
  // A run the last server left running never finishes: said once per project database, before this server starts or reads one.
  const settled = new WeakSet<object>()
  const storeOf = (c: Pick<ProjectContext, 'db'>) => {
    const store = createMobileTestSuitesStore(c.db)
    if (!settled.has(c.db)) {
      settled.add(c.db)
      try { store.settleInterrupted() } catch { /* a database without the table yet */ }
    }
    return store
  }
  const publish = (c: Ctx, run: MobileTestSuiteRun) => {
    try { c.broadcast({ type: 'mobile_tests.changed', projectId: c.project.id, runId: run.runId, state: run.state, ...(run.conversationId ? { conversationId: run.conversationId } : {}) } as never) } catch { /* advisory */ }
    if (!run.conversationId) return
    try {
      getAgentChatManager()?.upsertSystemRow(run.conversationId, { kind: MOBILE_TESTS_CARD_KIND, projectId: c.project.id, conversationId: run.conversationId, ...mobileTestsView(run, 5), at: new Date().toISOString() }, cardKey(run.runId))
    } catch (err) { console.error('[tapflow] tests card failed:', err) }
  }
  return {
    run(c: Ctx, input: { conversationId?: string | null; platforms?: MobilePlatform[]; scopes?: TestScope[] }): { runId: string; done: Promise<MobileTestSuiteRun | null> } {
      const conversationId = missionOf(c, input.conversationId)
      const store = storeOf(c)
      const started = tests().start({
        store, projectId: c.project.id, conversationId, targetPath: testsRoot(c, conversationId),
        ...(input.platforms?.length ? { platforms: input.platforms } : {}), ...(input.scopes?.length ? { scopes: input.scopes } : {}),
        hooks: backgroundProcessHooks(c.broadcast), onChanged: (run) => publish(c, run),
      })
      const first = store.get(started.runId)
      if (first) publish(c, first)
      return started
    },
    get(c: Pick<ProjectContext, 'db'>, runId: string) {
      const run = storeOf(c).get(runId)
      return run ? mobileTestsView(run) : null
    },
  }
}
