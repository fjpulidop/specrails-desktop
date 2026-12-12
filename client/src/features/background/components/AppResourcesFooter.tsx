import { useState, type ComponentType, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Activity, Box, MessagesSquare, ChevronRight, Cog, Cpu, GitBranch, HardDrive, Plug, Smartphone, Sparkles, Terminal, TrainTrack } from 'lucide-react'
import { HoverPopover } from '../../../components/ui/hover-popover'
import { cn } from '../../../lib/utils'
import { openAppSettings } from '../../../lib/app-settings-events'
import { formatBytes } from '../lib/format-bytes'
import { useAppResources } from '../hooks/useAppResources'
import { useRunPorts } from '../hooks/useRunPorts'
import { RunPortsSection } from './RunPortsSection'
import { ExecutionSlotsSection } from './ExecutionSlotsSection'
import { useExecutionSlots } from '../hooks/useExecutionSlots'
import type { SlotsSnapshot } from '../lib/execution-slots-api'
import type { RunPortsSnapshot } from '../lib/run-ports-api'
import type { AppResourceCategory, AppResourceCategoryId, AppResourceItem, AppResourcesSnapshot } from '../lib/app-resources-api'
import type { ResourceSample } from '../lib/mission-resources-api'
import { ServerResponsiveness } from '../../diagnostics/components/ServerResponsiveness'
import { MemoryNotice, useSwappedLabel } from './MemoryNotice'
import { DeviceActions } from './DeviceActions'

const CATEGORY_STYLE: Record<AppResourceCategoryId, { icon: ComponentType<{ className?: string }>; bar: string }> = {
  missions: { icon: MessagesSquare, bar: 'bg-accent-primary' },
  rails: { icon: TrainTrack, bar: 'bg-accent-secondary' },
  background: { icon: Cog, bar: 'bg-accent-info' },
  terminals: { icon: Terminal, bar: 'bg-accent-success' },
  tapflow: { icon: Smartphone, bar: 'bg-accent-warning' },
  'agent-cli': { icon: Sparkles, bar: 'bg-accent-intent' },
  mcp: { icon: Plug, bar: 'bg-accent-review' },
  git: { icon: GitBranch, bar: 'bg-foreground' },
  other: { icon: Box, bar: 'bg-muted-foreground' },
  server: { icon: Cpu, bar: 'bg-accent-highlight' },
}

export function formatCpu(percent: number): string {
  return `${percent.toFixed(percent >= 100 ? 0 : 1)}%`
}

/** Memory trend as a tiny line: decorative next to the numbers it summarises. */
function Sparkline({ samples }: { samples: ResourceSample[] }) {
  if (samples.length < 2) return null
  const values = samples.map(sample => sample.memoryBytes)
  const max = Math.max(...values)
  const min = Math.min(...values)
  const span = max - min || 1
  const points = values.map((value, index) => `${(index / (values.length - 1)) * 100},${22 - ((value - min) / span) * 20}`).join(' ')
  return <svg data-testid="app-resources-sparkline" aria-hidden="true" viewBox="0 0 100 24" preserveAspectRatio="none" className="h-6 w-full text-accent-info">
    <polyline points={points} fill="none" stroke="currentColor" strokeWidth={1.5} vectorEffect="non-scaling-stroke" />
  </svg>
}

function Metric({ label, value, hint, note }: { label: string; value: string; hint?: string; note?: string | null }) {
  return <div className="min-w-0 rounded-card bg-muted px-2 py-1.5" title={hint}>
    <div className="text-caption text-muted-foreground">{label}</div>
    <div className="num truncate text-title text-foreground">{value}</div>
    {note && <div className="num truncate text-caption text-muted-foreground">{note}</div>}
  </div>
}

function ItemRow({ item }: { item: AppResourceItem }) {
  const { t } = useTranslation('resources')
  const swapped = useSwappedLabel()(item.swappedBytes)
  const label = item.label === 'Specrails server' ? t('items.server') : item.label || t('items.untitled')
  return <li className="py-0.5 pl-6 text-caption">
    <div className="flex items-center gap-2">
      <span className="min-w-0 flex-1 truncate text-foreground" title={label}>
        {label}
        {item.projectName && <span className="text-muted-foreground"> · {item.projectName}</span>}
      </span>
      <span className="num w-12 shrink-0 text-right text-muted-foreground">{formatCpu(item.cpuPercent)}</span>
      <span className="num w-16 shrink-0 text-right text-foreground" title={swapped ?? undefined}>{formatBytes(item.memoryBytes)}</span>
      <span className="num w-6 shrink-0 text-right text-muted-foreground">{item.processCount}</span>
    </div>
    {swapped && <div className="num pr-[5.5rem] text-right text-muted-foreground">{swapped}</div>}
    {item.runaway && <MemoryNotice runaway={item.runaway} deviceId={item.deviceId} device={label} />}
    {item.deviceId && <DeviceActions device={label} deviceId={item.deviceId} open={item.open} showShutDown={!item.runaway} />}
  </li>
}

