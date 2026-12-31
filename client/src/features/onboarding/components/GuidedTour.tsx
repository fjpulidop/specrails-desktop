import { useCallback, useEffect, useId, useLayoutEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ChevronLeft, ChevronRight, GitPullRequest, Layers, Moon, Smartphone, X, type LucideIcon } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import { SegmentedControl } from '../../../components/ui/segmented-control'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../components/ui/select'
import { useStartupQueue } from '../../../hooks/useStartupQueue'
import { LANGUAGE_IDS, LANGUAGES, type LanguageId } from '../../../lib/i18n'
import { keyboardLabel } from '../../../lib/keyboard-label'
import { LAYER_CLASS } from '../../../lib/layers'
import { REPLAY_TOUR_EVENT } from '../../../lib/onboarding-events'
import { decideTour } from '../../../lib/startup-queue'
import { cn } from '../../../lib/utils'
import { useLanguageOptional } from '../../settings/context/LanguageContext'
import { useThemeOptional } from '../../settings/context/ThemeContext'
import { isGraphite } from '../../settings/lib/themes'
import { countCards, findAnchor, FRESH_TOURS, nextStep, placeCard, readTours, TOURS, tourRunning, writeTours, type Rect, type TourId, type TourProgress } from '../lib/tour-model'
import { SampleProjectEntry } from './SampleProjectEntry'

const FOLLOW_MS = 250

function dialogOpen(): boolean {
  return !!document.querySelector('[role="dialog"]:not([hidden]), [role="alertdialog"]:not([hidden])')
}

interface GuidedTourProps {
  /** The mode on screen, or null while something else is (a global page, the Board without a project). */
  surface: TourId | null
  hasProjects: boolean
  /** The Board is part of this person's interface (progressive disclosure): the tour may end by offering it. */
  boardShown?: boolean
  /** The guided interface level: some surfaces appear later, and the copy says so. */
  guided?: boolean
  onAddProject: () => void
  onOpenBoard: () => void
  /** "Replay tour" was asked for: bring a mode's main page on screen. */
  onReplay: () => void
}

/**
 * The guided tour: a small card beside the part of the app it explains, with a
 * ring around it. It never blocks: the app stays usable, the card steps aside
 * while a dialog is open, and it can be skipped at any point. It starts by itself
 * once per mode (Mission at the first clean launch, the Board the first time it is
 * opened) and remembers where the viewer was.
 */
export function GuidedTour({ surface, hasProjects, boardShown = true, guided = false, onAddProject, onOpenBoard, onReplay }: GuidedTourProps) {
  const [tours, setTours] = useState(readTours)
  // A launch with a crash to explain or work to resume leaves the tour for the next one.
  const startup = useStartupQueue()
  const [launch, setLaunch] = useState<'pending' | 'show' | 'defer'>('pending')
  const decision = decideTour(startup)
  useEffect(() => { setLaunch((current) => (current === 'pending' ? decision : current)) }, [decision])

  const replayRef = useRef(onReplay)
  replayRef.current = onReplay
  useEffect(() => {
    const replay = () => {
      writeTours(FRESH_TOURS)
      setTours(FRESH_TOURS)
      setLaunch('show')
      replayRef.current()
    }
    window.addEventListener(REPLAY_TOUR_EVENT, replay)
    return () => window.removeEventListener(REPLAY_TOUR_EVENT, replay)
  }, [])

  const update = useCallback((id: TourId, patch: Partial<TourProgress>) => {
    setTours((current) => {
      const next = { ...current, [id]: { ...current[id], ...patch } }
      writeTours(next)
      return next
    })
  }, [])

  const active = launch === 'show' && surface && !tours[surface].done ? surface : null
  // A tour about to start counts as running: what waits for it (the sample guide, the
  // "coming from Claude Code / Codex" hints) never shows up under its first card.
  const awaiting = launch === 'pending' && surface !== null && !tours[surface].done
  // Said before any of them looks (a layout effect): they may mount with this in one go.
  useLayoutEffect(() => { tourRunning.set(active !== null || awaiting) }, [active, awaiting])
  useEffect(() => () => tourRunning.set(false), [])

  if (!active) return null
  return (
    <TourCard
      key={active}
      id={active}
      step={tours[active].step}
      hasProjects={hasProjects}
      boardShown={boardShown}
      guided={guided}
      onStep={(step) => update(active, { step })}
      onEnd={() => update(active, { done: true })}
      onAddProject={onAddProject}
      onOpenBoard={onOpenBoard}
    />
  )
}

