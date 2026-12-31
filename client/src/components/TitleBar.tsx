import { useSidebarPin } from '../context/SidebarPinContext'
import { isMacKeyboard, keyboardLabel } from '../lib/keyboard-label'
import { isMacTauriOverlay } from '../lib/mac-overlay'
import { useState, useCallback, useEffect, useLayoutEffect, useMemo, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useLocation } from 'react-router-dom'
import { getCurrentWindow } from '@tauri-apps/api/window'
import { BarChart3, BookOpen, Copy, Minus, Moon, PanelLeft, PanelRight, Search, Settings, Smartphone, Square, Sun, X } from 'lucide-react'
import { useDesktop } from '../hooks/useDesktop'
import { useUiMode } from '../context/UiModeContext'
import { hasRightSidebar } from '../lib/sidebar-layout'
import { cn } from '../lib/utils'
import { PlaceNavButtons } from './PlaceNavButtons'
import { Kbd } from './ui/kbd'
import { ProfileMenu } from '../features/cloud-profiles/components/ProfileMenu'
import { useCloudConnection } from '../features/cloud-profiles/hooks/useCloud'
import { InboxButton } from '../features/inbox/components/InboxButton'
import { useThemeOptional } from '../features/settings/context/ThemeContext'
import { isGraphite } from '../features/settings/lib/themes'
import { notifyError } from '../lib/notify-error'
import { requestOpenShellTool, type ShellTool } from '../lib/shell-tool-events'
import { publishTitleBarToolsInset } from '../lib/titlebar-tools-inset'

// ─── Detect Tauri environment ─────────────────────────────────────────────────

function isTauriEnv(): boolean {
  return typeof window !== 'undefined' && '__TAURI_INTERNALS__' in window
}

// ─── Window control button ────────────────────────────────────────────────────

interface WinButtonProps {
  onClick: () => void
  icon: React.ReactNode
  hoverColor?: string
  hoverTextColor?: string
  ariaLabel: string
}

function WinButton({
  onClick,
  icon,
  hoverColor = 'var(--color-accent)',
  hoverTextColor = 'var(--color-accent-foreground)',
  ariaLabel,
}: WinButtonProps) {
  const [hovered, setHovered] = useState(false)

  return (
    <button
      onClick={onClick}
      aria-label={ariaLabel}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      style={{
        width: 34,
        height: 28,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        borderRadius: 7,
        border: 'none',
        cursor: 'pointer',
        background: hovered ? hoverColor : 'transparent',
        color: hovered ? hoverTextColor : 'var(--color-muted-foreground)',
        transition: 'background 0.12s ease, color 0.12s ease',
        WebkitAppRegion: 'no-drag',
      } as React.CSSProperties}
    >
      {icon}
    </button>
  )
}

// ─── macOS search pill ────────────────────────────────────────────────────────

function SearchPill({ projectName, hidden = false }: { projectName: string | null; hidden?: boolean }) {
  const { t } = useTranslation('nav')
  const [hovered, setHovered] = useState(false)

  function handleClick() {
    window.dispatchEvent(
      new KeyboardEvent('keydown', isMacKeyboard() ? { key: 'k', metaKey: true, bubbles: true } : { key: 'k', ctrlKey: true, bubbles: true })
    )
  }

  // Agent Mode hides the pill with a fade (stays mounted so the CSS transition
  // runs BOTH ways: fade-out entering agent, fade-in returning to kanban).
  // The visible text is the project name, so the accessible name leads with it (WCAG 2.5.3
  // label-in-name) and says what the control does; the shortcut is exposed via
  // aria-keyshortcuts (per platform) and the hover title.
  return (
    <button
      onClick={handleClick}
      onMouseEnter={() => setHovered(true)}
      onMouseLeave={() => setHovered(false)}
      aria-keyshortcuts={isMacKeyboard() ? 'Meta+K' : 'Control+K'}
      aria-label={projectName ? t('titleBar.searchIn', { project: projectName }) : undefined}
      title={t('titleBar.searchShortcut', { shortcut: keyboardLabel('⌘K') })}
      aria-hidden={hidden || undefined}
      tabIndex={hidden ? -1 : undefined}
      style={{
        position: 'absolute',
        left: '50%',
        top: '50%',
        transform: `translate(-50%, -50%) scale(${hidden ? 0.96 : 1})`,
        width: '40%',
        maxWidth: 360,
        minWidth: 160,
        height: 20,
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'center',
        gap: 5,
        paddingLeft: 8,
        paddingRight: 8,
        borderRadius: 'var(--radius-control)',
        border: '1px solid color-mix(in srgb, var(--color-border) 70%, transparent)',
        cursor: 'pointer',
        background: hovered
          ? 'color-mix(in srgb, var(--color-accent) 82%, transparent)'
          : 'color-mix(in srgb, var(--color-surface) 60%, transparent)',
        color: projectName ? 'var(--color-foreground)' : 'var(--color-muted-foreground)',
        fontSize: 12,
        fontWeight: 400,
        letterSpacing: 0,
        opacity: hidden ? 0 : 1,
        pointerEvents: hidden ? 'none' : 'auto',
        transition: 'background 0.12s ease, opacity 0.22s ease, transform 0.22s ease',
        // pill is clickable, not a drag target
        WebkitAppRegion: 'no-drag',
        overflow: 'hidden',
        whiteSpace: 'nowrap',
      } as React.CSSProperties}
    >
      <Search
        size={11}
        style={{ flexShrink: 0, opacity: projectName ? 0.72 : 0.48 }}
      />
      <span
        style={{
          overflow: 'hidden',
          textOverflow: 'ellipsis',
          whiteSpace: 'nowrap',
        }}
      >
        {projectName ?? t('titleBar.searchPlaceholder')}
      </span>
      <Kbd aria-hidden="true" className="ml-1 shrink-0 opacity-70">
        {keyboardLabel('⌘K')}
      </Kbd>
    </button>
  )
}

