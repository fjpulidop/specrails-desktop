/**
 * Runs a verification in Core, the way Desktop reaches everything in Core: as a
 * process of its own (`specrails-core runtime verify --stdin`), with the request on
 * stdin and the progress and the outcome as JSON lines on stdout.
 */
import { spawn } from 'node:child_process'
import { dirname } from 'node:path'
import { createInterface } from 'node:readline'
import { findCoreAgentRuntimeCli } from '../../../core-runtime-entry'
import { resolveCoreNodeRuntime } from '../../../core-node-runtime'
import { windowsSpawnEnv } from '../../../util/win-spawn'
import type { BaselineOutcome, VerificationOutcome, VerificationRequest } from '../domain/verification'
import { HarnessFailure } from './harness-failure'

export interface CoreVerificationOptions { signal?: AbortSignal; onProgress?: (line: string) => void }
export interface CoreVerification {
  verify(request: VerificationRequest, options?: CoreVerificationOptions): Promise<VerificationOutcome>
  baseline(request: VerificationRequest, options?: CoreVerificationOptions): Promise<BaselineOutcome>
  /** The identity of the content as it is now. Runs nothing. */
  identify(workspace: VerificationRequest['workspace'], options?: CoreVerificationOptions): Promise<string>
}

function run<T>(kind: 'verification-result' | 'verification-baseline' | 'verification-candidate', request: VerificationRequest, options: CoreVerificationOptions = {}): Promise<T> {
  const cli = findCoreAgentRuntimeCli()
  if (!cli) return Promise.reject(new HarnessFailure('The Core package Desktop is paired with was not found, so nothing can be verified.'))
  return new Promise<T>((resolve, reject) => {
    const child = spawn(resolveCoreNodeRuntime(), [cli, 'verify', '--stdin', ...(kind === 'verification-baseline' ? ['--baseline'] : kind === 'verification-candidate' ? ['--identify'] : [])], { cwd: dirname(cli), env: windowsSpawnEnv(process.env), stdio: ['pipe', 'pipe', 'pipe'], windowsHide: true })
    let outcome: T | undefined
    let stderr = ''
    let settled = false
    const cancel = (): void => { try { child.kill('SIGTERM') } catch { /* already gone */ } }
    const finish = (error?: Error): void => {
      if (settled) return
      settled = true
      options.signal?.removeEventListener('abort', cancel)
      if (error) reject(error)
      else resolve(outcome as T)
    }
    options.signal?.addEventListener('abort', cancel, { once: true })
    child.stderr.on('data', chunk => { stderr = (stderr + String(chunk)).slice(-4000) })
    createInterface({ input: child.stdout, crlfDelay: Infinity }).on('line', line => {
      if (!line.trim()) return
      let event: { type?: string; line?: string; outcome?: unknown; flakeHistory?: Record<string, unknown>; candidateHash?: unknown }
      try { event = JSON.parse(line) } catch { return }
      if (event.type === 'verification-progress' && typeof event.line === 'string') options.onProgress?.(event.line)
      else if (event.type === kind && kind === 'verification-candidate' && typeof event.candidateHash === 'string') outcome = event.candidateHash as T
      else if (event.type === kind && event.outcome) outcome = (kind === 'verification-result' ? { ...(event.outcome as object), ...(event.flakeHistory ? { flakeHistory: event.flakeHistory } : {}) } : event.outcome) as T
    })
    child.on('error', error => finish(new HarnessFailure(`Core could not be started to verify: ${error.message}`, error)))
    child.on('close', code => {
      if (outcome !== undefined) { finish(); return }
      finish(new HarnessFailure(`The verification ended without a result (exit ${code ?? 'by signal'})${stderr.trim() ? `: ${stderr.trim().split('\n').slice(-3).join(' ').slice(0, 600)}` : '.'}`))
    })
    child.stdin.on('error', () => { /* the process ended before reading: `close` reports it */ })
    child.stdin.end(JSON.stringify(request))
    if (options.signal?.aborted) cancel()
  })
}

export const coreVerification: CoreVerification = {
  verify: (request, options) => run<VerificationOutcome>('verification-result', request, options),
  baseline: (request, options) => run<BaselineOutcome>('verification-baseline', request, options),
  identify: (workspace, options) => run<string>('verification-candidate', { workspace }, options),
}
