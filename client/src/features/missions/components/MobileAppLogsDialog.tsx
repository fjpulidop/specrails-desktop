// ─── App log explorer (OpenSpec change `add-mobile-app-logs`) ────────────────
// The launched app's log on its simulator or emulator, recorded by the server for the run (iOS unified log of the
// app's executable, Android logcat of its uid). A live tail that follows new lines until the person scrolls away;
// level chips with counts; the app's own lines or the whole process; text or regex search with highlights; a tag
// filter; the crash (title, reason, stack with the app's frames marked) with a jump to it; expandable lines with
// copy, "only this tag" and "show in context"; copy of what is shown and the whole session as a file.
// The server filters and pages (`before` / `after` / `around`); the list is virtualized.

import { useCallback, useEffect, useMemo, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useVirtualizer } from '@tanstack/react-virtual'
import { AlertCircle, AlertOctagon, ArrowDownToLine, Check, ChevronDown, ChevronRight, Copy, Crosshair, Download, Loader2, Regex, ScrollText, Search, Tag, X } from 'lucide-react'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../../components/ui/dialog'
import { LiveDot } from '../../../components/ui/live-dot'
import { RailTrack } from '../../../components/brand/RailTrack'
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '../../../components/ui/select'
import { cn } from '../../../lib/utils'
import {
  appendEntries, appLogDownloadUrl, chipCount, chipOf, clockTime, DEFAULT_QUERY, fetchAppLogPage, formatCrash, formatEntries, LEVEL_CHIPS, levelsFor, matchParts, prependEntries,
  type AppCrash, type AppLogCursor, type AppLogEntry, type AppLogLevel, type AppLogPage, type AppLogQuery, type LevelChip,
  captureAppConsole,
} from '../lib/mobile-app-logs'

const TAIL = 1_000
const POLL_MS = 1_000
/** Lines held in the view: older ones go (scrolling up loads them again). */
const HELD = 20_000
const ROW = 22
/** Radix Select forbids an empty value: "All tags" is this one. */
const ALL_TAGS = '__all_tags__'

const LEVEL_STYLE: Record<AppLogLevel, { text: string; pill: string; row: string }> = {
  debug: { text: 'text-muted-foreground', pill: 'bg-muted text-muted-foreground', row: '' },
  info: { text: 'text-accent-info', pill: 'bg-accent-info/10 text-accent-info', row: '' },
  notice: { text: 'text-foreground', pill: 'bg-accent-info/10 text-accent-info', row: '' },
  warning: { text: 'text-accent-warning', pill: 'bg-accent-warning/15 text-accent-warning', row: 'bg-accent-warning/[0.04]' },
  error: { text: 'text-destructive', pill: 'bg-destructive/10 text-destructive', row: 'bg-destructive/[0.05]' },
  fault: { text: 'text-destructive', pill: 'bg-destructive/20 text-destructive font-semibold', row: 'bg-destructive/[0.08]' },
}
const LEVEL_LETTER: Record<AppLogLevel, string> = { debug: 'D', info: 'I', notice: 'I', warning: 'W', error: 'E', fault: 'F' }
const control = 'inline-flex h-8 shrink-0 items-center justify-center gap-1.5 rounded-md border border-border/60 px-2 text-xs text-muted-foreground transition-colors hover:bg-muted/50 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary disabled:cursor-not-allowed disabled:opacity-40'