// ─── TitleBar component ───────────────────────────────────────────────────────

/**
 * Custom frameless titlebar for the Tauri desktop app.
 *
 * macOS (titleBarStyle: Overlay): compact 28px drag region + centered search pill.
 * Windows/Linux: matching compact chrome with centered search pill and quiet
 * custom window controls.
 *
 * Shows compact sidebar controls in browser / non-Tauri contexts.
 * Must be mounted as the very first child of the root layout so it sits at
 * the top of the window and the drag region covers the full width.
 */
export function TitleBar({ showSidebarToggles = true, overlay = false }: { showSidebarToggles?: boolean; overlay?: boolean }) {
  // Every window has a title bar: it is what keeps the window's view of the cloud.
  useCloudConnection()
  const bar = isMacTauriOverlay()
    ? <MacTitleBar showSidebarToggles={showSidebarToggles} />
    : isTauriEnv()
      ? <DefaultTitleBar showSidebarToggles={showSidebarToggles} />
      : <BrowserTitleBar />
  // Main window: the bar floats, transparent, over the top of the sidebars and
  // the work area, so both sidebars run to the very top of the window (the
  // traffic lights sit on the left sidebar). The shell reserves the band
  // (`--titlebar-h`, globals.css `.titlebar-overlay`).
  return overlay ? <div className="titlebar-overlay" data-testid="titlebar-overlay">{bar}</div> : bar
}

/**
 * The app-level tools, left of the inbox, in three groups: what you watch
 * (all-projects analytics), where you take it (the mobile companion), and help
 * and configuration (docs, settings). Main window only: mission windows have no
 * shell to open them in.
 */
const SHELL_TOOL_GROUPS: { tool: ShellTool; label: string; Icon: typeof BarChart3 }[][] = [
  [{ tool: 'analytics', label: 'arcSidebar.analytics', Icon: BarChart3 }],
  [{ tool: 'companion', label: 'arcSidebar.companion', Icon: Smartphone }],
  [
    { tool: 'docs', label: 'arcSidebar.docs', Icon: BookOpen },
    { tool: 'settings', label: 'arcSidebar.settings', Icon: Settings },
  ],
]

function ShellToolButtons() {
  const { t } = useTranslation('nav')
  // The first tool's icon is the line the right sidebar's icons align to.
  const firstRef = useRef<HTMLButtonElement | null>(null)
  useLayoutEffect(() => {
    const button = firstRef.current
    if (!button) return
    const measure = () => {
      const icon = button.querySelector('svg') ?? button
      publishTitleBarToolsInset(window.innerWidth - icon.getBoundingClientRect().left)
    }
    measure()
    const observer = typeof ResizeObserver === 'undefined' ? null : new ResizeObserver(measure)
    if (button.parentElement?.parentElement) observer?.observe(button.parentElement.parentElement)
    window.addEventListener('resize', measure)
    return () => { observer?.disconnect(); window.removeEventListener('resize', measure); publishTitleBarToolsInset(null) }
  }, [])
  return <>
    {SHELL_TOOL_GROUPS.map((group, i) => (
      <div key={i} className="flex items-center gap-1">
        {i > 0 && <span aria-hidden className="mx-0.5 h-3.5 w-px bg-border" />}
        {group.map(({ tool, label, Icon }) => (
          <button
            key={tool}
            ref={tool === 'analytics' ? firstRef : undefined}
            type="button"
            aria-label={t(label)}
            title={t(label)}
            data-testid={`titlebar-tool-${tool}`}
            onClick={() => requestOpenShellTool(tool)}
            className="flex h-6 w-7 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted/50 hover:text-foreground focus-visible:outline focus-visible:outline-ring"
            style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
          >
            <Icon className="h-4 w-4" aria-hidden />
          </button>
        ))}
      </div>
    ))}
    <ThemeToggleButton />
    <span aria-hidden className="mx-0.5 h-3.5 w-px bg-border" />
  </>
}