function CategoryRow({ category }: { category: AppResourceCategory }) {
  const { t } = useTranslation('resources')
  // A leaking process is shown without having to open its category.
  const [expanded, setExpanded] = useState(() => category.items.some(item => item.runaway))
  const { icon: Icon, bar } = CATEGORY_STYLE[category.id]
  const name = t(`categories.${category.id}`)
  return <li data-testid={`app-resources-category-${category.id}`}>
    <button type="button" aria-expanded={expanded} aria-label={t('toggleCategory', { category: name })} onClick={() => setExpanded(value => !value)}
      className="flex w-full items-center gap-2 rounded-control px-1 py-1 text-label hover:bg-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary">
      <ChevronRight className={cn('h-3 w-3 shrink-0 text-muted-foreground transition-transform', expanded && 'rotate-90')} aria-hidden />
      <span aria-hidden className={cn('h-2 w-2 shrink-0 rounded-full', bar)} />
      <Icon className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
      <span className="min-w-0 flex-1 truncate text-left text-foreground">{name}</span>
      <span className="num w-12 shrink-0 text-right text-muted-foreground">{formatCpu(category.cpuPercent)}</span>
      <span className="num w-16 shrink-0 text-right text-foreground">{formatBytes(category.memoryBytes)}</span>
      <span className="num w-6 shrink-0 text-right text-muted-foreground">{category.processCount}</span>
    </button>
    {expanded && <ul className="pb-1">{category.items.map(item => <ItemRow key={`${item.label}:${item.projectId ?? ''}:${item.chatId ?? ''}:${item.runId ?? ''}`} item={item} />)}</ul>}
  </li>
}

/** The popover body: totals, memory split by category and expandable per-category rows. */
export function AppResourcesPanel({ snapshot, error, open = false, ports = null, slots = null, onSlotsChanged }: { snapshot: AppResourcesSnapshot | null; error: string | null; open?: boolean; ports?: RunPortsSnapshot | null; slots?: SlotsSnapshot | null; onSlotsChanged?: () => void }) {
  const { t } = useTranslation('resources')
  const totals = snapshot?.totals
  const memory = totals?.memoryBytes ?? 0
  const swapped = useSwappedLabel()(totals?.swappedBytes)
  return <div data-testid="app-resources-panel" className="space-y-3">
    <div className="flex items-start gap-2">
      <Activity className="mt-0.5 h-4 w-4 shrink-0 text-accent-info" aria-hidden />
      <div className="min-w-0">
        <div className="text-strong text-foreground">{t('title')}</div>
        <div className="text-caption text-muted-foreground">{t('subtitle')}</div>
      </div>
    </div>
    {error && <p role="alert" className="text-caption text-destructive">{t('error', { error })}</p>}
    {!snapshot && !error && <p className="text-caption text-muted-foreground">{t('loading')}</p>}
    {snapshot && !snapshot.supported && <p className="text-caption text-muted-foreground">{t('unsupported')}</p>}
    {snapshot?.supported && <>
      <div className="grid grid-cols-3 gap-2">
        <Metric label={t('cpu')} value={formatCpu(snapshot.totals.cpuPercent)} hint={snapshot.cpuCores ? t('cpuShareHint', { cores: snapshot.cpuCores }) : undefined} />
        <Metric label={t('memory')} value={formatBytes(snapshot.totals.memoryBytes)} hint={t('memoryNotice.inRamHint')} note={swapped} />
        <Metric label={t('processes')} value={String(snapshot.totals.processCount)} />
      </div>
      <Sparkline samples={snapshot.history ?? []} />
      {snapshot.categories.length === 0 ? <p className="text-caption text-muted-foreground">{t('empty')}</p> : <>
        <div className="space-y-1.5">
          <div className="text-caption text-muted-foreground">{t('memoryByCategory')}</div>
          <div data-testid="app-resources-bar" role="img" aria-label={t('memoryByCategory')} className="flex h-2 w-full overflow-hidden rounded-full bg-muted">
            {snapshot.categories.map(category => memory > 0 && category.memoryBytes > 0 && <span key={category.id} className={cn('h-full', CATEGORY_STYLE[category.id].bar)} style={{ width: `${(category.memoryBytes / memory) * 100}%` }} />)}
          </div>
          <ul className="flex flex-wrap gap-x-3 gap-y-1 text-caption text-muted-foreground">
            {snapshot.categories.map(category => <li key={category.id} className="flex items-center gap-1">
              <span aria-hidden className={cn('h-2 w-2 rounded-full', CATEGORY_STYLE[category.id].bar)} />
              <span>{t(`categories.${category.id}`)}</span>
              <span className="num">{memory > 0 ? Math.round((category.memoryBytes / memory) * 100) : 0}%</span>
            </li>)}
          </ul>
        </div>
        <div>
          <div className="flex items-center gap-2 px-1 pb-1 text-caption text-muted-foreground">
            <span className="flex-1 pl-12">{t('source')}</span>
            <span className="w-12 text-right">{t('cpu')}</span>
            <span className="w-16 text-right">{t('memory')}</span>
            <span className="w-6 text-right" title={t('processes')}><span aria-hidden>#</span><span className="sr-only">{t('processes')}</span></span>
          </div>
          <ul>{snapshot.categories.map(category => <CategoryRow key={category.id} category={category} />)}</ul>
        </div>
      </>}
    </>}
    <ServerResponsiveness active={open} />
    <RunPortsSection snapshot={ports} />
    <ExecutionSlotsSection snapshot={slots} onChanged={onSlotsChanged} />
    <button type="button" data-testid="app-resources-retained" onClick={() => openAppSettings('storage', 'retainedWorktrees')}
      className="flex w-full items-center gap-2 rounded-control px-1 py-1 text-left text-caption text-muted-foreground hover:bg-muted hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary">
      <HardDrive className="h-3.5 w-3.5 shrink-0" aria-hidden />
      <span className="min-w-0 flex-1 truncate">{t('retained.storageLink')}</span>
      <span className="shrink-0 text-foreground">{t('retained.storageLinkAction')}</span>
    </button>
  </div>
}