function TourCard({ id, step, hasProjects, boardShown, guided, onStep, onEnd, onAddProject, onOpenBoard }: {
  id: TourId
  step: number
  hasProjects: boolean
  boardShown: boolean
  guided: boolean
  onStep: (step: number) => void
  onEnd: () => void
  onAddProject: () => void
  onOpenBoard: () => void
}) {
  const { t } = useTranslation('onboarding')
  const titleId = useId()
  const cardRef = useRef<HTMLElement>(null)
  const current = TOURS[id][step]
  const [target, setTarget] = useState<Rect | null>(null)
  const [aside, setAside] = useState(dialogOpen)
  const [place, setPlace] = useState<{ top: number; left: number } | null>(null)

  // Follow the target: the app stays usable, so anything can move or disappear.
  useLayoutEffect(() => {
    const measure = () => {
      setAside(dialogOpen())
      const rect = findAnchor(current)
      setTarget((prev) => (JSON.stringify(prev) === JSON.stringify(rect) ? prev : rect))
      const card = cardRef.current
      if (!card || card.hidden) return
      const next = placeCard(rect, { width: card.offsetWidth, height: card.offsetHeight }, { width: window.innerWidth, height: window.innerHeight })
      setPlace((prev) => (prev?.top === next.top && prev.left === next.left ? prev : next))
    }
    measure()
    const timer = window.setInterval(measure, FOLLOW_MS)
    window.addEventListener('resize', measure)
    window.addEventListener('scroll', measure, true)
    return () => {
      window.clearInterval(timer)
      window.removeEventListener('resize', measure)
      window.removeEventListener('scroll', measure, true)
    }
  }, [current, aside])

  const onScreen = (candidate: typeof current): boolean => findAnchor(candidate) !== null
  const forward = nextStep(id, step, 1, onScreen)
  const back = nextStep(id, step, -1, onScreen)
  const toBoard = forward === null && id === 'mission' && hasProjects && boardShown
  const key = `tour.${id}.${current.id}`
  // Guided: the side panel shows its rails and specs only once there are some.
  const bodyKey = guided && id === 'mission' && current.id === 'panel' ? `${key}.bodyGuided` : `${key}.body`

  return (
    <>
      {target && !aside && (
        <div
          aria-hidden
          data-testid="tour-highlight"
          className={cn('pointer-events-none fixed rounded-panel border-2 border-accent-primary/70', LAYER_CLASS.floatingChat)}
          style={{ top: target.top - 4, left: target.left - 4, width: target.width + 8, height: target.height + 8 }}
        />
      )}
      {/* Out of sight and not unmounted: the sample project's dialog is opened from this card, and lives in it. */}
      <section
        ref={cardRef}
        hidden={aside}
        aria-labelledby={titleId}
        data-testid="guided-tour"
        data-tour-id={id}
        data-step={current.id}
        onKeyDown={(e) => { if (e.key === 'Escape') { e.stopPropagation(); onEnd() } }}
        className={cn('fixed w-[min(21rem,calc(100vw-1.5rem))] space-y-3 rounded-panel border border-border bg-popover p-4 text-popover-foreground shadow-3', !place && 'invisible', LAYER_CLASS.floatingChat)}
        style={place ?? { top: 0, left: 0 }}
      >
        <header className="flex items-start justify-between gap-2">
          <div className="min-w-0">
            <p className="text-caption text-muted-foreground" data-testid="tour-count">
              {t('tour.count', { mode: t(`tour.mode.${id}`), ...countCards(id, step, onScreen) })}
            </p>
            <h2 id={titleId} className="text-title">{t(`${key}.title`)}</h2>
          </div>
          <Button size="icon" variant="ghost" className="-mr-1.5 -mt-1 size-7 shrink-0" onClick={onEnd} aria-label={t('tour.skip')} title={t('tour.skip')} data-testid="tour-close">
            <X className="size-3.5" aria-hidden />
          </Button>
        </header>

        <p className="text-body text-muted-foreground" aria-live="polite">{t(bodyKey, { search: keyboardLabel('⌘K') })}</p>

        {current.id === 'welcome' && <WelcomePreferences />}
        {current.id === 'beyond' && <Differentiators />}
        {current.id === 'projects' && !hasProjects && (
          <div className="flex flex-wrap items-start gap-2">
            <Button size="sm" onClick={onAddProject} data-testid="tour-add-project">{t('tour.addProject')}</Button>
            <SampleProjectEntry />
          </div>
        )}

        <footer className="flex items-center justify-between gap-2">
          {forward !== null || toBoard ? (
            <Button size="sm" variant="ghost" className="-ml-2 text-muted-foreground" onClick={onEnd} data-testid="tour-skip">
              {t(forward !== null ? 'tour.skip' : 'guide.done')}
            </Button>
          ) : <span />}
          <div className="flex items-center gap-1">
            {back !== null && (
              <Button size="sm" variant="ghost" onClick={() => onStep(back)} className="gap-1" data-testid="tour-back">
                <ChevronLeft className="size-3.5" aria-hidden />{t('guide.back')}
              </Button>
            )}
            {forward !== null ? (
              <Button size="sm" onClick={() => onStep(forward)} className="gap-1" data-testid="tour-next">
                {t(current.id === 'welcome' ? 'tour.start' : 'guide.next')}<ChevronRight className="size-3.5" aria-hidden />
              </Button>
            ) : toBoard ? (
              <Button size="sm" onClick={() => { onEnd(); onOpenBoard() }} data-testid="tour-open-board">{t('tour.openBoard')}</Button>
            ) : (
              <Button size="sm" onClick={onEnd} data-testid="tour-done">{t('guide.done')}</Button>
            )}
          </div>
        </footer>
      </section>
    </>
  )
}