/** Light / dark, for Graphite only: the one theme with both sides. The choice is saved. */
function ThemeToggleButton() {
  const { t } = useTranslation('nav')
  const ctx = useThemeOptional()
  if (!ctx || !isGraphite(ctx.themeId)) return null
  const dark = ctx.themeId === 'graphite'
  const label = t(dark ? 'arcSidebar.lightMode' : 'arcSidebar.darkMode')
  const Icon = dark ? Sun : Moon
  return (
    <button
      type="button"
      aria-label={label}
      title={label}
      data-testid="titlebar-theme-toggle"
      disabled={ctx.isUpdating}
      onClick={() => { ctx.setTheme(dark ? 'graphite-light' : 'graphite').catch(() => notifyError(t('arcSidebar.themeFailed'))) }}
      className="flex h-6 w-7 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted/50 hover:text-foreground focus-visible:outline focus-visible:outline-ring"
      style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
    >
      <Icon className="h-4 w-4" aria-hidden />
    </button>
  )
}

/** Web users also need a visible way back when both sidebars are hidden. */
function BrowserTitleBar() {
  const showRight = useRightSidebarMounted()
  return <div data-icon-motion className="flex h-9 shrink-0 items-center justify-between border-b border-border surface-chrome px-2">
    <div className="flex items-center gap-2"><SidebarWindowButton side="left" /><ProfileMenu /></div>
    <span className="text-xs text-muted-foreground">Specrails</span>
    {/* Same right cluster as the desktop title bar: the inbox, then the right sidebar. */}
    <div className="flex items-center gap-1">
      <ShellToolButtons />
      <InboxButton />
      {showRight ? <SidebarWindowButton side="right" /> : <span className="w-7" />}
    </div>
  </div>
}

function SidebarWindowButton({ side }: { side: 'left' | 'right' }) {
  const { t } = useTranslation('nav')
  const { leftMode, rightMode, cycleLeftMode, cycleRightMode } = useSidebarPin()
  const shown = (side === 'left' ? leftMode : rightMode) === 'pinned-open'
  const label = t(`sidebarPin.${side}.${shown ? 'hide' : 'show'}`)
  const Icon = side === 'left' ? PanelLeft : PanelRight
  // ⌘B = left sidebar, ⌥⌘B = right sidebar (VS Code / Cursor convention).
  return (
    <button
      type="button"
      aria-label={label}
      aria-pressed={shown}
      data-sidebar-toggle={side}
      title={t('sidebarPin.withShortcut', { label, shortcut: keyboardLabel(side === 'left' ? '⌘B' : '⌥⌘B') })}
      onClick={side === 'left' ? cycleLeftMode : cycleRightMode}
      className={cn(
        'flex h-6 w-7 shrink-0 items-center justify-center rounded focus-visible:outline focus-visible:outline-ring',
        shown ? 'bg-muted text-foreground' : 'text-muted-foreground hover:bg-muted/50 hover:text-foreground',
      )}
      style={{ WebkitAppRegion: 'no-drag' } as React.CSSProperties}
    >
      <Icon className="h-4 w-4" />
    </button>
  )
}

/** The right sidebar button only exists while a right sidebar is mounted
 *  (none on global routes, nor on the board without an active project). */
function useRightSidebarMounted(): boolean {
  const { pathname } = useLocation()
  const { uiMode } = useUiMode()
  const { activeProjectId, projects } = useDesktop()
  const hasActiveProject = !!activeProjectId && projects.some((p) => p.id === activeProjectId)
  return hasRightSidebar({ uiMode, pathname, hasActiveProject })
}