/** Processes Specrails started for work (everything but its own server); 0 when nothing runs. */
export function workProcessCount(snapshot: AppResourcesSnapshot | null): number {
  if (!snapshot?.supported) return 0
  return snapshot.categories.filter(category => category.id !== 'server').reduce((sum, category) => sum + category.processCount, 0)
}

/** The simulators/emulators Tapflow runs now (each with its Open and Shut down), from a snapshot. */
export function runningDevices(snapshot: AppResourcesSnapshot | null): AppResourceItem[] {
  if (!snapshot?.supported) return []
  return snapshot.categories.find(category => category.id === 'tapflow')?.items.filter(item => item.deviceId) ?? []
}

/** The status bar's icon buttons: the title bar's size and manner (28 × 24, a 16 px icon, grey until hovered). */
const STATUS_ICON_BUTTON = 'relative flex h-6 w-7 shrink-0 items-center justify-center rounded text-muted-foreground hover:bg-muted/50 hover:text-foreground focus-visible:outline focus-visible:outline-ring'
/** A count on a status-bar icon, placed like the inbox's, quiet because it is no alert. */
const STATUS_COUNT = 'num absolute -right-0.5 -top-0.5 grid h-3.5 min-w-3.5 place-items-center rounded-pill bg-muted px-1 text-caption leading-none text-foreground'

/**
 * Status-bar chip while a simulator/emulator runs (only then): how many, and on hover each one with Open
 * and Shut down, so a device someone else launched (a loop, an MCP client) can always be shown or stopped.
 */
function DevicesIndicator({ devices }: { devices: AppResourceItem[] }) {
  const { t } = useTranslation('resources')
  if (!devices.length) return null
  return <HoverPopover label={t('devices.title')} description={t('devices.description')} testId="devices-popover" width={320}
    trigger={<button type="button" data-testid="devices-trigger" aria-label={t('devices.openList', { count: devices.length })} title={t('devices.title')}
      className={STATUS_ICON_BUTTON}>
      <Smartphone className="h-4 w-4 shrink-0" aria-hidden />
      <span aria-hidden className={STATUS_COUNT}>{devices.length}</span>
    </button>}>
    <ul className="space-y-2" data-testid="devices-list">
      {devices.map(device => <li key={device.deviceId} className="text-caption">
        <div className="flex items-center gap-2">
          <span className="min-w-0 flex-1 truncate text-foreground" title={device.label}>{device.label}</span>
          <span className="num shrink-0 text-muted-foreground">{formatBytes(device.memoryBytes)}</span>
        </div>
        {device.runaway && <MemoryNotice runaway={device.runaway} deviceId={device.deviceId} device={device.label} />}
        <DeviceActions device={device.label} deviceId={device.deviceId} open={device.open} showShutDown={!device.runaway} />
      </li>)}
    </ul>
  </HoverPopover>
}

/** Persistent status-bar control with a process count when measured. Hover or click opens
 * the memory and CPU breakdown and enables fast polling. `extra` renders at the end of the popover. */
export function AppResourcesFooter({ extra }: { extra?: ReactNode } = {}) {
  const { t } = useTranslation('resources')
  const [open, setOpen] = useState(false)
  const { snapshot, error } = useAppResources(open)
  const { snapshot: ports } = useRunPorts(open)
  const { snapshot: slots, refresh: refreshSlots } = useExecutionSlots(open)
  const count = snapshot?.supported && !error ? workProcessCount(snapshot) : null
  return <><DevicesIndicator devices={runningDevices(snapshot)} /><HoverPopover label={t('title')} description={t('subtitle')} testId="app-resources-popover" width={384} onOpenChange={setOpen}
    trigger={<button type="button" data-testid="app-resources-trigger"
      aria-label={count === null ? t('title') : t('openWithSummary', { count })} title={t('title')}
      className={STATUS_ICON_BUTTON}>
      <Activity className="h-4 w-4 shrink-0" aria-hidden />
      {count !== null && <span aria-hidden data-testid="app-resources-count" className={STATUS_COUNT}>{count}</span>}
    </button>}>
    <AppResourcesPanel snapshot={snapshot} error={error} open={open} ports={ports} slots={slots} onSlotsChanged={() => void refreshSlots()} />
    {extra}
  </HoverPopover></>
}
