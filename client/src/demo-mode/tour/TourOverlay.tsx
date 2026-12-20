/**
 * Overlay components that render tour-specific visuals on top of the real
 * demo Board: the conversation that defines the Spec (with the Spec panel
 * beside it), and the card that moves from the Specs column to the rails and
 * is built there. They anchor to real DOM elements (`[data-tour=…]` +
 * getBoundingClientRect) and never touch production state: all read tourStore.
 */

import { useEffect, useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { ArrowRight, Check, Circle, FileText, MessagesSquare, Send, TrainTrack } from 'lucide-react'
import { tourStore } from './tour-store'
import { RAIL_ROW_OFFSET } from './selectors'
import { TOUR_CRITERIA, TOUR_INTENT_MESSAGE } from '../fixtures/tour-spec'
import { TOUR_CRITERIA_TOTAL, TOUR_LOG_LINES } from '../fixtures/tour-log'
import { formatUsd } from '../../lib/format-usd'

const FG = 'hsl(60 30% 96%)'
const MUTED = 'hsl(225 27% 70%)'
const ACCENT = 'hsl(271 60% 78%)'
const SUCCESS = 'hsl(142 70% 56%)'
const PANEL = 'hsl(231 15% 18%)'
const BORDER = '1px solid hsl(231 15% 30% / 0.6)'

export function TourOverlay() {
  const state = useSyncExternalStore(tourStore.subscribe, tourStore.getState)
  return (
    <>
      {state.missionOpen && <TourFakeMission />}
      {state.dragOverlayStage !== 'hidden' && <TourFakeSpecCard stage={state.dragOverlayStage} />}
    </>
  )
}

// ─── Hook: track the rect of a `data-tour="…"` element ──────────────────────

function useAnchorRect(selector: string): DOMRect | null {
  const [rect, setRect] = useState<DOMRect | null>(null)
  useLayoutEffect(() => {
    const el = document.querySelector(selector) as HTMLElement | null
    if (!el) {
      setRect(null)
      return
    }
    const update = () => setRect(el.getBoundingClientRect())
    update()
    const ro = new ResizeObserver(update)
    ro.observe(el)
    window.addEventListener('resize', update)
    window.addEventListener('scroll', update, true)
    return () => {
      ro.disconnect()
      window.removeEventListener('resize', update)
      window.removeEventListener('scroll', update, true)
    }
  }, [selector])
  return rect
}

// ─── The conversation and its Spec panel ────────────────────────────────────

function TourFakeMission() {
  const state = useSyncExternalStore(tourStore.subscribe, tourStore.getState)
  return (
    <div
      aria-hidden="true"
      data-tour-fake-mission
      style={{ position: 'fixed', inset: 0, display: 'grid', placeItems: 'center', background: 'rgba(0, 0, 0, 0.55)', zIndex: 2_147_480_000, pointerEvents: 'none', animation: 'tour-fade-in 220ms ease-out' }}
    >
      <div style={{ width: 'min(920px, 94vw)', height: 'min(520px, 86vh)', display: 'grid', gridTemplateColumns: '1.3fr 1fr', background: PANEL, border: BORDER, borderRadius: 12, boxShadow: '0 30px 60px -15px rgba(0, 0, 0, 0.6)', overflow: 'hidden', color: FG, fontSize: 13 }}>
        {/* The conversation */}
        <div style={{ display: 'flex', flexDirection: 'column', borderRight: BORDER, minWidth: 0 }}>
          <div style={{ padding: '12px 16px', borderBottom: BORDER, display: 'flex', alignItems: 'center', gap: 8, fontWeight: 500 }}>
            <MessagesSquare width={15} height={15} color={ACCENT} />
            <span>New mission · my-saas-app</span>
          </div>
          <div style={{ flex: 1, padding: 16, display: 'flex', flexDirection: 'column', gap: 12, overflow: 'hidden' }}>
            {state.messageSent && (
              <div style={{ alignSelf: 'flex-end', maxWidth: '85%', padding: '8px 12px', borderRadius: 10, background: 'hsl(271 60% 78% / 0.18)', animation: 'tour-fade-in 200ms ease-out' }}>
                {TOUR_INTENT_MESSAGE}
              </div>
            )}
            {state.specProposed && (
              <div style={{ maxWidth: '90%', lineHeight: 1.55, color: 'hsl(60 30% 96% / 0.9)', animation: 'tour-fade-in 260ms ease-out' }}>
                I wrote down what you want as an Intent: the problem, the outcome and three acceptance criteria. Read them beside us; when they say it, save it as a Spec and I will build it.
              </div>
            )}
          </div>
          <div style={{ padding: 12, borderTop: BORDER, display: 'flex', alignItems: 'flex-end', gap: 8 }}>
            <div
              data-tour="mission-composer"
              style={{ flex: 1, minHeight: 44, padding: '10px 12px', background: 'hsl(231 15% 12%)', border: '1px solid hsl(271 60% 78% / 0.35)', borderRadius: 8, lineHeight: 1.5 }}
            >
              {state.messageSent || state.typedText.length === 0 ? (
                <span style={{ opacity: 0.4 }}>What do you want to build?</span>
              ) : (
                <>
                  {state.typedText}
                  <span aria-hidden="true" style={{ display: 'inline-block', width: 1, height: 14, marginLeft: 2, verticalAlign: 'middle', background: ACCENT, animation: 'tour-caret 0.9s step-end infinite' }} />
                </>
              )}
            </div>
            <div data-tour="mission-send" style={{ width: 32, height: 32, display: 'grid', placeItems: 'center', borderRadius: 8, background: ACCENT, color: 'hsl(231 15% 12%)' }}>
              <Send width={14} height={14} />
            </div>
          </div>
        </div>

        {/* The Spec panel */}
        <div style={{ display: 'flex', flexDirection: 'column', minWidth: 0 }}>
          <div style={{ padding: '12px 16px', borderBottom: BORDER, display: 'flex', alignItems: 'center', gap: 8, fontWeight: 500 }}>
            <FileText width={15} height={15} color={ACCENT} />
            <span>Spec</span>
            {state.specProposed && (
              <span style={{ marginLeft: 'auto', padding: '1px 8px', borderRadius: 999, fontSize: 11, background: state.specSaved ? 'hsl(142 70% 56% / 0.16)' : 'hsl(271 60% 78% / 0.16)', color: state.specSaved ? SUCCESS : ACCENT }}>
                {state.specSaved ? 'Saved' : 'Intent'}
              </span>
            )}
          </div>
          {state.specProposed ? (
            <div style={{ flex: 1, padding: 16, display: 'flex', flexDirection: 'column', gap: 10, animation: 'tour-fade-in 260ms ease-out' }}>
              <div style={{ fontSize: 15, fontWeight: 600 }}>Add JWT auth with refresh tokens</div>
              <div style={{ color: MUTED, lineHeight: 1.5 }}>Sign-in issues a short-lived access token and a refresh token; the session cookie rotates on sign-in.</div>
              <div style={{ fontSize: 11, letterSpacing: 0.6, color: MUTED, marginTop: 4 }}>ACCEPTANCE CRITERIA</div>
              {TOUR_CRITERIA.map((criterion) => (
                <div key={criterion} style={{ display: 'flex', alignItems: 'flex-start', gap: 8 }}>
                  <Circle width={12} height={12} color={ACCENT} style={{ marginTop: 3, flexShrink: 0 }} />
                  <span>{criterion}</span>
                </div>
              ))}
              <div style={{ marginTop: 'auto', display: 'flex', justifyContent: 'flex-end' }}>
                {state.specSaved ? (
                  <div data-tour="build-alone-btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 6, background: ACCENT, color: 'hsl(231 15% 12%)', fontSize: 12, fontWeight: 500 }}>
                    <TrainTrack width={13} height={13} />
                    Build alone, on a rail
                  </div>
                ) : (
                  <div data-tour="save-spec-btn" style={{ display: 'inline-flex', alignItems: 'center', gap: 6, padding: '6px 12px', borderRadius: 6, background: ACCENT, color: 'hsl(231 15% 12%)', fontSize: 12, fontWeight: 500 }}>
                    <Check width={13} height={13} />
                    Save as Spec
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div style={{ flex: 1, padding: 16, color: MUTED }}>The Intent this conversation defines shows here.</div>
          )}
        </div>
      </div>
    </div>
  )
}

// ─── The saved Spec: born in the Specs column, built on the rails ───────────

function TourFakeSpecCard({ stage }: { stage: 'at-specs' | 'at-rails' }) {
  const state = useSyncExternalStore(tourStore.subscribe, tourStore.getState)
  const specsRect = useAnchorRect('[data-tour="specs-list"]')
  const railsRect = useAnchorRect('[data-tour="spec-rails"]')
  const lastSpecs = useRef<DOMRect | null>(null)
  const lastRails = useRef<DOMRect | null>(null)
  if (specsRect) lastSpecs.current = specsRect
  if (railsRect) lastRails.current = railsRect
  const start = lastSpecs.current
  const end = lastRails.current
  if (!start || !end) return null

  const PAD_X = 16
  const inSpecs = { top: start.top + 12, left: start.left + PAD_X, width: Math.max(start.width - PAD_X * 2, 120) }
  const inRails = { top: end.top + RAIL_ROW_OFFSET, left: end.left + 12, width: Math.max(end.width - 24, 160) }
  const current = stage === 'at-rails' ? inRails : inSpecs
  const onRail = stage === 'at-rails'
  const last = state.logLines[state.logLines.length - 1]
  const delivered = state.logLines.length >= TOUR_LOG_LINES.length
  const proven = last?.proven ?? 0

  return (
    <div
      aria-hidden="true"
      data-tour={onRail ? 'tour-rail-row' : 'new-spec-card'}
      style={{
        position: 'fixed', top: current.top, left: current.left, width: current.width,
        display: 'flex', flexDirection: 'column', gap: 6, padding: '10px 12px',
        background: 'hsl(232 14% 24% / 0.92)', border: `1px solid ${delivered ? 'hsl(142 70% 56% / 0.55)' : 'hsl(271 60% 78% / 0.45)'}`, borderRadius: 10,
        color: FG, boxShadow: '0 20px 40px -12px rgba(189, 147, 249, 0.25)', zIndex: 2_147_479_000, pointerEvents: 'none', fontSize: 13,
        transition: 'top 900ms cubic-bezier(0.22, 1, 0.36, 1), left 900ms cubic-bezier(0.22, 1, 0.36, 1), width 900ms cubic-bezier(0.22, 1, 0.36, 1), border-color 300ms ease',
        opacity: 0, animation: 'tour-fade-in 380ms ease-out forwards',
      }}
    >
      <div style={{ display: 'flex', alignItems: 'center', gap: 8 }}>
        {onRail && <StandingPill delivered={delivered} />}
        <span style={{ flex: 1, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', fontWeight: 500 }}>Add JWT auth with refresh tokens</span>
        <span style={{ fontSize: 11, fontFamily: 'monospace', color: MUTED, flexShrink: 0 }}>#9999</span>
      </div>
      {onRail && (
        <div style={{ display: 'flex', alignItems: 'baseline', gap: 12, fontSize: 11, color: MUTED }}>
          <TourRailLine />
          <span style={{ flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>{proven} of {TOUR_CRITERIA_TOTAL} criteria proven</span>
          <span style={{ flexShrink: 0, fontVariantNumeric: 'tabular-nums' }}>{formatUsd(delivered ? 1.86 : 0.31 * state.logLines.length)}</span>
        </div>
      )}
    </div>
  )
}

function StandingPill({ delivered }: { delivered: boolean }) {
  const color = delivered ? SUCCESS : ACCENT
  return (
    <span style={{ padding: '1px 8px', borderRadius: 999, background: `color-mix(in srgb, ${color} 16%, transparent)`, color, fontSize: 11, fontWeight: 500, display: 'inline-flex', alignItems: 'center', gap: 5, flexShrink: 0 }}>
      <span style={{ width: 5, height: 5, borderRadius: '50%', background: color, animation: delivered ? undefined : 'tour-pulse-dot 1.2s ease-in-out infinite' }} />
      {delivered ? 'Delivered' : 'Working'}
    </span>
  )
}

/** The supervisor's last line, the way the rails list shows it. */
function TourRailLine() {
  const state = useSyncExternalStore(tourStore.subscribe, tourStore.getState)
  const last = state.logLines[state.logLines.length - 1]
  const [key, setKey] = useState(0)
  useEffect(() => { setKey((value) => value + 1) }, [last?.id])
  if (!last) return <span style={{ flex: 1 }}>Not started yet</span>
  return (
    <span key={key} style={{ flex: 1, minWidth: 0, overflow: 'hidden', textOverflow: 'ellipsis', whiteSpace: 'nowrap', animation: 'tour-fade-in 200ms ease-out' }}>
      <span style={{ color: last.marker === '✓' ? SUCCESS : ACCENT, marginRight: 4 }}>
        {last.marker === '✓'
          ? <Check size={11} strokeWidth={2.5} style={{ display: 'inline', verticalAlign: '-1px' }} />
          : <ArrowRight size={11} strokeWidth={2.5} style={{ display: 'inline', verticalAlign: '-1px' }} />}
      </span>
      {last.text} · {last.timestamp}
    </span>
  )
}
