/** The stretch of time a question about spending is of, with the clock of whoever asks. Reads nothing: whoever has no ledger asks the same. */
import type { AnalyticsOpts } from '../../../types'
import { isStartOfLocalDay, localDayOf, localDayWindow } from '../../../util/local-day'
import type { DayWindow } from './spent-elsewhere'

export type Period = '7d' | '30d' | '90d' | 'all' | 'custom'

// ─── One project ──────────────────────────────────────────────────────────────

interface ResolvedRange {
  from: string
  to: string
  prevFrom: string
  prevTo: string
}

/**
 * A `<input type="date">` custom bound is a bare `YYYY-MM-DD` local calendar
 * day, but `started_at` is a full UTC ISO instant (HIGH-7). Comparing
 * `'2026-07-02T09:15:00.000Z' <= '2026-07-02'` is FALSE, so every row started
 * on the range's end date was silently dropped. Normalise a bare date to the
 * UTC instant of the user's local day boundary; a full ISO instant (with a
 * 'T') is a precise instant and is kept verbatim.
 *
 * `edge='start'` → local-day 00:00:00.000 (inclusive lower bound).
 * `edge='end'`   → local-day 23:59:59.999 (inclusive upper bound, so the whole
 * final day is included under buildWhere's `started_at <= ?`).
 */
function normalizeCustomBound(raw: string, edge: 'start' | 'end', tzOffsetMinutes: number): string {
  if (raw.includes('T')) return raw // precise instant — keep verbatim
  const dayStartUtc = Date.parse(`${raw}T00:00:00Z`)
  if (Number.isNaN(dayStartUtc)) return raw
  // Shift the UTC-parsed day boundary back to the user's local wall clock: a
  // user at +120min asking for 2026-07-02 means [2026-07-01T22:00Z, 2026-07-02T22:00Z).
  const localStartUtc = dayStartUtc - tzOffsetMinutes * 60_000
  if (edge === 'start') return new Date(localStartUtc).toISOString()
  return new Date(localStartUtc + 86_400_000 - 1).toISOString()
}

/** With the stretch of the same length just before it, which it is compared with. */
export function resolveRange(filters: { period?: Period; from?: string; to?: string; tzOffsetMinutes?: number }, now: Date = new Date()): ResolvedRange {
  const period = filters.period ?? '30d'
  const tzOffset = filters.tzOffsetMinutes ?? 0
  // Only take the custom branch when BOTH dates parse — otherwise
  // `new Date(NaN).toISOString()` throws a RangeError (surfaced as a 500).
  // Unparseable custom dates fall through to the default 30d range below.
  const customFromMs = filters.from ? new Date(filters.from).getTime() : NaN
  const customToMs = filters.to ? new Date(filters.to).getTime() : NaN
  if (period === 'custom' && !Number.isNaN(customFromMs) && !Number.isNaN(customToMs)) {
    // HIGH-7: extend a bare-date 'to' to the end of its (local) day so rows
    // started on the final day are not dropped; 'from' anchors to day start.
    const fromBound = normalizeCustomBound(filters.from as string, 'start', tzOffset)
    const toBound = normalizeCustomBound(filters.to as string, 'end', tzOffset)
    const fromMs = new Date(fromBound).getTime()
    const span = new Date(toBound).getTime() - fromMs
    return {
      from: fromBound,
      to: toBound,
      prevFrom: new Date(fromMs - span).toISOString(),
      prevTo: fromBound,
    }
  }
  if (period === 'all') {
    return {
      from: '1970-01-01T00:00:00Z',
      to: now.toISOString(),
      prevFrom: '1970-01-01T00:00:00Z',
      prevTo: '1970-01-01T00:00:00Z',
    }
  }
  const days = period === '7d' ? 7 : period === '90d' ? 90 : 30
  const toMs = now.getTime()
  const fromMs = toMs - days * 86_400_000
  const prevFromMs = fromMs - days * 86_400_000
  return {
    from: new Date(fromMs).toISOString(),
    to: new Date(toMs).toISOString(),
    prevFrom: new Date(prevFromMs).toISOString(),
    prevTo: new Date(fromMs).toISOString(),
  }
}

// ─── The whole app ────────────────────────────────────────────────────────────

export interface DateBounds {
  from: string | null
  to: string | null
}

export function resolveBounds(opts: AnalyticsOpts): { current: DateBounds; label: string } {
  const now = new Date()

  if (opts.period === 'all') {
    return { current: { from: null, to: null }, label: 'All time' }
  }
  if (opts.period === 'custom') {
    // B42: from/to are unvalidated query params. A malformed date flows into
    // buildWhere's `new Date(bounds.to).toISOString()` and throws an unhandled
    // RangeError ("Invalid time value") → 500. Drop any unparseable bound (and
    // fall back to all-time when neither is valid) instead of crashing.
    const validFrom = opts.from && !Number.isNaN(Date.parse(opts.from)) ? opts.from : null
    const validTo = opts.to && !Number.isNaN(Date.parse(opts.to)) ? opts.to : null
    return {
      current: { from: validFrom, to: validTo },
      label: validFrom || validTo ? `${validFrom ?? '…'} to ${validTo ?? '…'}` : 'All time',
    }
  }

  // Local days, the same basis as "today" (localDayWindow) and the spend caps:
  // from the local midnight `days` days ago to the next local midnight (exclusive).
  const days = opts.period === '7d' ? 7 : opts.period === '30d' ? 30 : 90
  const from = new Date(now.getFullYear(), now.getMonth(), now.getDate() - days).toISOString()
  const to = localDayWindow(now).to
  const label = opts.period === '7d' ? 'Last 7 days'
    : opts.period === '30d' ? 'Last 30 days'
    : 'Last 90 days'

  return { current: { from, to }, label }
}

/** The whole days of a window, for what is told by days. A date-only bound is its day. */
export function daysWithin({ from, to }: DateBounds): DayWindow {
  const start = from?.includes('T') ? new Date(from) : null, end = to?.includes('T') ? new Date(to) : null
  return {
    from: start ? localDayOf(isStartOfLocalDay(start) ? start : new Date(start.getFullYear(), start.getMonth(), start.getDate() + 1)) : from?.slice(0, 10) ?? '0000-01-01',
    to: end ? localDayOf(new Date(end.getTime() - 1)) : to?.slice(0, 10) ?? '9999-12-31',
  }
}