function MacTitleBar({ showSidebarToggles }: { showSidebarToggles: boolean }) {
  const { projects, activeProjectId } = useDesktop()
  const { uiMode } = useUiMode()
  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null
  const showRight = useRightSidebarMounted()

  return (
    <header
      data-icon-motion
      data-tauri-drag-region
      style={{
        position: 'relative',
        height: 36,
        minHeight: 36,
        background: 'var(--color-background-deep)',
        display: 'flex',
        alignItems: 'center',
        userSelect: 'none',
        flexShrink: 0,
        borderBottom: '1px solid var(--color-border)',
      }}
    >
      <div className="ml-[80px] flex items-center gap-2">{showSidebarToggles && <SidebarWindowButton side="left" />}<PlaceNavButtons />{showSidebarToggles && <ProfileMenu />}</div>
      <SearchPill projectName={activeProject?.name ?? null} hidden={uiMode === 'agent'} />
      <div className="ml-auto mr-2 flex items-center gap-1">
        {showSidebarToggles && <ShellToolButtons />}
        <InboxButton />
        {showRight && showSidebarToggles && <SidebarWindowButton side="right" />}
      </div>
    </header>
  )
}

function DefaultTitleBar({ showSidebarToggles }: { showSidebarToggles: boolean }) {
  const { t } = useTranslation('nav')
  const { projects, activeProjectId } = useDesktop()
  const { uiMode } = useUiMode()
  const activeProject = projects.find((p) => p.id === activeProjectId) ?? null
  const showRight = useRightSidebarMounted()
  const appWindow = useMemo(() => getCurrentWindow(), [])
  const [maximized, setMaximized] = useState(false)
  useEffect(() => {
    let disposed = false
    let revision = 0
    let unlisten: (() => void) | undefined
    const refresh = async () => {
      const request = ++revision
      try {
        const value = await appWindow.isMaximized?.()
        if (!disposed && request === revision) setMaximized(value === true)
      } catch { /* the window can close between resize and state retrieval */ }
    }
    void refresh()
    void appWindow.onResized?.(() => { void refresh() }).then(dispose => {
      if (disposed) dispose()
      else unlisten = dispose
    }).catch(() => {})
    return () => { disposed = true; unlisten?.() }
  }, [appWindow])

  const handleMinimize = useCallback(() => {
    void appWindow.minimize()
  }, [appWindow])

  const handleMaximize = useCallback(() => {
    void appWindow.toggleMaximize()
  }, [appWindow])

  const handleClose = useCallback(() => {
    void appWindow.close()
  }, [appWindow])

  return (
    <header
      data-icon-motion
      data-tauri-drag-region
      style={{
        position: 'relative',
        height: 36,
        minHeight: 36,
        background: 'var(--color-background-deep)',
        display: 'flex',
        alignItems: 'center',
        justifyContent: 'space-between',
        padding: '0 10px',
        userSelect: 'none',
        flexShrink: 0,
        borderBottom: '1px solid var(--color-border)',
      }}
    >
      {/* Absolutely positioned — never occupies a flex slot, so rendering it in
          both modes keeps the in-flow children identical. */}
      <SearchPill projectName={activeProject?.name ?? null} hidden={uiMode === 'agent'} />

      <div className="flex items-center gap-2">{showSidebarToggles && <SidebarWindowButton side="left" />}<PlaceNavButtons />{showSidebarToggles && <ProfileMenu />}</div>

      {/* Right: native-feeling window controls for frameless Windows/Linux */}
      <div
        style={{
          minWidth: 116,
          display: 'flex',
          justifyContent: 'flex-end',
          gap: 2,
          alignItems: 'center',
          WebkitAppRegion: 'no-drag',
        } as React.CSSProperties}
      >
        {showSidebarToggles && <ShellToolButtons />}
        <InboxButton />
        {showRight && showSidebarToggles && <SidebarWindowButton side="right" />}
        <WinButton
          onClick={handleMinimize}
          icon={<Minus size={14} strokeWidth={1.8} />}
          ariaLabel={t('titleBar.minimizeWindow')}
        />
        <WinButton
          onClick={handleMaximize}
          icon={maximized ? <Copy size={12} strokeWidth={1.8} /> : <Square size={12} strokeWidth={1.8} />}
          ariaLabel={maximized ? t('titleBar.restoreWindow') : t('titleBar.maximizeWindow')}
        />
        <WinButton
          onClick={handleClose}
          icon={<X size={15} strokeWidth={1.8} />}
          hoverColor="var(--color-destructive)"
          hoverTextColor="var(--color-destructive-foreground)"
          ariaLabel={t('titleBar.closeWindow')}
        />
      </div>
    </header>
  )
}
