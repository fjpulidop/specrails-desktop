import {
  applyDisclosurePatch, baselineFor, effectiveLevel, isInterfaceLevel, parseConcepts, parseHints, resolveDisclosure, showEverything, totalsOf,
  CONCEPT_HINTS,
  type DisclosurePatch, type DisclosureSettings, type DisclosureView, type InterfaceBaseline, type UsageTotals,
} from './domain'
import type { DisclosureDeps } from './ports'

/** Where each value lives in `desktop_settings` (no table of its own). */
export const DISCLOSURE_KEYS = {
  level: 'interface_level',
  baseline: 'interface_baseline',
  revealed: 'interface_revealed',
  hintsSeen: 'interface_hints_seen',
} as const

/**
 * The install's baseline, written once: the first read decides whether this
 * install was already in use (projects or missions), so an upgrade never hides
 * anything. An existing install has also met every concept, so its hints start
 * as seen.
 */
export function ensureBaseline(deps: DisclosureDeps): InterfaceBaseline {
  const stored = deps.settings.get(DISCLOSURE_KEYS.baseline)
  if (stored === 'new' || stored === 'existing') return stored
  const baseline = baselineFor(deps.usage.install())
  if (baseline === 'existing' && deps.settings.get(DISCLOSURE_KEYS.hintsSeen) === undefined) {
    deps.settings.set(DISCLOSURE_KEYS.hintsSeen, JSON.stringify(CONCEPT_HINTS))
  }
  deps.settings.set(DISCLOSURE_KEYS.baseline, baseline)
  return baseline
}

function readSettings(deps: DisclosureDeps): DisclosureSettings {
  const level = deps.settings.get(DISCLOSURE_KEYS.level)
  return {
    level: isInterfaceLevel(level) ? level : null,
    revealed: parseConcepts(deps.settings.get(DISCLOSURE_KEYS.revealed)),
    hintsSeen: parseHints(deps.settings.get(DISCLOSURE_KEYS.hintsSeen)),
  }
}

/**
 * The person's interface: the setting, the baseline and, under the guided
 * level, which concepts show and why. Usage is read only when it decides
 * something (or when asked: MCP and Settings show it).
 */
export function readDisclosure(deps: DisclosureDeps, opts: { withUsage?: boolean } = {}): DisclosureView {
  const baseline = ensureBaseline(deps)
  const settings = readSettings(deps)
  const level = settings.level ?? 'auto'
  const guided = effectiveLevel(level, baseline) === 'guided'
  let usage: UsageTotals | null = null
  let unreadable = false
  if (opts.withUsage === true || guided) {
    try { usage = totalsOf(deps.usage.usage()) } catch { unreadable = true }
  }
  const view = resolveDisclosure({
    level,
    levelSource: settings.level ? 'app' : 'default',
    baseline,
    revealed: settings.revealed,
    hintsSeen: settings.hintsSeen,
    usage,
  })
  // Never hide on a failed read: without usage the guided level cannot tell what is in use.
  return unreadable && guided ? showEverything(view) : view
}

/** Applies a (validated) patch and answers the fresh view. */
export function updateDisclosure(deps: DisclosureDeps, patch: DisclosurePatch, opts: { withUsage?: boolean } = {}): DisclosureView {
  ensureBaseline(deps)
  const current = readSettings(deps)
  const next = applyDisclosurePatch(current, patch)
  if (patch.level !== undefined && next.level) deps.settings.set(DISCLOSURE_KEYS.level, next.level)
  if (patch.reveal !== undefined || patch.revealed !== undefined) deps.settings.set(DISCLOSURE_KEYS.revealed, JSON.stringify(next.revealed))
  if (patch.seeHints !== undefined || patch.hintsSeen !== undefined) deps.settings.set(DISCLOSURE_KEYS.hintsSeen, JSON.stringify(next.hintsSeen))
  return readDisclosure(deps, opts)
}
