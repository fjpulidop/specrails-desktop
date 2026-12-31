import { z } from 'zod'
import type { McpToolContext, McpToolSpec } from './types'
import type { ProjectContext } from '../../project-registry'
import { requireProject, requireRepository } from './types'
import { McpToolError } from './envelope'
import { startBackgroundProcess, getBackgroundProcess, getBackgroundProcessLogs, listBackgroundProcesses, type BackgroundProcess } from '../../transient-children'
import { resolveBackgroundCwd, backgroundProcessHooks, stopOwnedBackgroundProcess } from '../../modules/terminals/runtime/background-process-service'
import { missionCheckout, type MissionCheckout } from '../../modules/terminals/runtime/mission-checkout'
import { onceItSpeaks, withAppUrls } from '../../modules/terminals/runtime/app-urls'
import { getProjectRepositories } from '../../project-repositories'
import { actionEnum, type ActionFields } from './actions'
import { mobileTests } from '../../modules/tapflow'
import { refusedCommand } from '../../modules/agent-policy'
import { isLastingCommand } from '../../modules/terminals/domain/lasting-command'

/**
 * `specrails_background`: long-running application processes (dev servers,
 * watchers) owned by an authenticated in-app agent conversation, and the
 * mobile app's own tests.
 */

const APP_URLS_HINT = 'appUrls are the addresses this process announced. Give the user each as a clickable markdown link: local opens on this computer; network opens from a phone or another device on the same Wi-Fi/VPN. No network URL means the server only listens on this computer (it was started without its host/LAN flag).'

const READ_LOGS_HINT = 'It has announced no address yet. Read specrails_system(background, op:"logs", id:<pid>, options:{processId}) for the listening URL or a startup failure, without asking again, then give the user the appUrls as clickable links.'
const ENDED_HINT = 'It has already ended: its status and its last lines say why.'
const WINDOWS_SHELL = 'On Windows a background command runs with cmd.exe: quote the path of the program, or write powershell -NoProfile -Command "..." for a PowerShell one.'

/** Why this line can never run here, so that the person is not asked to approve it. `&` first is how PowerShell calls a program, and an error for cmd.exe. */
export function unrunnableCommand(command: string, platform: NodeJS.Platform = process.platform): string | null {
  return platform === 'win32' && /^\s*&/.test(command) ? WINDOWS_SHELL : null
}

/** What a start answers: where the app is, or why it ended, when it says so at once; else how to find out. */
async function startAnswer(started: BackgroundProcess): Promise<Record<string, unknown>> {
  const { process, ended, lines } = await onceItSpeaks(started)
  return { process, ...(ended ? { lines, hint: globalThis.process.platform === 'win32' ? `${ENDED_HINT} ${WINDOWS_SHELL}` : ENDED_HINT } : { hint: process.appUrls ? APP_URLS_HINT : READ_LOGS_HINT }) }
}

export const BACKGROUND_ACTIONS = ['start', 'list', 'logs', 'kill', 'mobile_tests', 'mobile_status'] as const

const BACKGROUND_ACTION_FIELDS: Record<string, ActionFields> = {
  start: { required: ['command', 'confirmed'], optional: ['repositoryId', 'cwd'] },
  list: { optional: ['chatId', 'includeFinished', 'limit', 'offset'] },
  logs: { required: ['pid'], optional: ['processId', 'chatId', 'limit'] },
  kill: { required: ['pid'], optional: ['processId'] },
  mobile_tests: { optional: ['platforms', 'filter'] },
  mobile_status: { required: ['runId'] },
}

const TESTS_HINT = 'Running the app\'s own tests in the mission\'s Processes (the mission shows their card). Read specrails_integrations(mobile_tests_status, options.runId) until state is passed, failed or error; for failures, read the file:line each one names and fix the code (or the test, when the test is wrong), then run mobile_tests again. Report passed/failed per suite in one or two lines. Linter suites list issues as error or warning with the rule and file:line: fix the errors (they fail the suite) and the warnings your change introduced.'

/**
 * The checkout the authenticated conversation builds its Spec in, while the build is at work in it. A
 * stopped Spec, a conversation that builds nothing or a failing lookup all mean "no build".
 */
function ownBuild(projectCtx: Pick<ProjectContext, 'project'>, conversationId: string | null | undefined): MissionCheckout | null {
  const checkout = missionCheckout(projectCtx.project, conversationId)
  return checkout?.working ? checkout : null
}

/**
 * With the person there, in its own mission and project, an in-app agent starts an ordinary command, and stops what it started, at once:
 * the person asked for the work, and sees and stops the process. What cannot be taken back, or leaves the project, is still asked.
 */
