// ─── The mission's run strip ──────────────────────────────────────────────────
// ONE strip above the composer is the single live representation of what a
// mission is building: the runs a mission extension supplies (its Spec, its
// plan). It shows one run at a time (the most urgent: waiting for you ›
// failed › running › paused, unless the person picked another in the
// switcher) as a status mark, where it stands in plain words and the
// extension's own figures.
// A primary action appears only when the run needs the person. The run's card
// DECLARES it (run-primary.tsx: id, label, kind, handler). A `local` action
// runs in one click, in place; an `outward` one (anything other people see or
// that spends money on new work) is never fired from here: the strip opens the
// panel with focus on the card's own control.
//
// The strip never swaps the run it shows while the person uses it (panel open,
// focus inside, a run picked in the switcher). A run that starts needing the
// person meanwhile is marked in the switcher ("needs you") and announced.
// Only an idle strip follows urgency on its own.
//
// Clicking the strip opens the run's full card as a panel anchored ABOVE the
// strip, over the conversation (not a modal: Esc or a click in the
// conversation closes it, focus returns to the strip). One that opens by
// itself leaves the keyboard to whoever is writing. The cards stay mounted
// while hidden: they declare the run's primary action the strip offers.
// State changes are announced politely.
//
// Keyboard (run-strip-keys.ts), scoped to this mission: ⌥R jumps here (again:
// details), ⌥[ / ⌥] switch runs outside text fields, Esc returns to where ⌥R
// came from and ←/→ move along the switcher.

