// One model call with no tools: a question in, text out. Used where Specrails asks a
// model for a judgement of its own (the fresh reader of an Intent), never to act.
// Works with every provider through its CLI adapter, the same way for all of them.

import { createInterface } from 'readline'
import treeKill from 'tree-kill'
import { getAdapter } from '../../../providers'
import { buildProviderEnv, parseStreamEvents, pureOutputToolPolicy, reasoningEffortsForModel } from '../../../providers/runtime'
import type { AdapterEvent, ReasoningEffort, SpawnOptions } from '../../../providers/types'
import { spawnAiCli } from '../../../util/cli-prompt'
import { trackTransientChild } from '../../../transient-children'
import { resolveProjectExecution } from '../../../workspace-resolution'
import { finaliseInvocationResult } from '../../accounting/runtime/result-event'

const PURE_MODEL_TIMEOUT_MS = 120_000
const MAX_OUTPUT_CHARS = 32_000

export interface PureModelRequest {
  /** What the call is for, in errors and logs. */
  label: string
  timeoutMs?: number
  projectId: string
  project: { slug: string; path: string }
  provider: string
  model: string
  /** How much it thinks before it answers. Absent, or one that this model does not take: what is usual for it. */
  effort?: ReasoningEffort
  systemPrompt: string
  userPrompt: string
  signal?: AbortSignal
}

export interface PureModelUsage {
  model: string
  provider: string
  costUsd: number | null
  costEstimated: boolean
  tokensIn: number | null
  tokensOut: number | null
  tokensCacheRead?: number
  tokensCacheCreate?: number
  durationMs: number
}

export interface PureModelResult extends PureModelUsage {
  text: string
}

/** Error raised by the runner; `partial` carries usage billed before failing. `timedOut`: the provider had not answered in time. */
export class PureModelError extends Error {
  constructor(message: string, readonly partial?: PureModelUsage, readonly timedOut = false) {
    super(message)
    this.name = 'PureModelError'
  }
}

export type PureModelRunner = (request: PureModelRequest) => Promise<PureModelResult>

export const runPureModel: PureModelRunner = (request) => {
  const adapter = getAdapter(request.provider)
  const toolPolicy = pureOutputToolPolicy(adapter)
  if (!toolPolicy) return Promise.reject(new PureModelError(`provider_tool_policy_unsupported:${adapter.id}:pure-output`))
  const startedAt = Date.now()
  const options: SpawnOptions = {
    prompt: adapter.capabilities.systemPromptArg ? request.userPrompt : `${request.systemPrompt}\n\n${request.userPrompt}`,
    systemPrompt: adapter.capabilities.systemPromptArg ? request.systemPrompt : undefined,
    model: request.model,
    maxTurns: 1,
    toolPolicy,
    ...(request.effort && reasoningEffortsForModel(adapter, request.model).includes(request.effort) ? { reasoning_effort: request.effort } : {}),
  }
  const args = adapter.buildArgs('spec-gen', options)
  // Same cwd/env contract as spec generation (relocated ⇒ workspace).
  const exec = resolveProjectExecution({ slug: request.project.slug, path: request.project.path })
  let env: NodeJS.ProcessEnv = process.env
  if (exec.relocated) {
    env = { ...process.env, ...exec.env }
    if (adapter.id === 'gemini') env = { ...env, GEMINI_CLI_TRUST_WORKSPACE: 'true' }
  }
  const child = spawnAiCli(adapter.binary, args, {
    env: buildProviderEnv(adapter, options, env),
    stdio: ['ignore', 'pipe', 'pipe'],
    cwd: exec.cwd,
  })
  trackTransientChild(request.projectId, child)

  return new Promise<PureModelResult>((resolve, reject) => {
    const events: AdapterEvent[] = []
    let text = ''
    let stderr = ''
    let providerError: string | null = null
    let settled = false

    const usage = (): PureModelUsage | undefined => {
      if (events.length === 0) return undefined
      try {
        const { result, estimated } = finaliseInvocationResult(adapter, events, { fallbackModel: request.model })
        return {
          model: result.model ?? request.model,
          provider: adapter.id,
          costUsd: result.total_cost_usd ?? null,
          costEstimated: estimated,
          tokensIn: result.tokens_in ?? null,
          tokensOut: result.tokens_out ?? null,
          tokensCacheRead: result.tokens_cache_read,
          tokensCacheCreate: result.tokens_cache_create,
          durationMs: result.duration_ms ?? (Date.now() - startedAt),
        }
      } catch { return undefined }
    }
    const kill = (): void => {
      if (child.pid) {
        try { treeKill(child.pid, 'SIGTERM') } catch { /* best effort */ }
      } else {
        try { child.kill('SIGTERM') } catch { /* best effort */ }
      }
    }
    const fail = (message: string, killChild = false, timedOut = false): void => {
      if (settled) return
      settled = true
      clearTimeout(timer)
      request.signal?.removeEventListener('abort', onAbort)
      if (killChild) kill()
      reject(new PureModelError(message, usage(), timedOut))
    }
    const timeoutMs = request.timeoutMs ?? PURE_MODEL_TIMEOUT_MS
    const onAbort = (): void => fail(`${request.label} aborted`, true)
    const timer = setTimeout(() => fail(`${request.label} timed out after ${timeoutMs} ms`, true, true), timeoutMs)
    if (typeof timer.unref === 'function') timer.unref()
    request.signal?.addEventListener('abort', onAbort, { once: true })

    child.stderr?.on('data', (chunk: Buffer | string) => {
      stderr = (stderr + chunk.toString()).slice(-4096)
    })
    if (!child.stdout) { fail(`${request.label}: the provider gave no output stream`, true); return }
    const reader = createInterface({ input: child.stdout, crlfDelay: Infinity })
    reader.on('line', (line: string) => {
      if (settled) return
      for (const ev of parseStreamEvents(adapter, line)) {
        events.push(ev)
        if (events.length > 1000) events.shift()
        if (ev.kind === 'error') providerError = ev.message
        if (ev.kind === 'result' && ev.isError) providerError = String(ev.payload.result ?? 'Provider returned an error result')
        if (ev.kind === 'text-delta') text += ev.text
      }
      if (text.length > MAX_OUTPUT_CHARS) fail(`${request.label}: the answer exceeded the limit`, true)
    })
    child.on('error', (err) => fail(err.message))
    child.on('close', (code) => {
      if (settled) return
      // A provider that ends badly usually said why in its own result (an expired login, a refused request): that is what gets reported.
      if (code !== 0) { fail(providerError ? providerError.slice(0, 500) : `${adapter.binary} exit code=${code}${stderr ? `; stderr=${stderr.slice(-300)}` : ''}`); return }
      if (providerError) { fail(providerError.slice(0, 500)); return }
      if (!text.trim()) { fail(`${request.label}: the provider returned no text`); return }
      settled = true
      clearTimeout(timer)
      request.signal?.removeEventListener('abort', onAbort)
      const final = usage() ?? {
        model: request.model, provider: adapter.id, costUsd: null, costEstimated: false,
        tokensIn: null, tokensOut: null, durationMs: Date.now() - startedAt,
      }
      resolve({ ...final, text })
    })
    if (request.signal?.aborted) onAbort()
  })
}
