// Result-event normalisation and finalisation for AI CLI invocations.
//
// The API:
//
//   - finaliseInvocationResult(adapter, events, opts) — new contract used by
//     post-adapter managers. Walks an AdapterEvent stream, calls
//     `adapter.extractResult`, and falls back to the local pricing table
//     whenever the extracted result carries billable usage but no native
//     `total_cost_usd` (kill/abort/timeout paths included, for EVERY provider
//     — not just those with `capabilities.nativeCostUsd === false`). Returns
//     both the NormalisedResult and an `estimated` flag for the
//     `total_cost_usd_estimated` DB column.
//
// Spec: openspec/specs/multi-provider-architecture/spec.md
// Spec: openspec/changes/add-multi-provider-support/specs/project-spending/spec.md

import type { AdapterEvent, NormalisedResult, ProviderAdapter } from '../../../providers/types'
import { estimateCostUsd, estimateLocalCostUsd } from './pricing'
import { isLocalAdapter } from '../../../providers/local-adapter'

export type { NormalisedResult } from '../../../providers/types'

interface FinaliseOptions {
  /** Fallback model when the adapter's extractResult cannot determine it (e.g.
   *  codex does not surface the model in its stream events; the manager-level
   *  caller already knows it from the spawn args). */
  fallbackModel?: string
  /** Optional override for cost estimation (testing hook). When omitted, the
   *  module-level `estimateCostUsd` is used. */
  estimator?: typeof estimateCostUsd
  /** Wall-clock duration measured by the owning manager. Used only when the
   *  provider did not report a native duration (for example Kimi). */
  durationMs?: number
}

interface FinalisedInvocation {
  result: NormalisedResult
  /** True when `total_cost_usd` was filled in from the local pricing table
   *  rather than from a provider's native cost field. Drives the DB
   *  `total_cost_usd_estimated` flag and the analytics `~` badge. */
  estimated: boolean
}

/**
 * Finalise an AI invocation by walking the adapter's parsed events, stamping
 * the model when the adapter does not report one, and applying the local
 * pricing-table fallback when the adapter does not report `total_cost_usd`.
 */
export function finaliseInvocationResult(
  adapter: ProviderAdapter,
  events: readonly AdapterEvent[],
  opts: FinaliseOptions = {},
): FinalisedInvocation {
  return finaliseNormalisedResult(adapter, adapter.extractResult(events), opts)
}

/**
 * Same finalisation for a result that is already normalised (e.g. a turn
 * reported by Core's session runtime): model/duration stamping and the
 * native-cost-absent estimation rules, with identical null semantics.
 */
export function finaliseNormalisedResult(
  adapter: ProviderAdapter,
  result: NormalisedResult,
  opts: FinaliseOptions = {},
): FinalisedInvocation {
  const cloned: NormalisedResult = { ...result }

  // Stamp the model from the caller when the adapter did not derive one. The
  // adapter contract permits leaving `model` undefined; the manager knows the
  // model it spawned with.
  if (!cloned.model && opts.fallbackModel) {
    cloned.model = opts.fallbackModel
  }
  if (
    cloned.duration_ms == null &&
    typeof opts.durationMs === 'number' &&
    Number.isFinite(opts.durationMs)
  ) {
    cloned.duration_ms = Math.max(0, opts.durationMs)
  }

  let estimated = false
  // Guard: when the breakdown carries NO billable usage (every token field
  // undefined/0 — e.g. a codex/gemini turn aborted/crashed before its
  // `turn.completed` usage block), do NOT estimate. The estimator would return
  // the number `0` for a priced model, persisting `total_cost_usd=0,
  // estimated=1`, while the equivalent claude failure leaves NULL. Skipping it
  // keeps `total_cost_usd` undefined → persisted NULL, identical to claude, and
  // also avoids the misleading "no rate-card entry" warn below for a known
  // model that simply had no usage. (BUG-ANALYTICS-05.)
  // cache_create now counts as billable usage: claude rate-card entries price
  // cache writes, so a killed claude spawn whose captured usage is cache-write
  // heavy must still enter the estimation branch. Providers without a
  // cache-write tier still estimate a cache-create-only payload to null inside
  // estimateCostUsd, preserving the BUG-ANALYTICS-05 NULL shape.
  const hasBillableUsage =
    (cloned.tokens_in ?? 0) > 0 ||
    (cloned.tokens_out ?? 0) > 0 ||
    (cloned.tokens_cache_read ?? 0) > 0 ||
    (cloned.tokens_cache_create ?? 0) > 0
  // Estimate whenever the provider did NOT report a native cost for THIS
  // invocation — regardless of `capabilities.nativeCostUsd`. A claude spawn
  // killed before its terminal `result` event has billable usage (aggregated
  // from per-assistant-event snapshots) but no native cost; gating on the
  // capability flag left those rows NULL → $0 in every dashboard SUM
  // (COST-ACCOUNTING-AUDIT CRIT-1). A genuine native cost — including a
  // numeric 0 — still passes through untouched with estimated=false.
  const nativeCostAbsent = cloned.total_cost_usd === null || cloned.total_cost_usd === undefined
  // Local (OpenAI-compatible) engines are NEVER rate-card guessed: cost is the
  // connection's optional user-supplied rates (flagged estimated) or NULL —
  // honest "cost unknown", never $0 (design D9).
  if (isLocalAdapter(adapter)) {
    if (nativeCostAbsent && hasBillableUsage) {
      const computed = estimateLocalCostUsd(adapter.localConnection.rates, {
        tokens_in: cloned.tokens_in,
        tokens_out: cloned.tokens_out,
      })
      if (computed !== null) {
        cloned.total_cost_usd = computed
        estimated = true
      }
    }
    return { result: cloned, estimated }
  }
  if (nativeCostAbsent && hasBillableUsage) {
    const estimator = opts.estimator ?? estimateCostUsd
    const computed = estimator(adapter.id, cloned.model, {
      tokens_in: cloned.tokens_in,
      tokens_out: cloned.tokens_out,
      tokens_cache_read: cloned.tokens_cache_read,
      tokens_cache_create: cloned.tokens_cache_create,
      prompt_range: cloned.prompt_range,
    })
    if (computed !== null) {
      cloned.total_cost_usd = computed
      estimated = true
    } else if (cloned.model) {
      // Non-native-cost provider with a known model id but no pricing-table
      // entry → cost is persisted NULL and silently vanishes from totals.
      // Surface it so a new/renamed/drifted model id is caught fast (the fix
      // is to add the rate to server/modules/accounting/runtime/pricing.ts, per its quarterly-review
      // contract). We deliberately do NOT fabricate a fallback rate.
      console.warn(
        `[pricing] no rate-card entry for "${adapter.id}:${cloned.model}" — ` +
          `cost will be persisted NULL. Add it to server/modules/accounting/runtime/pricing.ts PRICING.`,
      )
    }
  }

  return { result: cloned, estimated }
}

// ─── Legacy single-event API ─────────────────────────────────────────────────
//
// Pre-adapter managers still call this with the single terminal event payload
// they captured. Behaviour identical to the implementation that lived here
// before; provider-specific branches preserved. Once all callsites migrate to
// `finaliseInvocationResult`, delete this and remove the import.

