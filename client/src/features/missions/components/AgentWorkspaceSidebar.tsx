import { useTranslation } from 'react-i18next'
import { Globe, TerminalSquare, FileCode2, TrainTrack, BarChart3, ListChecks } from 'lucide-react'
import { cn } from '../../../lib/utils'
import { useResizableSidebar } from '../../../hooks/useResizableSidebar'
import { SidebarResizeGrip } from '../../../components/SidebarResizeGrip'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '../../../components/ui/tooltip'
import { useSidebarPin } from '../../../context/SidebarPinContext'
import { useInterfaceLevel } from '../../../context/InterfaceLevelContext'
import { useDesktop } from '../../../hooks/useDesktop'
import { useTerminals } from '../../terminals/context/TerminalsContext'
import { useAgentWorkspace } from '../context/AgentWorkspaceContext'
import { useAgentChat } from '../context/AgentChatContext'
import { FEATURE_CODE_EXPLORER, FEATURE_TERMINAL_PANEL } from '../../../lib/feature-flags'
import { isBrowserCaptureEnabled } from '../../browser/lib/browser-capture'
import { rightSidebarMinWidth, useTitleBarToolsInset } from '../../../lib/titlebar-tools-inset'

/**
 * Agent-Mode right "On workspace" toolbar. Mirrors ProjectRightSidebar chrome
 * (border-l rail, 200ms width transition, h-12 header, bg-muted lit rows) so it
 * reads as the same family. Browser / Terminal / Files are disabled when there
 * is no active project (each tool is project-scoped).
 */