const DIFFERENTIATORS: ReadonlyArray<{ id: 'parallel' | 'overnight' | 'phone' | 'delivery'; Icon: LucideIcon }> = [
  { id: 'parallel', Icon: Layers },
  { id: 'overnight', Icon: Moon },
  { id: 'phone', Icon: Smartphone },
  { id: 'delivery', Icon: GitPullRequest },
]

/** What Specrails adds around the chat a CLI user already knows: four short lines, nothing to do. */
function Differentiators() {
  const { t } = useTranslation('onboarding')
  return (
    <ul className="space-y-2" data-testid="tour-differentiators">
      {DIFFERENTIATORS.map(({ id, Icon }) => (
        <li key={id} className="flex items-start gap-2.5">
          <Icon className="mt-0.5 size-3.5 shrink-0 text-accent-primary" aria-hidden />
          <span className="min-w-0 space-y-0.5">
            <span className="block text-label text-foreground">{t(`tour.mission.beyond.items.${id}.title`)}</span>
            <span className="block text-xs text-muted-foreground">{t(`tour.mission.beyond.items.${id}.body`)}</span>
          </span>
        </li>
      ))}
    </ul>
  )
}

type Look = 'system' | 'graphite-light' | 'graphite'

/** Language and look, asked once and first: the rest of the tour reads in them. */
function WelcomePreferences() {
  const { t } = useTranslation('onboarding')
  const language = useLanguageOptional()
  const theme = useThemeOptional()
  const look: Look | null = theme && (theme.preference === 'system' ? 'system' : isGraphite(theme.preference) ? theme.preference : null)
  return (
    <div className="space-y-2">
      {language && (
        <div className="flex items-center justify-between gap-3">
          <span className="text-label">{t('tour.language')}</span>
          <Select value={language.languageId} onValueChange={(next) => { void language.setLanguage(next as LanguageId).catch(() => { /* it reverts by itself */ }) }}>
            <SelectTrigger size="sm" aria-label={t('tour.language')} data-testid="tour-language"><SelectValue /></SelectTrigger>
            <SelectContent>
              {LANGUAGE_IDS.map((lang) => <SelectItem key={lang} value={lang}>{LANGUAGES[lang].nativeName}</SelectItem>)}
            </SelectContent>
          </Select>
        </div>
      )}
      {theme && look && (
        <div className="flex items-center justify-between gap-3">
          <span className="text-label">{t('tour.look')}</span>
          <SegmentedControl<Look>
            label={t('tour.look')}
            value={look}
            options={[
              { value: 'system', label: t('tour.lookSystem') },
              { value: 'graphite-light', label: t('tour.lookLight') },
              { value: 'graphite', label: t('tour.lookDark') },
            ]}
            onChange={(next) => { void theme.setTheme(next).catch(() => { /* it reverts by itself */ }) }}
          />
        </div>
      )}
    </div>
  )
}