export function MobileAppLogsDialog({ projectId, sessionId, onClose }: { projectId: string; sessionId: string; onClose: () => void }) {
  const { t } = useTranslation('agent')
  const [chips, setChips] = useState<Set<LevelChip>>(() => new Set(LEVEL_CHIPS.map((chip) => chip.id)))
  const [scope, setScope] = useState<'app' | 'all'>('app')
  const [text, setText] = useState('')
  const [search, setSearch] = useState('')
  const [regex, setRegex] = useState(false)
  const [tag, setTag] = useState('')
  const query: AppLogQuery = useMemo(() => ({ ...DEFAULT_QUERY, levels: levelsFor(chips), scope, query: search, regex, tag }), [chips, scope, search, regex, tag])

  const [entries, setEntries] = useState<AppLogEntry[]>([])
  const [page, setPage] = useState<AppLogPage | null>(null)
  const [hasBefore, setHasBefore] = useState(false)
  const [loading, setLoading] = useState(true)
  const [loadingOlder, setLoadingOlder] = useState(false)
  const [error, setError] = useState<{ kind: 'regex' | 'load' | 'missing'; text: string } | null>(null)
  const [follow, setFollow] = useState(true)
  const [unseen, setUnseen] = useState(0)
  const [expanded, setExpanded] = useState<Set<number>>(() => new Set())
  const [highlight, setHighlight] = useState<number | null>(null)
  const [copied, setCopied] = useState<'lines' | 'crash' | number | null>(null)
  const [retry, setRetry] = useState(0)
  /** The next poll asks for entries after this index (the session's next minus one). */
  const cursor = useRef(-1)
  const listRef = useRef<HTMLDivElement>(null)
  const searchRef = useRef<HTMLInputElement>(null)
  const followRef = useRef(follow)
  followRef.current = follow
  /** A "show in context" in flight: the load centers that entry instead of the tail. */
  const around = useRef<number | null>(null)

  // The typed search applies a moment after the last keystroke.
  useEffect(() => {
    const timer = setTimeout(() => setSearch(text), 250)
    return () => clearTimeout(timer)
  }, [text])

  // (Re)load for these filters: the tail, or the entry asked for in context.
  useEffect(() => {
    const controller = new AbortController()
    const target = around.current
    around.current = null
    setLoading(true)
    const at: AppLogCursor = target !== null ? { around: target } : null
    void fetchAppLogPage(projectId, sessionId, query, at, TAIL, controller.signal).then((result) => {
      if (!result.ok) {
        setError(result.status === 400 ? { kind: 'regex', text: result.error } : result.status === 404 ? { kind: 'missing', text: '' } : { kind: 'load', text: '' })
        setLoading(false)
        return
      }
      setError(null)
      setPage(result.page)
      setEntries(result.page.entries)
      setHasBefore(result.page.hasBefore)
      cursor.current = result.page.hasAfter ? (result.page.entries[result.page.entries.length - 1]?.i ?? result.page.next - 1) : result.page.next - 1
      setUnseen(0)
      setLoading(false)
      if (target === null) setFollow(true)
    }).catch(() => { /* superseded */ })
    return () => controller.abort()
  }, [projectId, sessionId, query, retry])

  // Live tail: newer entries every second while the session records.
  const live = page?.session.live ?? false
  useEffect(() => {
    if (!live || loading || error) return
    let stopped = false
    const controller = new AbortController()
    const tick = async () => {
      if (stopped) return
      const result = await fetchAppLogPage(projectId, sessionId, query, { after: cursor.current }, 2_000, controller.signal).catch(() => null)
      if (stopped || !result?.ok) return
      const fresh = result.page.entries
      cursor.current = result.page.hasAfter ? (fresh[fresh.length - 1]?.i ?? cursor.current) : result.page.next - 1
      setPage(result.page)
      if (fresh.length) {
        setEntries((held) => {
          const merged = appendEntries(held, fresh, HELD)
          if (merged.dropped) setHasBefore(true)
          return merged.entries
        })
        if (!followRef.current) setUnseen((count) => count + fresh.length)
      }
    }
    const timer = setInterval(() => { void tick() }, POLL_MS)
    return () => { stopped = true; clearInterval(timer); controller.abort() }
  }, [projectId, sessionId, query, live, loading, error])

  const virtualizer = useVirtualizer({
    count: entries.length,
    getScrollElement: () => listRef.current,
    estimateSize: () => ROW,
    overscan: 20,
    initialRect: { width: 800, height: 520 },
    getItemKey: (index) => entries[index]?.i ?? index,
    // A pane still 0px tall (opening, jsdom) keeps a fixed viewport: a bounded window of rows, never none.
    observeElementRect: (instance, cb) => {
      const element = instance.scrollElement as HTMLElement | null
      if (!element) return () => {}
      const measure = () => {
        const rect = element.getBoundingClientRect()
        cb({ width: rect.width || element.clientWidth || 800, height: rect.height || element.clientHeight || 520 })
      }
      measure()
      if (typeof ResizeObserver === 'undefined') return () => {}
      const observer = new ResizeObserver(measure)
      observer.observe(element)
      return () => observer.disconnect()
    },
  })

  // Follow: the newest line stays in view.
  useEffect(() => {
    if (follow && entries.length) virtualizer.scrollToIndex(entries.length - 1, { align: 'end' })
  }, [entries.length, follow, virtualizer])

  // A context load centers its entry.
  useEffect(() => {
    if (highlight === null || loading) return
    const index = entries.findIndex((entry) => entry.i === highlight)
    if (index >= 0) virtualizer.scrollToIndex(index, { align: 'center' })
  }, [highlight, loading, entries, virtualizer])

  const loadOlder = useCallback(async () => {
    if (loadingOlder || !hasBefore || !entries.length) return
    setLoadingOlder(true)
    const result = await fetchAppLogPage(projectId, sessionId, query, { before: entries[0]!.i }, TAIL).catch(() => null)
    setLoadingOlder(false)
    if (!result?.ok) return
    const older = result.page.entries
    setHasBefore(result.page.hasBefore)
    if (!older.length) return
    setEntries((held) => prependEntries(held, older))
    // Keep the line that was at the top where it was.
    requestAnimationFrame(() => virtualizer.scrollToIndex(older.length, { align: 'start' }))
  }, [loadingOlder, hasBefore, entries, projectId, sessionId, query, virtualizer])

  const onScroll = () => {
    const node = listRef.current
    if (!node) return
    const atBottom = node.scrollHeight - node.clientHeight - node.scrollTop < 32
    if (atBottom && !follow && live) { setFollow(true); setUnseen(0) }
    else if (!atBottom && follow) setFollow(false)
    if (node.scrollTop < 120) void loadOlder()
  }

  const showInContext = (entry: number) => {
    around.current = entry
    setHighlight(entry)
    setFollow(false)
    setChips(new Set(LEVEL_CHIPS.map((chip) => chip.id)))
    setScope('all'); setText(''); setSearch(''); setRegex(false); setTag('')
    setExpanded(new Set([entry]))
    setRetry((value) => value + 1)
  }
  const toggleChip = (chip: LevelChip, solo: boolean) => setChips((current) => {
    if (solo) return current.size === 1 && current.has(chip) ? new Set(LEVEL_CHIPS.map((c) => c.id)) : new Set([chip])
    const next = new Set(current)
    if (next.has(chip)) next.delete(chip); else next.add(chip)
    return next.size ? next : new Set(LEVEL_CHIPS.map((c) => c.id))
  })
  const copyText = async (value: string, what: 'lines' | 'crash' | number) => {
    try { await navigator.clipboard.writeText(value); setCopied(what); setTimeout(() => setCopied(null), 1_500) } catch { /* clipboard refused */ }
  }
  const jumpToLatest = () => { setFollow(true); setUnseen(0); setHighlight(null); if (entries.length) virtualizer.scrollToIndex(entries.length - 1, { align: 'end' }) }

  // "/" searches, Escape clears the search first.
  const onKeyDown = (event: React.KeyboardEvent) => {
    if (event.key === '/' && document.activeElement !== searchRef.current) { event.preventDefault(); searchRef.current?.focus() }
  }

  const session = page?.session
  const [capturing, setCapturing] = useState(false)
  const [consoleError, setConsoleError] = useState<string | null>(null)
  const captureConsole = async () => {
    setCapturing(true); setConsoleError(null)
    const outcome = await captureAppConsole(projectId, sessionId)
    setCapturing(false)
    if (!outcome.ok) setConsoleError(outcome.error || t('appLogs.captureFailed'))
  }
  const crash = session?.crash ?? null
  const status = !session ? null : crash ? 'crashed' : session.live ? 'live' : 'ended'
  const totalInScope = page ? Object.values(page.counts).reduce((sum, count) => sum + count, 0) : 0
  const filtersOn = chips.size !== LEVEL_CHIPS.length || Boolean(search) || Boolean(tag)

  return (
    <Dialog open onOpenChange={(open) => { if (!open) onClose() }}>
      <DialogContent size="workspace" layer="capture" data-testid="mobile-app-logs" onKeyDown={onKeyDown}>
        <DialogHeader icon={<ScrollText className="text-accent-info" />}>
          <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
            <DialogTitle>{t('appLogs.title')}</DialogTitle>
            {status && (
              <span data-testid="mobile-app-logs-status" data-status={status} className={cn('inline-flex h-5 items-center gap-1.5 rounded-full px-2 text-caption',
                status === 'crashed' ? 'bg-destructive/10 text-destructive' : status === 'live' ? 'bg-accent-info/10 text-accent-info' : 'bg-muted text-muted-foreground')}>
                {status === 'live' && <LiveDot tone="info" size="xs" aria-hidden />}
                {t(`appLogs.status.${status}`)}
              </span>
            )}
          </div>
          <DialogDescription>
            {session ? t('appLogs.description', { app: session.app.name || session.app.id, device: session.deviceName }) : t('appLogs.loading')}
          </DialogDescription>
        </DialogHeader>

        {crash && <CrashBanner crash={crash} copied={copied === 'crash'} onCopy={() => void copyText(formatCrash(crash), 'crash')} onJump={crash.entry !== null ? () => showInContext(crash.entry!) : undefined} />}

        <div className="flex shrink-0 flex-col gap-2 border-b border-border/50 px-5 py-2.5">
          <div className="flex flex-wrap items-center gap-2">
            <label className="relative min-w-[180px] flex-1">
              <Search className="pointer-events-none absolute left-2.5 top-2 h-4 w-4 text-muted-foreground" aria-hidden />
              <input ref={searchRef} type="search" value={text} data-testid="mobile-app-logs-search"
                onChange={(event) => setText(event.target.value)}
                onKeyDown={(event) => { if (event.key === 'Escape' && text) { event.stopPropagation(); setText(''); setSearch('') } }}
                placeholder={t('appLogs.search')} aria-label={t('appLogs.search')} aria-invalid={error?.kind === 'regex'}
                className={cn('h-8 w-full rounded-md border bg-background/50 pl-8 pr-2 font-mono text-xs outline-none focus:border-accent-primary/60', error?.kind === 'regex' ? 'border-destructive/60' : 'border-border/60')} />
            </label>
            <button type="button" className={cn(control, regex && 'border-accent-info/40 text-accent-info')} aria-pressed={regex} onClick={() => setRegex((value) => !value)}
              title={t('appLogs.regexTitle')} aria-label={t('appLogs.regex')} data-testid="mobile-app-logs-regex"><Regex className="h-3.5 w-3.5" aria-hidden /></button>
            <div role="radiogroup" aria-label={t('appLogs.scope.label')} className="inline-flex h-8 overflow-hidden rounded-md border border-border/60 text-xs">
              {(['app', 'all'] as const).map((option) => (
                <button key={option} type="button" role="radio" aria-checked={scope === option} onClick={() => setScope(option)} data-testid={`mobile-app-logs-scope-${option}`}
                  title={t(`appLogs.scope.${option}Title`)}
                  className={cn('px-2.5 transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-primary', scope === option ? 'bg-muted text-foreground' : 'text-muted-foreground hover:text-foreground')}>
                  {t(`appLogs.scope.${option}`)}
                </button>
              ))}
            </div>
            <Select value={tag || ALL_TAGS} onValueChange={(next) => setTag(next === ALL_TAGS ? '' : next)}>
              <SelectTrigger size="sm" aria-label={t('appLogs.tag')} data-testid="mobile-app-logs-tag" className="h-8 w-auto max-w-[240px] gap-1.5 text-xs">
                <Tag className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value={ALL_TAGS}>{t('appLogs.allTags')}</SelectItem>
                {tag && !page?.tags.some((entry) => entry.tag === tag) && <SelectItem value={tag}>{tag}</SelectItem>}
                {page?.tags.map((entry) => <SelectItem key={entry.tag} value={entry.tag}>{entry.tag} ({entry.count.toLocaleString()})</SelectItem>)}
              </SelectContent>
            </Select>
            <span className="mx-1 hidden h-5 w-px bg-border/60 sm:block" aria-hidden />
            <button type="button" className={cn(control, follow && 'border-accent-info/40 text-accent-info')} aria-pressed={follow} onClick={() => (follow ? setFollow(false) : jumpToLatest())} data-testid="mobile-app-logs-follow">
              <ArrowDownToLine className="h-3.5 w-3.5" aria-hidden />{t('appLogs.follow')}
            </button>
            <button type="button" className={control} disabled={!entries.length} onClick={() => void copyText(formatEntries(entries), 'lines')} title={t('appLogs.copyShown')} aria-label={t('appLogs.copyShown')}>
              {copied === 'lines' ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}
            </button>
            <a className={control} href={appLogDownloadUrl(projectId, sessionId)} download title={t('appLogs.download')} aria-label={t('appLogs.download')} data-testid="mobile-app-logs-download">
              <Download className="h-3.5 w-3.5" aria-hidden />
            </a>
          </div>
          <div className="flex flex-wrap items-center gap-1.5" role="group" aria-label={t('appLogs.levels')}>
            {LEVEL_CHIPS.map((chip) => {
              const on = chips.has(chip.id)
              const style = LEVEL_STYLE[chip.levels[0]]
              return (
                <button key={chip.id} type="button" aria-pressed={on} data-testid={`mobile-app-logs-level-${chip.id}`}
                  onClick={(event) => toggleChip(chip.id, event.altKey || event.metaKey)} title={t('appLogs.levelTitle')}
                  className={cn('inline-flex h-6 items-center gap-1.5 rounded-full border px-2.5 text-caption transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary',
                    on ? cn('border-transparent', style.pill) : 'border-border/60 text-muted-foreground opacity-60 hover:text-foreground hover:opacity-100')}>
                  {t(`appLogs.levels.${chip.id}`)}
                  <span className="tabular-nums opacity-80">{chipCount(page?.counts, chip.id).toLocaleString()}</span>
                </button>
              )
            })}
            {filtersOn && (
              <button type="button" onClick={() => { setChips(new Set(LEVEL_CHIPS.map((c) => c.id))); setText(''); setSearch(''); setTag('') }}
                className="ml-1 inline-flex h-6 items-center gap-1 rounded-full px-2 text-caption text-muted-foreground hover:text-foreground" data-testid="mobile-app-logs-clear">
                <X className="h-3 w-3" aria-hidden />{t('appLogs.clearFilters')}
              </button>
            )}
          </div>
        </div>

        {error?.kind === 'regex' && <p role="alert" className="shrink-0 border-b border-border/40 bg-destructive/5 px-5 py-2 text-xs text-destructive">{t('appLogs.invalidRegex', { error: error.text.replace(/^Invalid regular expression: /, '') })}</p>}
        {error?.kind === 'load' && <div role="alert" className="flex shrink-0 items-center gap-2 border-b border-border/40 bg-destructive/5 px-5 py-2 text-xs text-destructive"><AlertCircle className="h-3.5 w-3.5 shrink-0" aria-hidden /><span className="flex-1">{t('appLogs.loadFailed')}</span><button type="button" className={control} onClick={() => setRetry((value) => value + 1)}>{t('appLogs.retry')}</button></div>}
        {session?.truncated && <p role="status" className="shrink-0 border-b border-border/40 bg-accent-warning/5 px-5 py-1.5 text-xs text-accent-warning">{t('appLogs.truncated')}</p>}

        <DialogBody ref={listRef} onScroll={onScroll} role="log" aria-live="off" aria-label={t('appLogs.title')} tabIndex={0} data-testid="mobile-app-logs-list"
          className="relative bg-background/80 px-0 py-0 font-mono text-xs leading-5 outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-accent-primary/50">
          {hasBefore && entries.length > 0 && (
            <div className="sticky top-0 z-10 flex justify-center py-1">
              <button type="button" onClick={() => void loadOlder()} className="inline-flex h-6 items-center gap-1.5 rounded-full border border-border/60 bg-background/95 px-2.5 font-sans text-caption text-muted-foreground shadow-sm hover:text-foreground">
                {loadingOlder && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />}{t(loadingOlder ? 'appLogs.loadingOlder' : 'appLogs.loadOlder')}
              </button>
            </div>
          )}
          {loading && !entries.length ? (
            <p role="status" className="flex items-center justify-center gap-2 py-16 font-sans text-muted-foreground"><span aria-hidden className="w-16 shrink-0"><RailTrack running /></span>{t('appLogs.loading')}</p>
          ) : error?.kind === 'missing' ? (
            <p className="py-16 text-center font-sans text-muted-foreground">{t('appLogs.missing')}</p>
          ) : !entries.length ? (
            <EmptyState filtersOn={filtersOn} live={live} total={totalInScope} platform={session?.platform} t={t} />
          ) : (
            <div className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
              {virtualizer.getVirtualItems().map((item) => {
                const entry = entries[item.index]!
                return (
                  <div key={item.key} data-index={item.index} ref={virtualizer.measureElement} className="absolute left-0 top-0 w-full" style={{ transform: `translateY(${item.start}px)` }}>
                    {entry.k ? (
                      <MarkerRow entry={entry} highlighted={highlight === entry.i} />
                    ) : (
                      <EntryRow entry={entry} query={search} regex={regex} expanded={expanded.has(entry.i)} highlighted={highlight === entry.i} dim={scope === 'all' && !entry.own}
                        copied={copied === entry.i}
                        onToggle={() => setExpanded((current) => { const next = new Set(current); if (next.has(entry.i)) next.delete(entry.i); else next.add(entry.i); return next })}
                        onCopy={() => void copyText(`${clockTime(entry.t)}  ${entry.tag}  ${entry.m}`, entry.i)}
                        onContext={filtersOn || scope === 'app' ? () => showInContext(entry.i) : undefined}
                        onOnlyTag={() => setTag(entry.tag)} t={t} />
                    )}
                  </div>
                )
              })}
            </div>
          )}
          {!follow && unseen > 0 && (
            <div className="pointer-events-none sticky bottom-3 z-10 flex justify-center">
              <button type="button" onClick={jumpToLatest} data-testid="mobile-app-logs-latest"
                className="pointer-events-auto inline-flex h-7 items-center gap-1.5 rounded-full bg-accent-primary px-3 font-sans text-xs font-medium text-primary-foreground shadow-md hover:opacity-90">
                <ArrowDownToLine className="h-3.5 w-3.5" aria-hidden />{t('appLogs.newLines', { count: unseen })}
              </button>
            </div>
          )}
        </DialogBody>

        <DialogFooter className="text-xs text-muted-foreground" start={
          <span data-testid="mobile-app-logs-footer">
            {page ? t('appLogs.showing', { shown: entries.length.toLocaleString(), matched: page.matched.toLocaleString() }) : ''}
            {page && filtersOn && totalInScope > page.matched ? ` · ${t('appLogs.hidden', { count: totalInScope - page.matched })}` : ''}
            {session && !session.live && session.endReason ? ` · ${session.endReason}` : ''}
          </span>
        }>
          {session?.platform === 'ios' && session.live && !session.consoleSince
            ? <span className="inline-flex items-center gap-2">{t('appLogs.iosHint')}
                <button type="button" data-testid="mobile-app-logs-capture-console" disabled={capturing} onClick={() => void captureConsole()}
                  className="inline-flex min-h-6 items-center gap-1.5 rounded-md border border-border/60 px-2 text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60">
                  {capturing && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />}{t('appLogs.captureConsole')}
                </button>
                {consoleError && <span role="alert" className="text-destructive">{consoleError}</span>}
              </span>
            : <span>{session?.platform === 'ios' ? (session.consoleSince ? t('appLogs.consoleCaptured') : t('appLogs.iosHint')) : t('appLogs.androidHint')}</span>}
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}

type T = ReturnType<typeof useTranslation>['t']

function Highlighted({ text, query, regex }: { text: string; query: string; regex: boolean }) {
  const parts = useMemo(() => matchParts(text, query, regex), [text, query, regex])
  return <>{parts.map((part, index) => part.match ? <mark key={index} className="rounded-sm bg-accent-warning/30 px-px text-foreground">{part.text}</mark> : <span key={index}>{part.text}</span>)}</>
}

function EntryRow({ entry, query, regex, expanded, highlighted, dim, copied, onToggle, onCopy, onContext, onOnlyTag, t }: {
  entry: AppLogEntry; query: string; regex: boolean; expanded: boolean; highlighted: boolean; dim: boolean; copied: boolean
  onToggle: () => void; onCopy: () => void; onContext?: () => void; onOnlyTag: () => void; t: T
}) {
  const style = LEVEL_STYLE[entry.l]
  const level = t(`appLogs.levels.${chipOf(entry.l)}`)
  return (
    <div data-testid="mobile-app-logs-entry" data-level={entry.l} data-index={entry.i}
      className={cn('group border-l-2 px-3', style.row, highlighted ? 'border-accent-primary bg-accent-primary/10' : 'border-transparent', dim && !highlighted && 'opacity-70')}>
      <div role="button" tabIndex={-1} aria-expanded={expanded} onClick={onToggle}
        className="grid cursor-pointer grid-cols-[auto_auto_minmax(0,12rem)_minmax(0,1fr)] items-start gap-x-2.5 py-px hover:bg-muted/25">
        <span className="select-none whitespace-nowrap tabular-nums text-muted-foreground">{clockTime(entry.t)}</span>
        <span title={level} className={cn('mt-0.5 inline-flex h-4 w-4 select-none items-center justify-center rounded-sm text-caption leading-none', style.pill)}>{LEVEL_LETTER[entry.l]}</span>
        <span className="truncate text-muted-foreground" title={entry.tag}><Highlighted text={entry.tag} query={query} regex={regex} /></span>
        <span className={cn(expanded ? 'whitespace-pre-wrap break-words [overflow-wrap:anywhere]' : 'truncate', entry.l === 'debug' ? 'text-muted-foreground' : entry.l === 'error' || entry.l === 'fault' || entry.l === 'warning' ? style.text : 'text-foreground')}>
          <Highlighted text={entry.m || ' '} query={query} regex={regex} />
        </span>
      </div>
      {expanded && (
        <div className="mb-1.5 ml-[7.5rem] flex flex-wrap items-center gap-x-3 gap-y-1 font-sans text-caption text-muted-foreground">
          <span className="font-mono">{level}{entry.pid !== null ? ` · pid ${entry.pid}` : ''}{entry.tid !== null ? ` · ${t('appLogs.thread')} ${entry.tid}` : ''}{entry.own ? '' : ` · ${t('appLogs.system')}`}</span>
          <RowAction onClick={onCopy} icon={copied ? <Check className="h-3 w-3" aria-hidden /> : <Copy className="h-3 w-3" aria-hidden />}>{t('appLogs.copyLine')}</RowAction>
          <RowAction onClick={onOnlyTag} icon={<Tag className="h-3 w-3" aria-hidden />}>{t('appLogs.onlyTag')}</RowAction>
          {onContext && <RowAction onClick={onContext} icon={<Crosshair className="h-3 w-3" aria-hidden />}>{t('appLogs.context')}</RowAction>}
        </div>
      )}
    </div>
  )
}

function RowAction({ onClick, icon, children }: { onClick: () => void; icon: ReactNode; children: ReactNode }) {
  return (
    <button type="button" onClick={(event) => { event.stopPropagation(); onClick() }}
      className="inline-flex items-center gap-1 rounded px-1 py-0.5 hover:bg-muted/60 hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary">
      {icon}{children}
    </button>
  )
}

function MarkerRow({ entry, highlighted }: { entry: AppLogEntry; highlighted: boolean }) {
  const crash = entry.k === 'crash'
  return (
    <div role="separator" data-testid="mobile-app-logs-marker" data-kind={entry.k} className={cn('flex items-center gap-2 px-3 py-1 font-sans text-caption', crash ? 'text-destructive' : 'text-muted-foreground', highlighted && 'bg-accent-primary/10')}>
      <span className="h-px flex-1 bg-current opacity-25" aria-hidden />
      {crash && <AlertOctagon className="h-3.5 w-3.5" aria-hidden />}
      <span className="tabular-nums opacity-70">{clockTime(entry.t)}</span>
      <span className={cn('max-w-[70%] truncate', crash && 'font-medium')} title={entry.m}>{entry.m}</span>
      <span className="h-px flex-1 bg-current opacity-25" aria-hidden />
    </div>
  )
}

function CrashBanner({ crash, copied, onCopy, onJump }: { crash: AppCrash; copied: boolean; onCopy: () => void; onJump?: () => void }) {
  const { t } = useTranslation('agent')
  const [open, setOpen] = useState(true)
  const [all, setAll] = useState(false)
  // The frames worth reading: the app's own and what led to them; the rest on demand.
  const lastOwn = crash.frames.reduce((last, frame, index) => (frame.own ? index : last), -1)
  const shown = all ? crash.frames : crash.frames.slice(0, Math.max(6, lastOwn + 2))
  return (
    <section data-testid="mobile-app-logs-crash" aria-label={t('appLogs.crash.title')} className="shrink-0 border-b border-destructive/25 bg-destructive/[0.06] px-5 py-3">
      <div className="flex items-start gap-2.5">
        <AlertOctagon className="mt-0.5 h-4 w-4 shrink-0 text-destructive" aria-hidden />
        <div className="min-w-0 flex-1">
          <p className="text-sm font-medium text-destructive">{t('appLogs.crash.title')} <span className="font-mono text-xs font-normal">· {crash.title}</span></p>
          {crash.reason && <p className="mt-0.5 break-words font-mono text-xs text-foreground">{crash.reason}</p>}
          {crash.frames.length > 0 && (
            <button type="button" onClick={() => setOpen((value) => !value)} aria-expanded={open} className="mt-1.5 inline-flex items-center gap-1 text-caption text-muted-foreground hover:text-foreground">
              {open ? <ChevronDown className="h-3 w-3" aria-hidden /> : <ChevronRight className="h-3 w-3" aria-hidden />}{t('appLogs.crash.stack', { count: crash.frames.length })}
            </button>
          )}
          {open && crash.frames.length > 0 && (
            <ol className="mt-1 max-h-32 overflow-auto rounded-md border border-border/40 bg-background/70 py-1 font-mono text-caption">
              {shown.map((frame, index) => (
                <li key={index} data-own={frame.own || undefined} className={cn('flex gap-2 px-2', frame.own ? 'bg-accent-primary/10 text-foreground' : 'text-muted-foreground')}>
                  <span className="w-5 shrink-0 select-none text-right tabular-nums opacity-60">{index}</span>
                  <span className="break-all">{frame.text}</span>
                </li>
              ))}
              {!all && shown.length < crash.frames.length && (
                <li><button type="button" onClick={() => setAll(true)} className="px-2 text-muted-foreground underline-offset-2 hover:underline">{t('appLogs.crash.more', { count: crash.frames.length - shown.length })}</button></li>
              )}
            </ol>
          )}
        </div>
        <div className="flex shrink-0 items-center gap-1.5">
          {onJump && <button type="button" className={control} onClick={onJump} data-testid="mobile-app-logs-crash-jump"><Crosshair className="h-3.5 w-3.5" aria-hidden />{t('appLogs.crash.jump')}</button>}
          <button type="button" className={control} onClick={onCopy} title={t('appLogs.crash.copy')} aria-label={t('appLogs.crash.copy')}>{copied ? <Check className="h-3.5 w-3.5" aria-hidden /> : <Copy className="h-3.5 w-3.5" aria-hidden />}</button>
        </div>
      </div>
    </section>
  )
}

function EmptyState({ filtersOn, live, total, platform, t }: { filtersOn: boolean; live: boolean; total: number; platform?: 'ios' | 'android'; t: T }) {
  return (
    <div className="flex flex-col items-center gap-2 py-16 text-center font-sans text-xs text-muted-foreground">
      {filtersOn && total > 0 ? <p>{t('appLogs.noMatches')}</p> : live ? (
        <p className="inline-flex items-center gap-2"><span aria-hidden className="w-12 shrink-0"><RailTrack running /></span>{t('appLogs.waiting')}</p>
      ) : <p>{t('appLogs.empty')}</p>}
      {platform === 'ios' && !filtersOn && <p className="max-w-md text-muted-foreground">{t('appLogs.iosHint')}</p>}
    </div>
  )
}