export function AgentWorkspaceSidebar() {
  const { t } = useTranslation('agent')
  const { t: tNav } = useTranslation('nav')
  const { rightMode } = useSidebarPin()
  const { activeProjectId } = useDesktop()
  const terminals = useTerminals()
  const workspace = useAgentWorkspace()
  // Inside a mission the terminal is a tab of its column (its title bar button), not a tool of this panel.
  const { active: activeMission } = useAgentChat()
  const docked = rightMode === 'pinned-open'
  const expanded = docked
  // Imperative drag-resize (208px expanded, no collapsed rail). 
  // At least as wide as it takes for its row icons to line up under the title bar's first tool.
  const minWidth = rightSidebarMinWidth(180, useTitleBarToolsInset())
  const resize = useResizableSidebar('right-workspace', {
    side: 'right', defaultWidth: Math.max(208, minWidth), min: minWidth, max: 460, collapsedWidth: 0, expanded, docked,
  })
  const noProject = !activeProjectId
  const terminalOpen = !!activeProjectId && terminals.getState(activeProjectId).visibility !== 'hidden'
  // Progressive disclosure: Rails and Specs join the panel once there are some (or while open).
  const { isVisible } = useInterfaceLevel()
  const showJobs = isVisible('rails') || workspace.jobsPaneOpen
  const showSpecs = isVisible('specs') || workspace.specsPaneOpen
  const tools: Array<{ key: string; icon: typeof Globe; label: string; onClick: () => void; disabled: boolean; disabledTitle: string; active: boolean }> = [
    // Rails sit ABOVE Browser: the Specs the agent builds alone are the first
    // thing the person reaches for from Mission mode.
    ...(showJobs ? [{
      key: 'jobs', icon: TrainTrack, label: t('workspace.rails'),
      onClick: () => workspace.toggleJobsPane(),
      disabled: noProject, disabledTitle: t('workspace.requiresProject'),
      active: workspace.jobsPaneOpen,
    }] : []),
    ...(showSpecs ? [{
      key: 'specs', icon: ListChecks, label: t('workspace.specs'),
      onClick: () => workspace.toggleSpecsPane(),
      disabled: noProject, disabledTitle: t('workspace.requiresProject'),
      active: workspace.specsPaneOpen,
    }] : []),
    {
      key: 'analytics', icon: BarChart3, label: t('workspace.analytics'),
      onClick: () => workspace.toggleAnalyticsPane(),
      disabled: noProject, disabledTitle: t('workspace.requiresProject'),
      active: workspace.analyticsPaneOpen,
    },
    ...(isBrowserCaptureEnabled()
      ? [{
          key: 'browser', icon: Globe, label: t('workspace.browser'),
          onClick: () => workspace.openBrowser(),
          // Only the project gates the tool: on the EMPTY compose screen a
          // capture materializes the draft mission (AgentBrowserCapture), so a
          // conversation is no longer a precondition.
          disabled: noProject,
          disabledTitle: t('workspace.requiresProject'),
          active: workspace.browserOpen,
        }]
      : []),
    ...(FEATURE_TERMINAL_PANEL && !activeMission
      ? [{
          key: 'terminal', icon: TerminalSquare, label: t('workspace.terminal'),
          onClick: () => { if (activeProjectId) terminals.togglePanel(activeProjectId) },
          disabled: noProject, disabledTitle: t('workspace.requiresProject'),
          active: terminalOpen,
        }]
      : []),
    ...(FEATURE_CODE_EXPLORER
      ? [{
          key: 'files', icon: FileCode2, label: t('workspace.files'),
          onClick: () => workspace.toggleCodePane(),
          disabled: noProject, disabledTitle: t('workspace.requiresProject'),
          active: workspace.codePaneOpen,
        }]
      : []),
  ]

  return (
    <aside
      ref={resize.wrapperRef}
      tabIndex={-1}
      aria-label={t('workspace.title')}
      className="relative h-full flex-shrink-0 transition-[width] duration-200 ease-in-out"
    >
    <div
      ref={resize.panelRef}
      inert={!expanded}
      aria-hidden={!expanded}
      data-testid="workspace-sidebar-panel"
      className={cn(
        'absolute inset-y-0 right-0 z-30 flex flex-col border-l border-border surface-side overflow-hidden',
        'transition-[width] duration-200 ease-in-out',
        !expanded && 'invisible border-none',
      )}
    >
      {expanded && (
        <SidebarResizeGrip
          side="right"
          dragging={resize.dragging}
          width={resize.width}
          min={180}
          max={460}
          label={tNav('sidebarPin.resize')}
          onPointerDown={resize.onGripPointerDown}
          onKeyDown={resize.onGripKeyDown}
        />
      )}

      <TooltipProvider delayDuration={150}>
      <nav aria-label={t('workspace.title')} className="flex-1 py-2 px-1.5 space-y-0.5">
        {tools.map(({ key, icon: Icon, label, onClick, disabled, disabledTitle, active }) => {
          const reasonId = `workspace-tool-${key}-disabled-reason`
          const button = (
            <button
              key={key}
              type="button"
              onClick={disabled ? undefined : onClick}
              aria-disabled={disabled || undefined}
              aria-pressed={disabled ? undefined : active}
              aria-label={!expanded ? label : undefined}
              aria-describedby={disabled ? reasonId : undefined}
              className={cn(
                'area-nav flex items-center gap-2 w-full h-8 rounded-md transition-colors',
                'focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2',
                expanded ? 'px-2' : 'px-0 justify-center',
                disabled
                  ? 'text-muted-foreground cursor-not-allowed'
                  : active
                    ? 'bg-muted text-foreground'
                    : 'text-muted-foreground hover:text-foreground hover:bg-muted/50',
              )}
              title={!disabled && !expanded ? label : undefined}
              data-area={key}
              data-active={active || undefined}
            >
              <Icon className={cn('w-4 h-4 flex-shrink-0', active && !disabled && 'text-accent-primary')} aria-hidden />
              {expanded && <span className="text-xs truncate">{label}</span>}
              {disabled && <span id={reasonId} className="sr-only">{disabledTitle}</span>}
            </button>
          )
          if (!disabled) return button
          // The reason is visible too: a tooltip on hover AND keyboard focus.
          return (
            <Tooltip key={key}>
              <TooltipTrigger asChild>{button}</TooltipTrigger>
              <TooltipContent side="left">{disabledTitle}</TooltipContent>
            </Tooltip>
          )
        })}
      </nav>
      </TooltipProvider>
    </div>
    </aside>
  )
}
