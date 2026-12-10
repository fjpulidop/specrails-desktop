import { useState, useRef, useEffect, useCallback, type KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useTranslation } from 'react-i18next'
import { motion, AnimatePresence, useMotionValue } from 'motion/react'
import { useAgentChat } from '../context/AgentChatContext'
import { useIsStreaming } from '../hooks/useAgentLive'
import { RailMark } from '../../../components/brand/RailMark'
import { keyboardLabel } from '../../../lib/keyboard-label'
import { BuilderHalo } from '../../builder/components/project-builder/BuilderHalo'
import { LiveDot } from '../../../components/ui/live-dot'
import { avoidTop, bubbleAvoidRects, subscribeBubbleAvoid } from '../../../lib/bubble-avoid'

// Persisted bubble position, stored as the distance from the bottom-right
// corner so a shrinking window keeps it anchored to the corner it was dropped
// near instead of pushing it up-left over the sidebar and page title.
const POS_KEY = 'specrails-desktop:agent-bubble-pos'
const BUBBLE = 56 // approx square footprint used for clamping
const MARGIN = 12
// Keyboard nudge step (px); Shift multiplies it so a corner is a few presses away.
export const NUDGE_STEP = 24
// Chrome-safe insets: the collapsed sidebar rail (44px) and the title bar (28px)
// plus a gap, so the bubble never lands on the unpin button or the page H1.
export const CHROME_LEFT = 44 + 8
export const CHROME_TOP = 28 + 8 + 28

/** Offsets from the bottom-right corner of the viewport (px). */
export interface Corner { right: number; bottom: number }
/** Top-left coordinates derived from a Corner for the current viewport. */
interface Pos { left: number; top: number }

// Default spot: bottom-right (16px from the right, 40px above the bottom —
// clear of the status bar), so it no longer covers centred content such as
// the job Story list or the code tree.
const DEFAULT_CORNER: Corner = { right: 16, bottom: 40 }

export function clampCorner(c: Corner, vw = window.innerWidth, vh = window.innerHeight): Corner {
  const maxRight = Math.max(MARGIN, vw - BUBBLE - CHROME_LEFT)
  const maxBottom = Math.max(MARGIN, vh - BUBBLE - CHROME_TOP)
  return {
    right: Math.min(Math.max(MARGIN, c.right), maxRight),
    bottom: Math.min(Math.max(MARGIN, c.bottom), maxBottom),
  }
}

function toPos(c: Corner): Pos {
  return { left: window.innerWidth - BUBBLE - c.right, top: window.innerHeight - BUBBLE - c.bottom }
}

function toCorner(p: Pos): Corner {
  return { right: window.innerWidth - BUBBLE - p.left, bottom: window.innerHeight - BUBBLE - p.top }
}

function readStored(): Corner | null {
  try {
    const raw = localStorage.getItem(POS_KEY)
    if (!raw) return null
    const p = JSON.parse(raw)
    if (typeof p?.right === 'number' && typeof p?.bottom === 'number') return p
    // Legacy top-left format: convert once against the current viewport.
    if (typeof p?.left === 'number' && typeof p?.top === 'number') return toCorner(p)
  } catch {
    /* ignore */
  }
  return null
}

/**
 * The persistent agent bubble. Draggable anywhere (position remembered), and the
 * single entry point when the panel is not open: click opens the agent; on
 * minimize it returns to a bubble at the last-dragged position.
 */
