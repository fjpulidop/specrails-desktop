/**
 * The guided tour (pure): what each step points at, where its card goes and how
 * far this viewer got. There is one tour per mode. Mission is where everyone
 * starts, so its tour also covers what both modes share (the sidebar, the title
 * bar, the status bar); the Board's starts the first time the Board is on screen
 * and only explains the Board.
 */
export type TourId = 'mission' | 'board'

interface TourStep {
  id: string
  /** Where it points, best first; the first one on screen wins. None: the card stands in the centre. */
  anchors: readonly string[]
  /** Frame every match of the anchor, not just the first (a row of buttons). */
  union?: boolean
}

const testId = (id: string): string => `[data-testid="${id}"]`
const tour = (id: string): string => `[data-tour="${id}"]`

export const TOURS: Record<TourId, readonly TourStep[]> = {
  mission: [
    { id: 'welcome', anchors: [] },
    // What Specrails adds to the person's CLI (isolated parallel work, overnight, phone, PR): one optional stop.
    { id: 'beyond', anchors: [] },
    { id: 'composer', anchors: [testId('agent-composer-box')] },
    { id: 'engine', anchors: [testId('agent-composer-controls')] },
    { id: 'start', anchors: [testId('agent-empty-starters')] },
    { id: 'projects', anchors: [tour('sidebar-projects')] },
    { id: 'panel', anchors: [testId('workspace-sidebar-panel'), '[data-sidebar-toggle="right"]'] },
    { id: 'topbar', anchors: ['[data-testid^="titlebar-tool-"], [data-testid="titlebar-theme-toggle"], [data-testid="inbox-button"]'], union: true },
    { id: 'footer', anchors: ['.statusbar-dock'] },
    { id: 'modes', anchors: [testId('ui-mode-switch')] },
  ],
  board: [
    { id: 'specs', anchors: [tour('specs-list'), testId('specs-toolbar')] },
    { id: 'newSpec', anchors: [tour('add-spec-btn')] },
    // The rails list: the Specs built alone, and where their deliveries wait.
    { id: 'rail', anchors: [tour('spec-rails')] },
    { id: 'review', anchors: [tour('spec-rails')] },
    { id: 'pages', anchors: [testId('project-right-sidebar-panel'), '[data-sidebar-toggle="right"]'] },
    { id: 'chat', anchors: [tour('agent-bubble')] },
  ],
}

// ─── On screen ────────────────────────────────────────────────────────────────

export interface Rect { top: number; left: number; width: number; height: number }

function visibleRect(el: Element): Rect | null {
  if (typeof el.checkVisibility === 'function' && !el.checkVisibility({ visibilityProperty: true })) return null
  let { top, left, width, height } = el.getBoundingClientRect()
  // Only the part that shows: a list taller than its scroll area is framed up to its edge.
  for (let box = el.parentElement; box; box = box.parentElement) {
    if (!/auto|scroll|hidden|clip/.test(getComputedStyle(box).overflowY)) continue
    const clip = box.getBoundingClientRect()
    const right = Math.min(left + width, clip.left + clip.width)
    const bottom = Math.min(top + height, clip.top + clip.height)
    top = Math.max(top, clip.top)
    left = Math.max(left, clip.left)
    width = right - left
    height = bottom - top
  }
  return width > 0 && height > 0 ? { top, left, width, height } : null
}

function bounds(rects: Rect[]): Rect {
  const top = Math.min(...rects.map((r) => r.top))
  const left = Math.min(...rects.map((r) => r.left))
  return {
    top,
    left,
    width: Math.max(...rects.map((r) => r.left + r.width)) - left,
    height: Math.max(...rects.map((r) => r.top + r.height)) - top,
  }
}

/** Where the step's target is now, or null when it is not on screen. */
export function findAnchor(step: TourStep, root: ParentNode = document): Rect | null {
  for (const selector of step.anchors) {
    const rects = [...root.querySelectorAll(selector)].map(visibleRect).filter((r): r is Rect => r !== null)
    if (rects.length > 0) return step.union ? bounds(rects) : rects[0]
  }
  return null
}

