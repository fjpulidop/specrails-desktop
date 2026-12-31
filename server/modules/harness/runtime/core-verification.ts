/**
 * Runs a verification in Core, the way Desktop reaches everything in Core: as a
 * process of its own (`specrails-core runtime verify --stdin`), with the request on
 * stdin and the progress and the outcome as JSON lines on stdout.
 */
import { spawn } from 'node:child_process'
import { dirname, relative, sep } from 'node:path'
import { createInterface } from 'node:readline'
import { findCoreAgentRuntimeCli } from '../../../core-runtime-entry'
import { resolveCoreNodeRuntime } from '../../../core-node-runtime'
import { treeKillSafe, windowsSpawnEnv } from '../../../util/win-spawn'
import { runPortLeases, withRunPortEnv } from '../../terminals/runtime/run-port-leases'
import { silenceLimit, type BaselineOutcome, type VerificationOutcome, type VerificationRequest } from '../domain/verification'
import { SpecRecordError } from '../../specs/domain/spec-record'
import { HarnessFailure } from './harness-failure'

interface CoreVerificationOptions { onProgress?: (line: string) => void; /** Cuts it, with everything it runs: it fails with the signal's reason. */ signal?: AbortSignal }
export interface CoreVerification {
  verify(request: VerificationRequest, options?: CoreVerificationOptions): Promise<VerificationOutcome>
  baseline(request: VerificationRequest, options?: CoreVerificationOptions): Promise<BaselineOutcome>
  /** The identity of the content as it is now. Runs nothing. */
  identify(workspace: VerificationRequest['workspace'], options?: CoreVerificationOptions): Promise<string>
}

/**
 * Core refused what the checkouts hold (`Candidate … : <path>`): another Git repository, a broken or
 * looping link, something that is not a plain file. It is the agent's to put right, so it is said as
 * a refusal naming the path in its checkout, never as a failure of Specrails.
 */
export function checkoutContentRefusal(message: string, repositories: ReadonlyArray<{ name?: string; path: string }>): SpecRecordError | undefined {
  const found = /^Candidate [^:]*: (.+)$/.exec(message.trim())
  if (!found) return undefined
  const absolute = found[1]!.replace(/[/\\]+$/, '')
  const repository = repositories.find(item => absolute === item.path || absolute.startsWith(item.path + sep))
  // Shown with `/` on every system: it is how the agent names paths in its checkout.
  const where = repository ? `${relative(repository.path, absolute).split(sep).join('/') || '.'}${repositories.length > 1 && repository.name ? ` in ${repository.name}` : ''}` : absolute
  return new SpecRecordError('checkout-content', `Your checkout holds ${where}, which cannot be part of the work: another Git repository, a broken or looping link, or something that is not a plain file (Core: ${message.trim()}). Move it out of the checkout (what you only read goes outside it), then call this again.`)
}

function run<T>(kind: 'verification-result' | 'verification-baseline' | 'verification-candidate', request: VerificationRequest, options: CoreVerificationOptions = {}): Promise<T> {
  const cli = findCoreAgentRuntimeCli()
  if (!cli) return Promise.reject(new HarnessFailure('The Core package Desktop is paired with was not found, so nothing can be verified.'))
  // The checks run with the checkout's own port block (`PORT`, `SPECRAILS_RUN_PORT_*`), as its build
  // session and its background processes do: two Specs verified at once never fight over one port.
  const checkout = request.workspace.repositories[0]?.path, silence = silenceLimit(request.state)
  const env = { ...windowsSpawnEnv(process.env), ...(silence && !process.env.SPECRAILS_VERIFY_IDLE_TIMEOUT_MS ? { SPECRAILS_VERIFY_IDLE_TIMEOUT_MS: String(silence) } : {}) }
  return runPortLeases.ensure(checkout).catch(() => null).then(() => new Promise<T>((resolve, reject) => {
    const { signal } = options
    if (signal?.aborted) { reject(signal.reason); return }
    const child = spawn(resolveCoreNodeRuntime(), [cli, 'verify', '--stdin', ...(kind === 'verification-baseline' ? ['--baseline'] : kind === 'verification-candidate' ? ['--identify'] : [])], { cwd: dirname(cli), env: withRunPortEnv(env, checkout), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    let outcome: T | undefined
    let stderr = ''
    // What Core says when it refuses the request itself (`runtime-result`, status failed).
    let refused: string | undefined
    let settled = false
    const cut = (): void => { if (child.pid) treeKillSafe(child.pid, 'SIGTERM'); finish(signal!.reason as Error) }
    const finish = (error?: Error): void => {
      if (settled) return
      settled = true
      signal?.removeEventListener('abort', cut)
      if (error) reject(error)
      else resolve(outcome as T)
    }
    signal?.addEventListener('abort', cut, { once: true })
    child.stderr.on('data', chunk => { stderr = (stderr + String(chunk)).slice(-4000) })
    createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', line => {
      if (!line.trim()) return
      let event: { type?: string; line?: string; outcome?: unknown; flakeHistory?: Record<string, unknown>; candidateHash?: unknown }
      try { event = JSON.parse(line) } catch { return }
      const failed = event as { type?: string; status?: string; error?: unknown }
      if (failed.type === 'runtime-result' && failed.status === 'failed') {
        refused = typeof failed.error === 'string' ? failed.error : failed.error && typeof failed.error === 'object' && typeof (failed.error as { message?: unknown }).message === 'string' ? (failed.error as { message: string }).message : JSON.stringify(failed.error)
        return
      }
      if (event.type === 'verification-progress' && typeof event.line === 'string') options.onProgress?.(event.line)
      else if (event.type === kind && kind === 'verification-candidate' && typeof event.candidateHash === 'string') outcome = event.candidateHash as T
      else if (event.type === kind && event.outcome) outcome = (kind === 'verification-result' ? { ...(event.outcome as object), ...(event.flakeHistory ? { flakeHistory: event.flakeHistory } : {}) } : event.outcome) as T
    })
    child.on('error', error => finish(new HarnessFailure(`Core could not be started to verify: ${error.message}`, error)))
    child.on('close', code => {
      if (outcome !== undefined) { finish(); return }
      if (refused) {
        finish(checkoutContentRefusal(refused, request.workspace.repositories) ?? new HarnessFailure(`The verification could not run: ${refused.slice(0, 600)}`))
        return
      }
      finish(new HarnessFailure(`The verification ended without a result (exit ${code ?? 'by signal'})${stderr.trim() ? `: ${stderr.trim().split('\n').slice(-3).join(' ').slice(0, 600)}` : '.'}`))
    })
    child.stdin.on('error', () => { /* the process ended before reading: `close` reports it */ })
    child.stdin.end(JSON.stringify(request))
  }))
}

export const coreVerification: CoreVerification = {
  verify: (request, options) => run<VerificationOutcome>('verification-result', request, options),
  baseline: (request, options) => run<BaselineOutcome>('verification-baseline', request, options),
  identify: (workspace, options) => run<string>('verification-candidate', { workspace }, options),
}