export function AgentBubble() {
  const { t } = useTranslation('agent')
  const { t: tBuilder } = useTranslation('builder')
  const { open, active, builderMode } = useAgentChat()
  const isStreaming = useIsStreaming()
  const [hovered, setHovered] = useState(false)
  const [corner, setCorner] = useState<Corner>(() => clampCorner(readStored() ?? DEFAULT_CORNER))
  // A surface docked at the bottom of the page (a run's pause card, question or composer) lifts the
  // bubble just above it while it is on screen; the remembered corner does not change.
  const [liftedTop, setLiftedTop] = useState<number | null>(null)
  const draggingRef = useRef(false)
  useEffect(() => {
    const update = () => {
      if (draggingRef.current) return
      const base = toPos(corner)
      const top = avoidTop({ left: base.left, top: base.top, size: BUBBLE }, bubbleAvoidRects(), CHROME_TOP)
      setLiftedTop(top === base.top ? null : top)
    }
    update()
    const unsubscribe = subscribeBubbleAvoid(update)
    window.addEventListener('resize', update)
    return () => { unsubscribe(); window.removeEventListener('resize', update) }
  }, [corner])
  const pos = liftedTop === null ? toPos(corner) : { ...toPos(corner), top: liftedTop }

  // motion transform offset applied ON TOP of left/top; rebased to 0 after each drag.
  const x = useMotionValue(0)
  const y = useMotionValue(0)
  const draggedRef = useRef(false)
  const showingActivity = builderMode.active ? builderMode.session.busy : isStreaming

  // Keep the bubble on-screen when the window shrinks.
  useEffect(() => {
    const onResize = () => setCorner((c) => clampCorner(c))
    window.addEventListener('resize', onResize)
    return () => window.removeEventListener('resize', onResize)
  }, [])

  const persist = useCallback((p: Corner) => {
    try {
      localStorage.setItem(POS_KEY, JSON.stringify(p))
    } catch {
      /* ignore */
    }
  }, [])

  const handleClick = () => {
    if (draggedRef.current) {
      draggedRef.current = false
      return // swallow the click that follows a drag
    }
    open()
  }

  // Single-pointer / keyboard alternative to dragging (WCAG 2.5.7): arrow keys
  // nudge the bubble, Shift+arrow moves it a screen's worth, writing the same
  // persisted Corner the drag does.
  const handleKeyDown = (e: ReactKeyboardEvent<HTMLButtonElement>) => {
    const delta: Record<string, [number, number]> = {
      ArrowLeft: [1, 0],
      ArrowRight: [-1, 0],
      ArrowUp: [0, 1],
      ArrowDown: [0, -1],
    }
    const d = delta[e.key]
    if (!d) return
    e.preventDefault()
    const step = e.shiftKey ? Math.max(window.innerWidth, window.innerHeight) : NUDGE_STEP
    const next = clampCorner({ right: corner.right + d[0] * step, bottom: corner.bottom + d[1] * step })
    setCorner(next)
    persist(next)
  }

  // On the right half the bubble grows leftwards (anchored by `right`), so the
  // hover/activity label never spills off-screen at the default bottom-right.
  const anchorRight = pos.left + BUBBLE / 2 > window.innerWidth / 2
  const anchorStyle = anchorRight
    ? { right: window.innerWidth - pos.left - BUBBLE, top: pos.top }
    : { left: pos.left, top: pos.top }
  const labelMargin = anchorRight ? 'marginLeft' : 'marginRight'

  return (
    <motion.button
      type="button"
      data-tour="agent-bubble"
      onClick={handleClick}
      onHoverStart={() => setHovered(true)}
      onHoverEnd={() => setHovered(false)}
      aria-label={t('trigger')}
      title={`${t('trigger')} (${keyboardLabel('⌘⇧A')}) · ${t('bubble.moveHint')}`}
      onKeyDown={handleKeyDown}
      drag
      dragMomentum={false}
      dragElastic={0}
      style={{ position: 'fixed', ...anchorStyle, x, y }}
      onDragStart={() => { draggedRef.current = true; draggingRef.current = true }}
      onDragEnd={() => {
        const next = clampCorner(toCorner({ left: pos.left + x.get(), top: pos.top + y.get() }))
        // Rebase: commit to left/top and reset the transform so nothing jumps.
        x.set(0)
        y.set(0)
        draggingRef.current = false
        setCorner(next)
        persist(next)
        // Let the click that fires right after the drag be swallowed, then re-arm.
        setTimeout(() => { draggedRef.current = false }, 0)
      }}
      initial={{ opacity: 0, scale: 0.8 }}
      animate={{ opacity: 1, scale: 1 }}
      exit={{ opacity: 0, scale: 0.8 }}
      transition={{ type: 'spring', stiffness: 420, damping: 28 }}
      whileHover={{ scale: 1.06 }}
      whileTap={{ scale: 0.94 }}
      whileDrag={{ scale: 1.1, cursor: 'grabbing' }}
      className={`z-[60] flex h-14 items-center motion-safe:transition-[top] motion-safe:duration-200 gap-2 rounded-full${anchorRight ? ' flex-row-reverse' : ''} border border-border/60 bg-card px-3 shadow-2xl cursor-grab`}
    >
      <span className="relative flex h-9 w-9 items-center justify-center rounded-full bg-accent-primary/15">
        <BuilderHalo
          active={builderMode.active && builderMode.session.messages.length === 0 && builderMode.session.phase === 'chat'}
          inset={-4}
        />
        <RailMark size={20} state={showingActivity ? 'travel' : 'idle'} />
        {showingActivity && (
          // One lamp vocabulary: the running lamp (info) via LiveDot, which
          // already drops its ring under reduced motion.
          <LiveDot tone="info" size="xs" aria-hidden className="absolute -right-0.5 -top-0.5" data-testid="agent-bubble-live" />
        )}
      </span>
      <AnimatePresence initial={false}>
        {(hovered || showingActivity) && (
          <motion.span
            initial={{ opacity: 0, width: 0, [labelMargin]: 0 }}
            animate={{ opacity: 1, width: 'auto', [labelMargin]: 4 }}
            exit={{ opacity: 0, width: 0, [labelMargin]: 0 }}
            transition={{ duration: 0.18, ease: 'easeOut' }}
            className="overflow-hidden whitespace-nowrap text-sm font-medium text-foreground"
          >
            {showingActivity ? t('thinking') : builderMode.active ? tBuilder('mode.title') : active?.title || t('trigger')}
          </motion.span>
        )}
      </AnimatePresence>
    </motion.button>
  )
}