/** The next step worth showing in that direction: one whose target is on screen. */
export function nextStep(id: TourId, from: number, direction: 1 | -1, onScreen: (step: TourStep) => boolean): number | null {
  const steps = TOURS[id]
  for (let i = from + direction; i >= 0 && i < steps.length; i += direction) {
    if (steps[i].anchors.length === 0 || onScreen(steps[i])) return i
  }
  return null
}

/** Which card this one is and of how many, as the person sees them: what is not on screen is passed over. */
export function countCards(id: TourId, at: number, onScreen: (step: TourStep) => boolean): { current: number; total: number } {
  const seen = TOURS[id].map((step, i) => i === at || step.anchors.length === 0 || onScreen(step))
  return { current: seen.slice(0, at + 1).filter(Boolean).length, total: seen.filter(Boolean).length }
}

const GAP = 14
const MARGIN = 12

/** Top-left of the card: beside its target without covering it when there is room, always on screen. */
export function placeCard(target: Rect | null, card: { width: number; height: number }, view: { width: number; height: number }): { top: number; left: number } {
  const clampX = (x: number): number => Math.max(MARGIN, Math.min(x, view.width - card.width - MARGIN))
  const clampY = (y: number): number => Math.max(MARGIN, Math.min(y, view.height - card.height - MARGIN))
  if (!target) return { top: clampY((view.height - card.height) / 2), left: clampX((view.width - card.width) / 2) }
  const right = target.left + target.width
  const bottom = target.top + target.height
  const centredX = clampX(target.left + target.width / 2 - card.width / 2)
  const fitsRight = right + GAP + card.width + MARGIN <= view.width
  const beside = { top: clampY(target.top), left: right + GAP }
  // Something in the left sidebar: out over the work area, not over the rest of the sidebar.
  if (fitsRight && target.left < card.width / 4) return beside
  if (bottom + GAP + card.height + MARGIN <= view.height) return { top: bottom + GAP, left: centredX }
  if (fitsRight) return beside
  if (target.left - GAP - card.width - MARGIN >= 0) return { top: clampY(target.top), left: target.left - GAP - card.width }
  if (target.top - GAP - card.height - MARGIN >= 0) return { top: target.top - GAP - card.height, left: centredX }
  return { top: clampY(view.height), left: clampX(view.width) }
}

// ─── Progress, per viewer ─────────────────────────────────────────────────────

export const TOURS_KEY = 'specrails-desktop:onboarding:tours'
/** The wizard these tours replaced: whoever saw it is not toured again. */
const LEGACY_KEY = 'specrails-desktop:onboarding-dismissed'

export interface TourProgress { step: number; done: boolean }
type ToursState = Record<TourId, TourProgress>

export const FRESH_TOURS: ToursState = { mission: { step: 0, done: false }, board: { step: 0, done: false } }

function readProgress(raw: unknown, id: TourId): TourProgress {
  const value = (typeof raw === 'object' && raw !== null ? raw : {}) as Partial<TourProgress>
  const step = Number.isInteger(value.step) ? Math.min(Math.max(value.step as number, 0), TOURS[id].length - 1) : 0
  return { step, done: value.done === true }
}

export function readTours(): ToursState {
  try {
    const raw = localStorage.getItem(TOURS_KEY)
    if (raw) {
      const value = JSON.parse(raw) as Partial<Record<TourId, unknown>> | null
      return { mission: readProgress(value?.mission, 'mission'), board: readProgress(value?.board, 'board') }
    }
    if (localStorage.getItem(LEGACY_KEY) === 'true') return { mission: { step: 0, done: true }, board: { step: 0, done: true } }
  } catch { /* blocked or unreadable storage: start afresh */ }
  return FRESH_TOURS
}

export function writeTours(state: ToursState): void {
  try { localStorage.setItem(TOURS_KEY, JSON.stringify(state)) } catch { /* private window / blocked storage */ }
}

// ─── One guide at a time ──────────────────────────────────────────────────────

let running = false
const listeners = new Set<() => void>()

/** A tour card is on screen (or about to be): the sample project's guide and the concept hints wait their turn. */
export const tourRunning = {
  get: (): boolean => running,
  set(value: boolean): void {
    if (running === value) return
    running = value
    listeners.forEach((listener) => listener())
  },
  subscribe(listener: () => void): () => void {
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
}