import { useCallback, useEffect, useId, useLayoutEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { motion } from 'motion/react'
import { useReducedMotion } from '../../../hooks/useReducedMotion'
import { ChevronUp } from 'lucide-react'
import { cn } from '../../../lib/utils'
import { keyboardLabel } from '../../../lib/keyboard-label'
import { useAgentChat } from '../context/AgentChatContext'
import { modeAccent, useMissionExtensions, useMissionLiveRuns, type MissionLiveRun, type MissionModeBadge } from '../context/MissionExtensionsContext'
import {
  heldStripKey, urgencyRank, newlyUrgentKey, pickStripRun, readStripPick, urgencyOfTone, writeStripPick,
  type MissionRunTone, type MissionRunUrgency,
} from './mission-run-strip'
import { bestRunPrimary, PRIMARY_ACTION, RunPrimaryScope, type RunPrimaryAction, type RunPrimaryRegistry } from './run-primary'
import { isTextEntry, registerRunStrip, RUN_STRIP_ARIA_KEYS, RUN_STRIP_KEYS } from './run-strip-keys'
import { RunStateGlyph } from '../../../components/ui/run-state/run-state-glyph'
import { runStateLook, type RunState } from '../../../components/ui/run-state/run-state'
import { missionToneRunState } from '../lib/mission-run-state'

/** The strip's primary action style (the shared primary recipe) — extensions reuse it. */
const RUN_STRIP_PRIMARY = PRIMARY_ACTION

/** A quiet control inside the strip (switcher, overflow). Type rule: strip
 *  text and controls are 12px; only compact chips/pills may stay 11px (≥/70). */
const QUIET_CONTROL =
  'inline-flex h-6 shrink-0 items-center gap-1 rounded-md px-1.5 text-label text-muted-foreground transition-colors hover:bg-surface hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary/50'

interface StripEntry {
  key: string
  label: string
  tone: MissionRunTone
  /** What the run's mark shows (the status vocabulary); the tone keeps ranking urgency. */
  state: RunState
  urgency: MissionRunUrgency
  /** Running without current activity: no pulse. */
  quiet: boolean
  /** The run's mode, when its extension has one: its mark while running. */
  mode: MissionModeBadge | null
  headline: ReactNode
  /** What the run is about: shown while its panel, which says how it stands, is open. */
  title: string | null
  /** The headline as text (announcements, switcher titles). */
  headlineText: string
  meta: ReactNode | null
  /** The run may offer a primary action (its card declares which one). */
  wantsPrimary: boolean
  panel: ReactNode | null
  autoOpenToken: string | null
  autoFoldToken: string | null
  attributes: Readonly<Record<string, string>>
  announcement: string | null
}

const MARK_CLASS = 'h-3.5 w-3.5 shrink-0'

/** The status mark: the state's shape from the status vocabulary, never color
 *  alone. A run with a mode keeps the mode's icon in the mode's color in every
 *  state, with the state's shape on it as a small badge (the working lamp
 *  while it runs). */
function StatusMark({ tone, state, quiet, mode }: { tone: MissionRunTone; state: RunState; quiet: boolean; mode: MissionModeBadge | null }) {
  if (mode?.icon) {
    const Icon = mode.icon
    return (
      <span className="relative inline-flex h-3.5 w-3.5 shrink-0 items-center justify-center" style={{ color: modeAccent(mode) }} data-testid="mission-run-strip-mode-mark" data-tone={tone} data-run-state={state} aria-hidden>
        <Icon className="h-3.5 w-3.5" aria-hidden />
        <span className="absolute -bottom-1 -right-1 inline-flex h-2.5 w-2.5 items-center justify-center rounded-full bg-card" data-testid="mission-run-strip-state-badge">
          <RunStateGlyph state={state} quiet={quiet} size="xs" className="h-2 w-2 [&>svg]:h-2 [&>svg]:w-2" />
        </span>
      </span>
    )
  }
  return <RunStateGlyph state={state} quiet={quiet} size="sm" className={MARK_CLASS} />
}

/** The switcher's small state mark: the same shape per state as the strip mark (never color alone). */
function StateDot({ state }: { state: RunState }) {
  return <RunStateGlyph state={state} quiet size="xs" />
}

/** A run that started needing the person while another was shown: a dot AND words. */
function NeedsYouMark() {
  const { t } = useTranslation('agent')
  return (
    <span className="inline-flex shrink-0 items-center gap-1 font-medium text-accent-primary" data-testid="mission-run-strip-needs-you">
      <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-accent-primary" />
      {t('runStrip.needsYou')}
    </span>
  )
}

/** Launching: the data slots exist but have nothing yet. */
function MetaSkeleton() {
  return (
    <span className="inline-flex items-center gap-1.5" data-testid="mission-run-strip-skeleton" aria-hidden>
      <span className="h-2 w-8 rounded-full bg-foreground/10 motion-safe:animate-pulse" />
      <span className="h-2 w-10 rounded-full bg-foreground/10 motion-safe:animate-pulse" />
    </span>
  )
}

interface AgentRunStripProps {
  conversationId: string
  projectId: string | null
  inline: boolean
}

export function AgentRunStrip({ conversationId, projectId, inline }: AgentRunStripProps) {
  const { t } = useTranslation('agent')
  const reduced = useReducedMotion()
  const { useRunAttention } = useMissionExtensions()
  // The extension derives its runs' attention app-wide: the strip leaves it be.
  const attentionOwnedElsewhere = !!useRunAttention
  const liveRuns = useMissionLiveRuns({ conversationId, projectId, inline })
  const { reportRunAttention } = useAgentChat()

  const entries = useMemo<StripEntry[]>(() => liveRuns.map(stripEntry), [liveRuns])
  const entriesRef = useRef(entries)
  entriesRef.current = entries

  // A run that waits for the person (decision or failure) feeds the mission
  // list's attention dot; a calm state does not. Reported from here only for an
  // extension WITHOUT an app-wide source (`useRunAttention`): that source stays
  // live while the mission is closed, which a strip cannot (it reports only
  // while mounted).
  const reported = useRef(new Map<string, string>())
  const attentionSignature = attentionOwnedElsewhere ? '' : entries
    .map((entry) => `${entry.key}=${entry.urgency === 'decision' || entry.urgency === 'failed' ? entry.urgency : 0}`).join('|')
  useEffect(() => {
    if (!reportRunAttention) return
    const now = new Map<string, boolean | 'decision' | 'failed'>()
    if (!attentionOwnedElsewhere) {
      for (const entry of entriesRef.current) now.set(entry.key, entry.urgency === 'decision' || entry.urgency === 'failed' ? entry.urgency : false)
    }
    for (const [key, owner] of reported.current) {
      if (owner === conversationId && !now.has(key)) reportRunAttention(conversationId, key, false)
    }
    reported.current = new Map()
    for (const [key, needs] of now) {
      reportRunAttention(conversationId, key, needs)
      reported.current.set(key, conversationId)
    }
  }, [attentionSignature, attentionOwnedElsewhere, conversationId, reportRunAttention])

  // ── Which run shows ───────────────────────────────────────────────────────────
  // The person's pick (switcher), the open panel and focus inside the strip
  // each HOLD the shown run; with none of them the strip is idle and shows the
  // most urgent run.
  const [pick, setPick] = useState<string | null>(() => readStripPick(conversationId))
  const [openKey, setOpenKey] = useState<string | null>(null)
  const [focusKey, setFocusKey] = useState<string | null>(null)
  useEffect(() => { setPick(readStripPick(conversationId)); setOpenKey(null); setFocusKey(null) }, [conversationId])
  const choose = useCallback((key: string | null) => {
    writeStripPick(conversationId, key)
    setPick(key)
  }, [conversationId])
  const liveKeys = entries.map((entry) => entry.key)
  const held = heldStripKey(liveKeys, { pick, open: openKey, focus: focusKey })
  const selected = pickStripRun(entries, held)

  // Runs that started needing the person while the strip was held on another.
  const [needsYou, setNeedsYou] = useState<ReadonlySet<string>>(() => new Set())
  const [needsYouNotice, setNeedsYouNotice] = useState<{ key: string; seq: number } | null>(null)
  const urgencies = useRef(new Map<string, MissionRunUrgency>())
  const urgencySignature = entries.map((entry) => `${entry.key}=${entry.urgency}`).join('|')
  useEffect(() => {
    const newly = newlyUrgentKey(urgencies.current, entries)
    urgencies.current = new Map(entries.map((entry) => [entry.key, entry.urgency]))
    setNeedsYou((current) => {
      const next = new Set([...current].filter((key) => entries.some((entry) => entry.key === key && (entry.urgency === 'decision' || entry.urgency === 'failed'))))
      if (newly && held && newly !== selected?.key) next.add(newly)
      return next.size === current.size && [...next].every((key) => current.has(key)) ? current : next
    })
    if (newly && held && newly !== selected?.key) setNeedsYouNotice((n) => ({ key: newly, seq: (n?.seq ?? 0) + 1 }))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the signature
  }, [urgencySignature])
  // Showing a marked run clears its mark.
  const selectedKey = selected?.key ?? null
  useEffect(() => {
    if (!selectedKey) return
    setNeedsYou((current) => {
      if (!current.has(selectedKey)) return current
      const next = new Set(current)
      next.delete(selectedKey)
      return next
    })
  }, [selectedKey])

  // ── Primary actions: what each run's card declares (run-primary.tsx) ──────────
  const declared = useRef(new Map<string, Map<symbol, RunPrimaryAction>>())
  const registries = useRef(new Map<string, RunPrimaryRegistry>())
  const [, setPrimaryVersion] = useState(0)
  const registryFor = useCallback((key: string): RunPrimaryRegistry => {
    let registry = registries.current.get(key)
    if (!registry) {
      const bump = (): void => setPrimaryVersion((n) => n + 1)
      registry = {
        set: (owner, action) => {
          let actions = declared.current.get(key)
          if (!actions) { actions = new Map(); declared.current.set(key, actions) }
          const before = actions.get(owner)
          actions.set(owner, action)
          if (!before || before.id !== action.id || before.label !== action.label || before.kind !== action.kind
            || before.rank !== action.rank || before.disabled !== action.disabled) bump()
        },
        remove: (owner) => {
          if (declared.current.get(key)?.delete(owner)) bump()
        },
      }
      registries.current.set(key, registry)
    }
    return registry
  }, [])
  const primaryOf = (key: string): RunPrimaryAction | null => bestRunPrimary(declared.current.get(key)?.values() ?? [])

  // ── Panel ─────────────────────────────────────────────────────────────────────
  const open = openKey !== null
  const panelId = useId()
  const toggleRef = useRef<HTMLButtonElement | null>(null)
  const panelRef = useRef<HTMLDivElement | null>(null)
  const panelsRef = useRef<HTMLDivElement | null>(null)
  const stripRef = useRef<HTMLDivElement | null>(null)
  const panelOpen = open && !!selected?.panel
  /** The panel takes the focus as soon as it shows: once for each time that it is asked for. */
  const [takesFocus, setTakesFocus] = useState(false)
  const [pendingOutward, setPendingOutward] = useState<string | null>(null)

  const openPanel = useCallback((key: string, focus = true) => {
    setOpenKey(key)
    setTakesFocus(focus)
  }, [])
  const closePanel = useCallback((restoreFocus: boolean) => {
    setOpenKey(null)
    setTakesFocus(false)
    if (restoreFocus) toggleRef.current?.focus()
  }, [])

  // Focus moves into the panel, unless it opened by itself while they were writing.
  useEffect(() => {
    if (!takesFocus || !panelOpen) return
    const frame = requestAnimationFrame(() => {
      setTakesFocus(false)
      try { panelRef.current?.focus({ preventScroll: true }) } catch { panelRef.current?.focus() }
    })
    return () => cancelAnimationFrame(frame)
  }, [takesFocus, panelOpen])

  // Auto-fold (what goes on now is in the conversation it covers), each time a run it was shown for has another token. Before
  // auto-open: what asks to be seen at that moment stays in front.
  const foldTokens = useRef(new Map<string, string | null>())
  const foldSignature = entries.map((entry) => `${entry.key}=${entry.autoFoldToken ?? ''}`).join('|')
  useEffect(() => {
    const before = foldTokens.current
    foldTokens.current = new Map(entries.map((entry) => [entry.key, entry.autoFoldToken]))
    const shown = entries.find((entry) => entry.key === openKey)
    if (!shown?.autoFoldToken || !before.has(shown.key) || before.get(shown.key) === shown.autoFoldToken) return
    // What they pressed goes away with it, and the focus with it: it stays on the strip, right below.
    const focused = document.activeElement
    closePanel(!focused || focused === document.body || !!panelRef.current?.contains(focused))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the tokens
  }, [foldSignature])

  // Auto-open (a run whose panel asks to be seen): once per token. Of several at once, the one the strip shows.
  const seenTokens = useRef(new Set<string>())
  const tokenSignature = entries.map((entry) => entry.autoOpenToken ?? '').join('|')
  useEffect(() => {
    const asking = entries.filter(({ autoOpenToken }) => autoOpenToken && !seenTokens.current.has(autoOpenToken)), entry = pickStripRun(asking, null)
    for (const { autoOpenToken } of asking) seenTokens.current.add(autoOpenToken!)
    if (!entry) return
    // It asks again because of what they are doing in it: they go on from where they are. In the panel of another one they stay there: it is beside it.
    const active = document.activeElement, isInside = !!panelRef.current?.contains(active)
    if (isInside && openKey !== null && openKey !== entry.key) return
    openPanel(entry.key, !isTextEntry(active) && !isInside)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the tokens
  }, [tokenSignature])

  // A click in the conversation closes the panel (it is not a modal). Portaled
  // menus and dialogs of the card live outside the surface and never close it.
  useEffect(() => {
    if (!panelOpen) return
    const onPointerDown = (event: PointerEvent): void => {
      const target = event.target as Element | null
      const strip = stripRef.current
      if (!target || !strip || strip.contains(target)) return
      const surface = strip.closest('[data-mission-surface]')
      if (surface && surface.contains(target)) setOpenKey(null)
    }
    document.addEventListener('pointerdown', onPointerDown)
    return () => document.removeEventListener('pointerdown', onPointerDown)
  }, [panelOpen])

  // Space above the strip: the panel never grows past it, however little it is, so its top can always be reached.
  const [maxHeight, setMaxHeight] = useState<number>(420)
  useLayoutEffect(() => {
    if (!panelOpen) return
    const strip = stripRef.current
    if (!strip) return
    // What is around it may be no taller than the strip itself: the room is that of the first one that starts above it.
    const top = strip.getBoundingClientRect().top
    let bounds = strip.parentElement
    while (bounds?.parentElement && bounds.getBoundingClientRect().top >= top) bounds = bounds.parentElement
    if (!bounds) return
    const around = bounds
    const measure = (): void => {
      const space = strip.getBoundingClientRect().top - around.getBoundingClientRect().top - 12
      setMaxHeight(space > 0 ? space : 420)
    }
    measure()
    window.addEventListener('resize', measure)
    const observer = typeof ResizeObserver !== 'undefined' ? new ResizeObserver(measure) : null
    // The strip also moves with its neighbours, inside something that stays as tall: a composer that grows takes the room of the conversation.
    for (const part of [around, ...around.children]) observer?.observe(part)
    return () => {
      window.removeEventListener('resize', measure)
      observer?.disconnect()
    }
  }, [panelOpen])

  // An outward primary: once its panel shows, focus lands on the card's own control.
  useEffect(() => {
    if (!pendingOutward || !panelOpen) return
    const key = pendingOutward
    const frame = requestAnimationFrame(() => {
      setPendingOutward(null)
      const action = primaryOf(key)
      if (action) action.focus()
      else setTakesFocus(true)
    })
    return () => cancelAnimationFrame(frame)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- primaryOf reads the live registry
  }, [pendingOutward, panelOpen])

  // ── Announcements (polite): state changes and "needs you" ─────────────────────
  const [announcement, setAnnouncement] = useState('')
  const announced = useRef<Map<string, { text: string; label: string }> | null>(null)
  const announceSignature = entries.map((entry) => `${entry.key}\u0000${entry.announcement ?? ''}`).join('\u0001')
  useEffect(() => {
    if (!needsYouNotice) return
    const entry = entriesRef.current.find((candidate) => candidate.key === needsYouNotice.key)
    if (entry) setAnnouncement(t('runStrip.announce.needsYou', { run: entry.label }))
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per notice
  }, [needsYouNotice])
  useEffect(() => {
    const previous = announced.current
    const next = new Map<string, { text: string; label: string }>()
    let message = ''
    for (const entry of entries) {
      if (!entry.announcement) continue
      next.set(entry.key, { text: entry.announcement, label: entry.label })
      if (previous && previous.get(entry.key)?.text !== entry.announcement) message = entry.announcement
    }
    // A run marked "needs you" is announced by its mark, not twice.
    if (message && needsYouNotice && message === next.get(needsYouNotice.key)?.text) message = ''
    announced.current = next
    if (message) setAnnouncement(message)
    // eslint-disable-next-line react-hooks/exhaustive-deps -- keyed on the announcements
  }, [announceSignature])

  // The "+N" menu: roving focus (arrows, Home/End), Esc back to its button.
  const [overflowOpen, setOverflowOpen] = useState(false)
  const [menuIndex, setMenuIndex] = useState(0)
  const moreRef = useRef<HTMLButtonElement | null>(null)
  const menuRef = useRef<HTMLDivElement | null>(null)
  useEffect(() => {
    if (!overflowOpen) return
    const items = menuRef.current?.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')
    const item = items?.[Math.min(menuIndex, (items?.length ?? 1) - 1)]
    if (item) { try { item.focus({ preventScroll: true }) } catch { item.focus() } }
  }, [overflowOpen, menuIndex])
  const closeMenu = useCallback((restoreFocus: boolean) => {
    setOverflowOpen(false)
    if (restoreFocus) moreRef.current?.focus()
  }, [])
  const switchRun = useCallback((key: string) => {
    choose(key)
    setOpenKey((current) => (current ? key : current))
    setOverflowOpen(false)
  }, [choose])

  // ── Keyboard: this mission's strip in the app-wide shortcut layer ─────────────
  const anchorRef = useRef<HTMLDivElement | null>(null)
  const returnFocus = useRef<Element | null>(null)
  const live = useRef({ selectedKey: null as string | null, panelOpen: false })
  live.current = { selectedKey: selected?.key ?? null, panelOpen: open && !!selected?.panel }
  const focusStrip = useCallback(() => {
    const bar = stripRef.current?.querySelector<HTMLElement>('[data-testid="mission-run-strip-bar"]')
    const target = toggleRef.current
      ?? bar?.querySelector<HTMLElement>('button:not([disabled])')
      ?? bar?.querySelector<HTMLElement>('[data-testid="mission-run-strip-summary"]')
    if (target) { try { target.focus({ preventScroll: true }) } catch { target.focus() } }
  }, [])
  useEffect(() => registerRunStrip({
    surface: () => anchorRef.current?.closest('[data-mission-surface]') ?? null,
    hasRuns: () => live.current.selectedKey !== null,
    hasFocus: () => !!stripRef.current && stripRef.current.contains(document.activeElement),
    focus: (from) => {
      returnFocus.current = from && from !== document.body ? from : null
      focusStrip()
    },
    togglePanel: () => {
      const key = live.current.selectedKey
      if (!key) return
      if (live.current.panelOpen) { setOpenKey(null); toggleRef.current?.focus() } else { setOpenKey(key); setTakesFocus(true) }
    },
    closePanel: () => {
      if (!live.current.panelOpen) return false
      setOpenKey(null)
      return true
    },
    cycle: (direction) => {
      const list = entriesRef.current
      if (list.length < 2) return
      const index = list.findIndex((entry) => entry.key === live.current.selectedKey)
      const next = list[(index + direction + list.length) % list.length]
      const hadFocus = !!stripRef.current?.contains(document.activeElement)
      switchRun(next.key)
      setAnnouncement(t('runStrip.announce.shown', { run: next.label, state: next.headlineText }))
      // The bar re-keys on a new run: keep the person's focus in the strip.
      if (hadFocus) requestAnimationFrame(focusStrip)
    },
  }), [focusStrip, switchRun, t])
  if (!selected) {
    // Keyed like the full strip below: the live region keeps its state.
    return <div key="announcer" ref={anchorRef} role="status" aria-live="polite" aria-atomic="true" className="sr-only" data-testid="mission-run-strip-announcer">{announcement}</div>
  }

  // The run's declared primary. While the panel is open its card shows the
  // action itself: no second copy.
  const primary = selected.wantsPrimary ? primaryOf(selected.key) : null
  const showPrimary = !panelOpen && primary !== null
  const runPrimary = (): void => {
    if (!primary) return
    if (primary.kind === 'local') { primary.run(); return }
    if (!selected.panel) return
    openPanel(selected.key, false)
    setPendingOutward(selected.key)
  }
  const onKeyDown = (event: React.KeyboardEvent): void => {
    const target = event.target as HTMLElement
    const inPanel = !!panelRef.current?.contains(target)
    if (event.key === 'Escape') {
      if (overflowOpen) { closeMenu(true); event.stopPropagation(); return }
      if (panelOpen) { event.stopPropagation(); closePanel(true); return }
      // Nothing open: back to where ⌥R came from.
      const back = returnFocus.current
      returnFocus.current = null
      if (back && back.isConnected && back instanceof HTMLElement) {
        event.preventDefault()
        event.stopPropagation()
        back.focus()
      }
      return
    }
    if (inPanel || event.altKey || event.metaKey || event.ctrlKey || isTextEntry(target)) return
    // ←/→ along the switcher's buttons (the "+N" menu keeps its own arrows).
    if ((event.key === 'ArrowLeft' || event.key === 'ArrowRight') && target.matches('[data-testid="mission-run-strip-switch"]:not([role="menuitem"]), [data-testid="mission-run-strip-more"]')) {
      const buttons = [...(stripRef.current?.querySelectorAll<HTMLElement>('[data-testid="mission-run-strip-switch"]:not([role="menuitem"]), [data-testid="mission-run-strip-more"]') ?? [])]
      const index = buttons.indexOf(target)
      const next = buttons[index + (event.key === 'ArrowRight' ? 1 : -1)]
      if (next) { event.preventDefault(); next.focus() }
      return
    }
  }

  // Switcher: every run when few, else the shown one + the two most urgent + "+N".
  const others = entries.filter((entry) => entry.key !== selected.key)
  const inlineOthers = entries.length <= 3 ? others : [...others].sort((a, b) => urgencyOrder(a) - urgencyOrder(b)).slice(0, 2)
  const overflow = others.filter((entry) => !inlineOthers.includes(entry))
  const overflowNeedsYou = overflow.some((entry) => needsYou.has(entry.key))
  const openMenu = (index: number): void => {
    setMenuIndex(index < 0 ? overflow.length - 1 : index)
    setOverflowOpen(true)
  }
  const onMoreKeyDown = (event: React.KeyboardEvent): void => {
    if (event.key === 'ArrowDown' || event.key === 'Enter' || event.key === ' ') { event.preventDefault(); openMenu(0) }
    else if (event.key === 'ArrowUp') { event.preventDefault(); openMenu(-1) }
  }
  const onMenuKeyDown = (event: React.KeyboardEvent): void => {
    const last = overflow.length - 1
    if (event.key === 'ArrowDown') { event.preventDefault(); setMenuIndex((i) => (i >= last ? 0 : i + 1)) }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setMenuIndex((i) => (i <= 0 ? last : i - 1)) }
    else if (event.key === 'Home') { event.preventDefault(); setMenuIndex(0) }
    else if (event.key === 'End') { event.preventDefault(); setMenuIndex(last) }
    else if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation(); closeMenu(true) }
    else if (event.key === 'Tab') { setOverflowOpen(false) }
  }
  const switchTo = switchRun
  const focusKeys = keyboardLabel(RUN_STRIP_KEYS.focus)
  const cycleHint = t('runStrip.cycleHint', { keys: `${keyboardLabel(RUN_STRIP_KEYS.previous)} ${keyboardLabel(RUN_STRIP_KEYS.next)}` })

  const toggleContent = (
    <>
      <StatusMark tone={selected.tone} state={selected.state} quiet={selected.quiet} mode={selected.mode} />
      <span className="sr-only">{t(`runStrip.state.${selected.tone}`)} </span>
      <span
        data-testid="mission-run-strip-headline"
        className={cn('min-w-0 truncate text-label font-medium', selected.tone === 'failed' ? 'text-destructive' : 'text-foreground')}
      >
        {(panelOpen && selected.title) || selected.headline}
      </span>
      {selected.meta && (
        <span className="inline-flex shrink-0 items-center gap-1.5 text-label tabular-nums text-muted-foreground" data-testid="mission-run-strip-meta">
          {selected.meta}
        </span>
      )}
    </>
  )

  return (
    <>
    <div
      key="strip"
      ref={stripRef}
      onKeyDown={onKeyDown}
      onFocus={() => { if (!focusKey) setFocusKey(selected.key) }}
      onBlur={(event) => {
        const next = event.relatedTarget as Node | null
        if (!next || !stripRef.current?.contains(next)) setFocusKey(null)
      }}
      data-testid="mission-run-strip"
      data-run-key={selected.key}
      data-tone={selected.tone}
      data-run-state={selected.state}
      {...selected.attributes}
      className={cn('relative shrink-0 pb-2', inline ? 'w-full px-4' : 'px-3')}
    >
      <div className="relative">
        {/* While the panel is open, the transcript behind it steps back: the
            open card is the one thing to read (a click outside closes it). */}
        <div
          aria-hidden
          data-testid="mission-run-strip-scrim"
          onClick={() => closePanel(false)}
          className={cn(
            'absolute bottom-full z-10 h-[200vh] bg-background/75 backdrop-blur-[2px] transition-opacity duration-200 motion-reduce:transition-none',
            inline ? '-inset-x-4' : '-inset-x-3',
            panelOpen ? 'opacity-100' : 'pointer-events-none opacity-0',
          )}
        />
        {/* Panels: every run's full card stays mounted (it measures the run);
            only the shown run's panel is visible, and only while open. */}
        <div
          ref={panelRef}
          id={panelId}
          role="region"
          tabIndex={-1}
          aria-label={t('runStrip.panelLabel', { run: selected.label })}
          aria-hidden={!panelOpen}
          data-testid="mission-run-strip-panel"
          data-open={panelOpen ? 'true' : 'false'}
          style={{ maxHeight }}
          className={cn(
            'absolute inset-x-0 bottom-full z-20 mb-2 scroll-pb-[var(--foot,8rem)] scroll-pt-3 overflow-y-auto overscroll-contain rounded-xl border border-border bg-popover p-3 text-xs has-[[data-flash=true]]:ring-2 has-[[data-flash=true]]:ring-accent-primary/50 shadow-2 outline-none',
            'origin-bottom duration-200 ease-out motion-reduce:transition-none',
            // Visible from the first frame when it opens, or the focus could not go in; hidden only once it has faded.
            panelOpen ? 'visible translate-y-0 opacity-100 transition-[opacity,transform]' : 'pointer-events-none invisible translate-y-1 opacity-0 transition-[opacity,transform,visibility]',
          )}
        >
          <div ref={panelsRef}>
            {entries.map((entry) => entry.panel && (
              <div key={entry.key} data-run-panel={entry.key} hidden={!(panelOpen && entry.key === selected.key)}>
                <RunPrimaryScope registry={registryFor(entry.key)}>{entry.panel}</RunPrimaryScope>
              </div>
            ))}
          </div>
        </div>

        <motion.div
          key={`${selected.key}:${selected.tone}`}
          initial={reduced ? false : { opacity: 0.4, y: 2 }}
          animate={{ opacity: 1, y: 0 }}
          transition={{ duration: 0.18, ease: 'easeOut' }}
          // A press never gives a button the focus in WebKit, but whatever around it takes it. With nothing here that does, the
          // strip was let go between the press and its end: another run came in front, and the press was lost.
          tabIndex={-1}
          data-testid="mission-run-strip-bar"
          className={cn(
            'flex min-h-10 flex-wrap items-center gap-x-1.5 gap-y-1 rounded-xl border bg-card px-1.5 py-1 shadow-1 outline-none',
            // A run waiting for the person outlines the bar in its state's tone.
            selected.tone === 'decision' ? runStateLook(selected.state).border : 'border-border/60',
          )}
        >
          {selected.panel ? (
            <button
              ref={toggleRef}
              type="button"
              data-agent-interactive
              data-testid="mission-run-strip-toggle"
              aria-expanded={panelOpen}
              aria-controls={panelId}
              aria-keyshortcuts={RUN_STRIP_ARIA_KEYS.focus}
              title={t('runStrip.withShortcut', { label: panelOpen ? t('runStrip.hideDetails') : t('runStrip.showDetails'), keys: focusKeys })}
              onClick={() => (panelOpen ? closePanel(false) : openPanel(selected.key))}
              className="group flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1.5 py-1 text-left transition-colors hover:bg-surface/70 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary/50"
            >
              {toggleContent}
              {/* One disclosure cue: when the primary opens the card it carries the chevron. */}
              {!(showPrimary && primary?.kind !== 'local') && (
                <ChevronUp
                  aria-hidden
                  data-testid="mission-run-strip-toggle-chevron"
                  className={cn('ml-auto h-3.5 w-3.5 shrink-0 text-muted-foreground transition-transform duration-200 group-hover:text-muted-foreground motion-reduce:transition-none', panelOpen && 'rotate-180')}
                />
              )}
            </button>
          ) : (
            <div tabIndex={-1} className="flex min-w-0 flex-1 items-center gap-2 rounded-lg px-1.5 py-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary/50" data-testid="mission-run-strip-summary">{toggleContent}</div>
          )}

          {showPrimary && (
            <button
              type="button"
              data-agent-interactive
              data-testid="mission-run-strip-primary"
              data-kind={primary?.kind}
              disabled={primary?.disabled ?? false}
              onClick={runPrimary}
              aria-describedby={primary?.kind === 'local' ? undefined : `${panelId}-primary-hint`}
              title={primary?.kind === 'local' ? undefined : t('runStrip.opensCard')}
              className={RUN_STRIP_PRIMARY}
            >
              {primary?.label}
              {primary?.kind !== 'local' && <ChevronUp className="h-3 w-3 shrink-0 opacity-80" aria-hidden />}
            </button>
          )}
          {showPrimary && primary?.kind !== 'local' && <span id={`${panelId}-primary-hint`} hidden>{t('runStrip.opensCard')}</span>}

          {entries.length > 0 && (
            <div role="group" aria-label={t('runStrip.switcher')} className="relative flex shrink-0 items-center gap-0.5 border-l border-border/50 pl-1.5" data-testid="mission-run-strip-switcher">
              {entries.length === 1 ? (
                <span className="max-w-[11rem] truncate px-1 text-label text-muted-foreground" title={selected.label} data-testid="mission-run-strip-label">{selected.label}</span>
              ) : (
                <>
                  {[selected, ...inlineOthers].map((entry) => (
                    <button
                      key={entry.key}
                      type="button"
                      data-agent-interactive
                      data-testid="mission-run-strip-switch"
                      data-run-key={entry.key}
                      aria-pressed={entry.key === selected.key}
                      aria-label={`${entry.label}: ${entry.headlineText}${needsYou.has(entry.key) ? `, ${t('runStrip.needsYou')}` : ''}`}
                      title={`${entry.label} · ${entry.headlineText}\n${cycleHint}`}
                      onClick={() => switchTo(entry.key)}
                      className={cn(QUIET_CONTROL, entry.key === selected.key && 'bg-surface text-foreground')}
                    >
                      <StateDot state={entry.state} />
                      <span className="max-w-[11rem] truncate">{entry.label}</span>
                      {needsYou.has(entry.key) && <NeedsYouMark />}
                    </button>
                  ))}
                  {overflow.length > 0 && (
                    <>
                      <button
                        ref={moreRef}
                        type="button"
                        data-agent-interactive
                        data-testid="mission-run-strip-more"
                        aria-haspopup="menu"
                        aria-expanded={overflowOpen}
                        aria-controls={`${panelId}-more-menu`}
                        onKeyDown={onMoreKeyDown}
                        aria-label={overflowNeedsYou
                          ? `${t('runStrip.more', { count: overflow.length })}, ${t('runStrip.needsYou')}`
                          : t('runStrip.more', { count: overflow.length })}
                        onClick={() => (overflowOpen ? closeMenu(false) : openMenu(0))}
                        className={QUIET_CONTROL}
                      >
                        +{overflow.length}
                        {overflowNeedsYou && <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-accent-primary" data-testid="mission-run-strip-more-needs-you" />}
                      </button>
                      {overflowOpen && (
                        <div ref={menuRef} id={`${panelId}-more-menu`} role="menu" aria-label={t('runStrip.switcher')} onKeyDown={onMenuKeyDown} className="absolute bottom-full right-0 z-30 mb-2 min-w-[10rem] rounded-lg border border-border/60 bg-card p-1 shadow-[0_10px_28px_-12px_rgb(0_0_0/0.5)]">
                          {overflow.map((entry, index) => (
                            <button
                              key={entry.key}
                              type="button"
                              role="menuitem"
                              tabIndex={index === menuIndex ? 0 : -1}
                              aria-label={`${entry.label}: ${entry.headlineText}${needsYou.has(entry.key) ? `, ${t('runStrip.needsYou')}` : ''}`}
                              data-agent-interactive
                              data-testid="mission-run-strip-switch"
                              data-run-key={entry.key}
                              onClick={() => switchTo(entry.key)}
                              title={`${entry.label} · ${entry.headlineText}`}
                              className="flex w-full items-center gap-2 rounded-md px-2 py-1 text-left text-label text-foreground hover:bg-surface focus:bg-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary/50"
                            >
                              <StateDot state={entry.state} />
                              <span className="min-w-0 flex-1 truncate">{entry.label}</span>
                              {needsYou.has(entry.key) && <NeedsYouMark />}
                              <span className="max-w-[12rem] truncate text-muted-foreground">{entry.headlineText}</span>
                            </button>
                          ))}
                        </div>
                      )}
                    </>
                  )}
                </>
              )}
            </div>
          )}
        </motion.div>
      </div>
    </div>
    <div key="announcer" ref={anchorRef} role="status" aria-live="polite" aria-atomic="true" className="sr-only" data-testid="mission-run-strip-announcer">{announcement}</div>
    </>
  )
}

function urgencyOrder(entry: StripEntry): number {
  return urgencyRank(entry.urgency)
}

function stripEntry(run: MissionLiveRun): StripEntry {
  return {
    key: run.key,
    label: run.label,
    tone: run.tone,
    state: run.state ?? missionToneRunState(run.tone),
    urgency: urgencyOfTone(run.tone),
    quiet: run.working === false,
    mode: run.mode ?? null,
    headline: run.headline,
    title: run.title ?? null,
    headlineText: typeof run.headline === 'string' ? run.headline : run.title ?? run.label,
    meta: run.tone === 'launching' && !run.meta ? <MetaSkeleton /> : run.meta ?? null,
    wantsPrimary: run.wantsPrimary ?? (run.tone !== 'running' && run.tone !== 'launching' && run.tone !== 'info'),
    panel: run.panel ?? null,
    autoOpenToken: run.autoOpenToken ?? null,
    autoFoldToken: run.autoFoldToken ?? null,
    attributes: run.attributes ?? {},
    announcement: run.announcement ?? null,
  }
}