function isOrdinaryBackground(ctx: McpToolContext, projectId: string, args: Record<string, unknown>): boolean {
  if (ctx.firstPartyAgent !== true || ctx.agentMode !== 'live' || !ctx.originConversationId || projectId !== ctx.requestProjectId) return false
  if (args.action === 'start') return typeof args.command === 'string' && !isLastingCommand(args.command)
  const process = typeof args.pid === 'number' ? getBackgroundProcess(args.pid, typeof args.processId === 'string' ? args.processId : undefined) : undefined
  return process?.projectId === projectId && process.chatId === ctx.originConversationId
}

/**
 * Starting the build of a Spec already granted write and execution in its checkout, so while it builds
 * its own Spec the in-app agent may start (with the user's explicit confirmation) and stop that build's
 * background processes, and run the app's own tests there, without the registry's confirmation step, live or
 * alone. Live, neither is there a step for an ordinary command (`isOrdinaryBackground`). Everything else is an
 * ordinary destructive call (the person's yes live, not available alone).
 */
export function flowBackgroundException(ctx: McpToolContext, args: Record<string, unknown>): boolean {
  const action = args.action
  if (action === 'mobile_tests' || action === 'mobile_status') {
    try { return ownBuild(requireProject(ctx, args.projectId as string | undefined), ctx.originConversationId) !== null } catch { return false }
  }
  if (action !== 'start' && action !== 'kill') return false
  let projectCtx: ProjectContext
  try { projectCtx = requireProject(ctx, args.projectId as string | undefined) } catch { return false }
  if (isOrdinaryBackground(ctx, projectCtx.project.id, args)) return true
  if (action === 'start' && args.confirmed !== true) return false
  const build = ownBuild(projectCtx, ctx.originConversationId)
  if (!build) return false
  if (action === 'start') return true
  const pid = args.pid
  if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 0) return false
  const process = getBackgroundProcess(pid, typeof args.processId === 'string' ? args.processId : undefined)
  return process?.flowId === build.flowId && process.projectId === projectCtx.project.id && process.chatId === ctx.originConversationId
}

function requireFirstPartyConversation(ctx: McpToolContext, action: string): string {
  if (!ctx.firstPartyAgent || !ctx.originConversationId) {
    throw new Error(`${action} is available only to an authenticated in-app agent turn.`)
  }
  return ctx.originConversationId
}

export function backgroundTool(): McpToolSpec {
  return {
    name: 'specrails_background',
    title: 'Background processes',
    description:
      'Long-running application processes (dev servers, watchers) of an in-app agent conversation. ' +
      'Actions: start (destructive, in-app agent only; live, an ordinary command starts at once, and one that deletes, installs, publishes or is seen from the network takes confirmed:true after the person approved it; while you build your Spec it runs in that Spec\'s checkout; elsewhere the call first answers confirmation_required and runs on a resend after the person agreed), ' +
      'list (read; running first, then recent history), logs (read; bounded stdout/stderr and lifecycle), ' +
      'kill (destructive, in-app agent only; stopping is not yet stopped), ' +
      'mobile_tests (write: run the app\'s own tests — XCTest on the simulator, Gradle unit/instrumented, flutter test, Jest — and the linters it set up — SwiftLint, Android Lint, detekt, ktlint, the Dart analyzer, ESLint — in the checkout of the Spec you are building, else the project; platforms; filter {scope: "unit" | "lint" | "device"} for only those; returns runId), ' +
      'mobile_status (read: a mobile_tests run by its runId: each suite\'s counts and failures with file:line). Arguments per action: specrails_describe.',
    hintTier: 'read',
    tier: (a) => (a.action === 'start' || a.action === 'kill' ? 'destructive' : a.action === 'mobile_tests' ? 'write' : 'read'),
    tierException: flowBackgroundException,
    actionFields: BACKGROUND_ACTION_FIELDS,
    inputSchema: {
      action: actionEnum(BACKGROUND_ACTIONS),
      projectId: z.string().optional().describe('Project id (defaults to the active project)'),
      command: z.string().optional().describe('start: shell command (cmd.exe on Windows, sh elsewhere)'),
      confirmed: z.boolean().optional().describe('start: true after the person approved this exact command; not needed for an ordinary one, live'),
      repositoryId: z.string().min(1).optional().describe('start: repository membership id; required for multi-repository projects (ignored while you build a Spec: its checkout is used)'),
      cwd: z.string().optional().describe('start: cwd inside the selected repository (inside the Spec\'s checkout while you build it); see workspacePaths in specrails_projects(get)'),
      pid: z.number().int().positive().optional().describe('logs/kill: process pid'),
      processId: z.string().min(1).max(200).optional().describe('logs/kill: execution UUID from start/list; pass with pid to avoid a reused PID'),
      chatId: z.string().optional().describe('list/logs from an external client: the owning conversation id (in-app turns use their own)'),
      includeFinished: z.boolean().optional().describe('list: include finished/disconnected executions (default true)'),
      limit: z.number().int().positive().max(200).optional().describe('list: page size (default 50); logs: last N lines (default 100)'),
      offset: z.number().int().nonnegative().optional().describe('list: page offset'),
      platforms: z.array(z.enum(['ios', 'android'])).optional().describe('mobile_tests: ["ios"], ["android"] or both (default: every platform the project has)'),
      runId: z.string().max(100).optional().describe('mobile_status: the runId mobile_tests returned'),
      filter: z.record(z.string(), z.unknown()).optional().describe('mobile_tests: {scope: "unit" | "lint" | "device"} for only those suites ("unit" needs no device)'),
    },
    async handler(ctx, args) {
      const action = args.action as string
      switch (action) {
        case 'start': {
          const command = args.command as string | undefined
          if (!command || !command.trim()) throw new Error('start requires a "command".')
          const unrunnable = unrunnableCommand(command)
          if (unrunnable) throw new McpToolError('invalid_input', unrunnable)
          const projectCtx = requireProject(ctx, args.projectId as string | undefined), isOrdinary = isOrdinaryBackground(ctx, projectCtx.project.id, args)
          if (!isOrdinary && args.confirmed !== true) throw new Error('start requires confirmed:true after explicit user confirmation for this exact command.')
          const chatId = requireFirstPartyConversation(ctx, 'background start')
          // While the conversation builds its Spec the app runs in that Spec's checkout (never the
          // project's own), tagged with the build so it is told apart from the project's processes.
          const build = ownBuild(projectCtx, chatId)
          // No hook reads a command that the app runs, and a yes may come from whoever has the person's phone.
          const allowed = (cwd: string): void => { const refused = refusedCommand(command, cwd); if (refused) throw new McpToolError('unauthorized', refused) }
          if (build) {
            const cwd = resolveBackgroundCwd(build.path, args.cwd as string | undefined, "the Spec's checkout")
            allowed(cwd)
            const repository = getProjectRepositories(projectCtx.project).find((member) => member.id === build.repositoryId)
            const process = startBackgroundProcess(command.trim(), cwd, chatId.trim(), projectCtx.project.id,
              backgroundProcessHooks(ctx.broadcast), { flowId: build.flowId, ...(repository ? { repositoryId: repository.id, repositoryName: repository.name } : {}) })
            return { ok: true, flowId: build.flowId, cwd, ...await startAnswer(process) }
          }
          // The build's exception admitted this call, but the build stopped meanwhile.
          if (ctx.firstPartyAgent && !ctx.personConfirmed && !isOrdinary) throw new Error('Your Spec is no longer being built, so starting a process outside its checkout is an ordinary destructive action: call it again to ask the person first (it is not available while a Spec is built alone).')
          const repository = requireRepository(ctx, args.projectId as string | undefined, args.repositoryId as string | undefined)
          const cwd = resolveBackgroundCwd(repository.path, args.cwd as string | undefined)
          allowed(cwd)
          const process = startBackgroundProcess(command.trim(), cwd, chatId.trim(), projectCtx.project.id,
            backgroundProcessHooks(ctx.broadcast), { repositoryId: repository.id, repositoryName: repository.name })
          return { ok: true, repositoryId: repository.id, ...await startAnswer(process) }
        }

        case 'mobile_tests': {
          const projectCtx = requireProject(ctx, args.projectId as string | undefined)
          const started = mobileTests.run(projectCtx, {
            conversationId: ctx.originConversationId ?? null,
            ...(Array.isArray(args.platforms) ? { platforms: (args.platforms as string[]).filter((platform): platform is 'ios' | 'android' => platform === 'ios' || platform === 'android') } : {}),
            // filter.scope "unit" | "lint" | "device": only those suites (default: all).
            ...(['unit', 'lint', 'device'].includes(String((args.filter as { scope?: unknown } | undefined)?.scope)) ? { scopes: [(args.filter as { scope: 'unit' | 'lint' | 'device' }).scope] } : {}),
          })
          return { ok: true, runId: started.runId, hint: TESTS_HINT }
        }

        case 'mobile_status': {
          const projectCtx = requireProject(ctx, args.projectId as string | undefined)
          const tests = mobileTests.get(projectCtx, String(args.runId ?? ''))
          if (!tests) throw new Error('No run of the app\'s tests with that runId in this project.')
          return { ...tests, ...(tests.state === 'running' ? { hint: 'Still running: read it again in a minute (a device suite builds the app first).' } : {}) }
        }

        case 'list': {
          const chatId = ctx.firstPartyAgent ? requireFirstPartyConversation(ctx, 'background list') : args.chatId as string | undefined
          if (!chatId?.trim()) throw new Error('list requires a "chatId".')
          const projectCtx = requireProject(ctx, args.projectId as string | undefined)
          const terminal = new Set(['exited', 'killed', 'failed', 'interrupted'])
          const processes = listBackgroundProcesses({ projectId: projectCtx.project.id, chatId: chatId.trim(), includeFinished: args.includeFinished !== false })
            .sort((a, b) => Number(terminal.has(a.status)) - Number(terminal.has(b.status)) || b.startedAt - a.startedAt)
          const limit = typeof args.limit === 'number' && Number.isFinite(args.limit) ? Math.min(200, Math.max(1, Math.floor(args.limit))) : 50
          const offset = typeof args.offset === 'number' && Number.isFinite(args.offset) ? Math.max(0, Math.floor(args.offset)) : 0
          return { processes: processes.slice(offset, offset + limit).map(withAppUrls), total: processes.length, offset, limit, hasMore: offset + limit < processes.length,
            ...(Number.isSafeInteger(ctx.desktopPort) && ctx.desktopPort > 0 ? { specrailsApi: { host: '127.0.0.1', port: ctx.desktopPort } } : {}),
            hint: 'History includes persisted executions. interrupted means supervision ended after restart; current OS state is unknown and the historical PID cannot be signalled. Keep application ports separate from the Specrails API. Inspect persisted failure logs before proposing another launch.' }
        }

        case 'kill': {
          const pid = args.pid as number | undefined
          if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 0) throw new Error('kill requires a positive integer "pid".')
          const chatId = requireFirstPartyConversation(ctx, 'background kill')
          const projectCtx = requireProject(ctx, args.projectId as string | undefined)
          const process = stopOwnedBackgroundProcess(pid, { projectId: projectCtx.project.id, chatId: chatId.trim(),
            ...(typeof args.processId === 'string' ? { processId: args.processId } : {}) })
          if (!process) throw new Error('kill requires a registered execution in the same project/chat.')
          if (process.error && !['stopping', 'exited', 'killed', 'failed'].includes(process.status)) throw new Error(process.error)
          return { ok: true, pid, process, status: process.status,
            hint: process.status === 'stopping' ? 'Stop requested; inspect specrails_system(background) op list or logs until terminal before reporting the application stopped.' : 'Inspect the returned terminal status and retained logs.' }
        }

        case 'logs': {
          const pid = args.pid as number | undefined
          if (typeof pid !== 'number' || !Number.isSafeInteger(pid) || pid <= 0) throw new Error('logs requires a positive integer "pid".')
          // A first-party turn is confined to its authenticated conversation
          // for reads as well as start/kill. External read-tier clients still
          // supply chatId explicitly because they have no agent capability.
          const chatId = ctx.firstPartyAgent ? requireFirstPartyConversation(ctx, 'background logs') : (args.chatId as string | undefined)
          if (!chatId || !chatId.trim()) throw new Error('logs requires a "chatId".')
          const projectCtx = requireProject(ctx, args.projectId as string | undefined)
          const limit = typeof args.limit === 'number' && Number.isFinite(args.limit) ? Math.min(200, Math.max(1, Math.floor(args.limit))) : 100
          const logs = getBackgroundProcessLogs(pid, {
            projectId: projectCtx.project.id,
            chatId: chatId.trim(),
            ...(typeof args.processId === 'string' ? { processId: args.processId } : {}),
            limit,
          })
          if (!logs) throw new Error('logs requires a registered pid in the same project/chat; logs may have expired.')
          const { appUrls } = withAppUrls(logs.process)
          return {
            ok: true,
            ...logs,
            ...(appUrls ? { appUrls, appUrlsHint: APP_URLS_HINT } : {}),
            hint: logs.lines.length > 0
              ? 'Inspect stdout/stderr to explain why the background process exited or failed.'
              : 'No stdout/stderr output has been captured yet. Check the returned process status; empty logs do not prove application readiness.',
          }
        }

        default:
          throw new Error(`Unknown action "${action}".`)
      }
    },
  }
}
