import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { useDesktop } from '../../../hooks/useDesktop'
import { repositoryApiBase, projectRepositories } from '../../projects/lib/project-repositories'
import { formatVerificationCommand, parseVerificationCommand, isAgentRuntimeSettingsResponse, isVerificationSuggestionsResponse, type ProjectChecks, type AgentRuntimeSettingsResponse, type RuntimeVerificationCommand, type VerificationSuggestion } from '../lib/agent-runtime'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../components/ui/card'
import { Input } from '../../../components/ui/input'
import { Button } from '../../../components/ui/button'
import { SettingsSelect } from './SettingsSelect'
import { ArrowDown, ArrowUp } from 'lucide-react'

interface VerificationRow { label?: string; original?: RuntimeVerificationCommand; repositoryId: string; line: string; reason?: string }
function rowsFrom(commands: RuntimeVerificationCommand[] | undefined): VerificationRow[] { return (commands ?? []).map(command => ({ original: command, label: command.label, repositoryId: command.repositoryId, line: formatVerificationCommand(command) })) }
/** Rows → saved entries; the first invalid line is reported through `onInvalid` (null result). */
function readRows(rows: VerificationRow[], onInvalid: (line: string) => void): RuntimeVerificationCommand[] | null {
  const commands: RuntimeVerificationCommand[] = []
  for (const row of rows) {
    if (!row.line.trim() && !row.repositoryId) continue
    const parsed = parseVerificationCommand(row.line)
    if (!parsed || !row.repositoryId) { onInvalid(row.line || '∅'); return null }
    commands.push({ ...row.original, ...(row.label !== undefined ? { label: row.label.trim() || undefined } : {}), repositoryId: row.repositoryId, ...parsed })
  }
  return commands
}

/** One repository-scoped command list (verification checks or setup commands): repository, command line, label, reorder, remove, add.
 *  `keys` selects the i18n namespace branch so every visible string and accessible name stays distinct per list. */
function CommandListEditor({ rows, repositories, onChange, keys, placeholder, toolbar, testId }: {
  rows: VerificationRow[]; repositories: Array<{ id: string; name: string }>; onChange: (rows: VerificationRow[]) => void
  keys: 'verification' | 'setup'; placeholder: string; toolbar?: ReactNode; testId: string
}) {
  const { t } = useTranslation('agentRuntime')
  const update = (index: number, patch: Partial<VerificationRow>) => onChange(rows.map((item, i) => i === index ? { ...item, ...patch } : item))
  const swap = (index: number, other: number) => { const moved = [...rows]; [moved[other], moved[index]] = [moved[index], moved[other]]; onChange(moved) }
  return <div className="space-y-3" data-testid={testId}>
    <div className="flex flex-wrap items-center justify-between gap-2">
      <p className="text-xs text-muted-foreground">{t(`${keys}.hint`)}</p>
      {toolbar}
    </div>
    {keys === 'setup' && rows.length === 0 && <p className="text-xs text-muted-foreground">{t('setup.empty')}</p>}
    {rows.map((row, index) => <div key={index} className="grid gap-2 sm:grid-cols-[minmax(8rem,1fr)_2fr_auto]">
      <label className="space-y-1 text-xs">{t(`${keys}.repository`)}
        {repositories.length
          ? <SettingsSelect
            aria-label={t(`${keys}.repository`)}
            value={row.repositoryId}
            onChange={(value) => update(index, { repositoryId: value })}
            options={[
              ...(!repositories.some((repository) => repository.id === row.repositoryId) ? [{ value: row.repositoryId, label: row.repositoryId || '—' }] : []),
              ...repositories.map((repository) => ({ value: repository.id, label: repository.name })),
            ]}
          />
          : <Input value={row.repositoryId} onChange={(event) => update(index, { repositoryId: event.target.value })} />}
      </label>
      <div className="space-y-1 text-xs">
        <label className="block space-y-1">{t(`${keys}.command`)}<Input className="font-mono" spellCheck={false} placeholder={placeholder} value={row.line} onChange={(event) => update(index, { line: event.target.value, reason: undefined })} /></label>
        <label className="block space-y-1">{t(`${keys}.label`)}<Input maxLength={256} value={row.label ?? ''} onChange={event => update(index, { label: event.target.value })} /></label>
        {row.reason && <span className="block text-xs text-muted-foreground">{t('verification.reason', { reason: row.reason })}</span>}
      </div>
      <div className="flex items-end gap-1">
        <Button size="sm" variant="ghost" aria-label={`${t(`${keys}.moveUp`)} ${index + 1}`} disabled={index === 0} onClick={() => swap(index, index - 1)}><ArrowUp className="h-3.5 w-3.5" aria-hidden /></Button>
        <Button size="sm" variant="ghost" aria-label={`${t(`${keys}.moveDown`)} ${index + 1}`} disabled={index === rows.length - 1} onClick={() => swap(index, index + 1)}><ArrowDown className="h-3.5 w-3.5" aria-hidden /></Button>
        <Button size="sm" variant="ghost" onClick={() => onChange(rows.filter((_, i) => i !== index))}>{t(`${keys}.remove`)}</Button></div>
    </div>)}
    <Button size="sm" variant="ghost" onClick={() => onChange([...rows, { repositoryId: repositories[0]?.id ?? '', line: '' }])}>{t(`${keys}.add`)}</Button>
  </div>
}
/** Checks that came from another computer or a phone: what they run, what runs meanwhile, and the person's choice. */
function WaitingChecks({ waiting, changed, onAccept, onKeep }: { waiting: NonNullable<AgentRuntimeSettingsResponse['waiting']>; changed: boolean; onAccept: () => void; onKeep: () => void }) {
  const { t } = useTranslation('agentRuntime')
  const from = 'phone' in waiting.from ? t('waiting.phone') : waiting.from.computer || t('waiting.anotherComputer')
  const inUse = [...waiting.inUse.setup, ...waiting.inUse.verification].map(formatVerificationCommand)
  const lines = (commands: string[]) => <ul className="space-y-1">{commands.map((line, index) => <li key={index}><code className="block whitespace-pre-wrap break-all font-mono text-xs text-foreground">{line}</code></li>)}</ul>
  return <section role="status" className="space-y-3 rounded border border-accent-warning/40 bg-accent-warning/5 p-3" data-testid="checks-waiting">
    <h3 className="text-sm font-medium">{t('waiting.title', { from })}</h3>
    {changed && <p role="alert" className="text-xs text-foreground">{t('waiting.changed')}</p>}
    <p className="text-xs text-muted-foreground">{t('waiting.body')}</p>
    {lines(waiting.commands.map(({ line }) => line))}
    <p className="text-xs text-muted-foreground">{t(inUse.length ? 'waiting.inUse' : 'waiting.inUseNone')}</p>
    {inUse.length > 0 && lines(inUse)}
    <div className="flex flex-wrap justify-end gap-2">
      <Button size="sm" variant="ghost" data-testid="checks-keep" onClick={onKeep}>{t('waiting.keep')}</Button>
      <Button size="sm" data-testid="checks-accept" onClick={onAccept}>{t('waiting.accept')}</Button>
    </div>
  </section>
}
function rowsFromSuggestions(suggestions: VerificationSuggestion[]): VerificationRow[] { return suggestions.map(suggestion => ({ repositoryId: suggestion.repositoryId, line: formatVerificationCommand(suggestion), reason: suggestion.reason })) }

export function AgentRuntimeSettingsSection() {
  const { activeProjectId, projects } = useDesktop()
  const cache = useRef(new Map<string, AgentRuntimeSettingsResponse>())
  const project = projects.find(item => item.id === activeProjectId)
  return activeProjectId ? <RuntimeSettings key={activeProjectId} projectId={activeProjectId} cache={cache.current} repositories={projectRepositories(project).map(({ id, name }) => ({ id, name }))} /> : null
}

function RuntimeSettings({ projectId, cache, repositories }: { projectId: string; cache: Map<string, AgentRuntimeSettingsResponse>; repositories: Array<{ id: string; name: string }> }) {
  const { t } = useTranslation('agentRuntime')
  const cached = cache.get(projectId)
  const [config, setConfig] = useState<ProjectChecks | null>(cached?.config ?? null)
  const [rows, setRows] = useState<VerificationRow[]>(rowsFrom(cached?.config.verification))
  const [setupRows, setSetupRows] = useState<VerificationRow[]>(rowsFrom(cached?.config.setup))
  const [busy, setBusy] = useState(false), [detecting, setDetecting] = useState(false)
  const [detected, setDetected] = useState<'none' | 'some' | null>(null)
  const [loading, setLoading] = useState(!cached), [error, setError] = useState(''), [saved, setSaved] = useState(false), [unsaved, setUnsaved] = useState(false), [reload, setReload] = useState(0)
  const [waiting, setWaiting] = useState(cached?.waiting), [changed, setChanged] = useState(false)
  const dirty = useRef(false), mounted = useRef(true)
  const endpoint = `${repositoryApiBase(projectId)}/agent-runtime/config`
  function updateRows(next: VerificationRow[]) { dirty.current = true; setUnsaved(true); setSaved(false); setRows(next) }
  function updateSetupRows(next: VerificationRow[]) { dirty.current = true; setUnsaved(true); setSaved(false); setSetupRows(next) }
  const suggestionsEndpoint = `${repositoryApiBase(projectId)}/agent-runtime/verification-suggestions`

  async function detect(): Promise<VerificationSuggestion[] | null> {
    try {
      const response = await fetch(suggestionsEndpoint, { cache: 'no-store' })
      if (!response.ok) return null
      const data = await response.json() as unknown
      return isVerificationSuggestionsResponse(data) ? data.suggestions : null
    } catch { return null }
  }

  useEffect(() => {
    mounted.current = true
    let cancelled = false
    fetch(endpoint, { cache: 'no-store' }).then(async (response) => {
      if (!response.ok) throw new Error(t('loadFailed'))
      const data = await response.json() as AgentRuntimeSettingsResponse
      if (!isAgentRuntimeSettingsResponse(data)) throw new Error(t('loadFailed'))
      if (cancelled) return
      cache.set(projectId, data)
      setWaiting(data.waiting)
      if (!dirty.current) {
        setConfig(data.config)
        setRows(rowsFrom(data.config.verification))
        setSetupRows(rowsFrom(data.config.setup))
        // A project that never saved runtime settings starts from its own
        // detected checks, so nothing has to be typed to get a verified run.
        if (!data.configured && data.config.verification.length === 0) {
          const suggestions = await detect()
          if (cancelled || dirty.current) return
          if (suggestions?.length) { setRows(rowsFromSuggestions(suggestions)); setDetected('some') }
          else if (suggestions) setDetected('none')
        }
      }
      setError('')
    }).catch(() => { if (!cancelled) setError(t('loadFailed')) })
      .finally(() => { if (!cancelled) setLoading(false) })
    return () => { cancelled = true; mounted.current = false }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [endpoint, projectId, cache, reload, t])

  const readVerification = () => readRows(rows, (line) => setError(t('verification.invalidLine', { line })))
  const readSetup = () => readRows(setupRows, (line) => setError(t('setup.invalidLine', { line })))

  async function detectNow() {
    setDetecting(true); setError('')
    try {
      const suggestions = await detect()
      if (!mounted.current) return
      if (!suggestions) { setError(t('verification.detectFailed')); return }
      const known = new Set(rows.map((row) => `${row.repositoryId}\0${row.line}`))
      const fresh = rowsFromSuggestions(suggestions).filter((row) => !known.has(`${row.repositoryId}\0${row.line}`))
      updateRows([...rows, ...fresh])
      setDetected(suggestions.length ? 'some' : 'none')
    } finally { if (mounted.current) setDetecting(false) }
  }

  async function save() {
    if (!config || busy) return
    setError('')
    setSaved(false)
    const commands = readVerification()
    if (!commands) return
    const setup = readSetup()
    if (!setup) return
    await send({ verification: commands, setup })
  }

  /** The person saves what is in the editor, or goes on with the checks that run here. Both are written on this computer. */
  async function send(checks: ProjectChecks) {
    setBusy(true)
    try {
      const response = await fetch(endpoint, { method: 'PUT', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ verification: checks.verification, setup: checks.setup }) })
      const data = await response.json() as AgentRuntimeSettingsResponse & { error?: string; message?: string }
      if (!response.ok) throw new Error(data.message ?? data.error ?? t('saveFailed'))
      if (!isAgentRuntimeSettingsResponse(data)) throw new Error(t('saveFailed'))
      cache.set(projectId, data)
      if (!mounted.current) return
      dirty.current = false; setUnsaved(false); setWaiting(data.waiting)
      setConfig(data.config); setRows(rowsFrom(data.config.verification)); setSetupRows(rowsFrom(data.config.setup)); setSaved(true)
    } catch (err) { if (mounted.current) setError(err instanceof Error ? err.message : t('saveFailed')) }
    finally { if (mounted.current) setBusy(false) }
  }

  /** Accepts the ones that were read, by their id: if others came meanwhile nothing is accepted and those are shown. What the person was editing stays as it is. */
  async function accept(id: string) {
    setBusy(true); setError(''); setSaved(false); setChanged(false)
    try {
      const response = await fetch(`${endpoint}/accept`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ id }) })
      if (!mounted.current) return
      if (response.status === 409) { setChanged(true); setReload((value) => value + 1); return }
      const data = await response.json() as AgentRuntimeSettingsResponse & { error?: string; message?: string }
      if (!response.ok || !isAgentRuntimeSettingsResponse(data)) throw new Error(data.message ?? data.error ?? t('saveFailed'))
      cache.set(projectId, data)
      if (!mounted.current) return
      setConfig(data.config); setWaiting(data.waiting)
      if (!dirty.current) { setRows(rowsFrom(data.config.verification)); setSetupRows(rowsFrom(data.config.setup)); setSaved(true) }
    } catch (err) { if (mounted.current) setError(err instanceof Error ? err.message : t('saveFailed')) }
    finally { if (mounted.current) setBusy(false) }
  }

  function renderVerification() {
    return <CommandListEditor rows={rows} repositories={repositories} onChange={updateRows} keys="verification" placeholder="npm test" testId="verification-commands"
      toolbar={<>
        <Button size="sm" variant="secondary" disabled={detecting} onClick={() => void detectNow()}>{detecting ? t('verification.detecting') : t('verification.detect')}</Button>
        {detected === 'some' && !rows.some((row) => !row.reason) && <p role="status" className="basis-full text-xs text-accent-success">{t('verification.detected')}</p>}
        {detected === 'none' && rows.length === 0 && <p role="status" className="basis-full text-xs text-muted-foreground">{t('verification.nothingDetected')}</p>}
      </>} />
  }

  /** Setup commands: same editor, no detection — nothing in a repository says which browser build or toolchain a check needs. */
  function renderSetup() {
    return <section className="space-y-3 border-t pt-4" aria-labelledby="runtime-setup-title">
      <h3 id="runtime-setup-title" className="text-sm font-medium">{t('setup.title')}</h3>
      <CommandListEditor rows={setupRows} repositories={repositories} onChange={updateSetupRows} keys="setup" placeholder="npx playwright install chromium" testId="setup-commands" />
    </section>
  }

  return <Card id="agent-runtime-settings">
    <CardHeader><CardTitle>{t('verification.title')}</CardTitle><CardDescription>{t('verification.projectHint')}</CardDescription></CardHeader>
    <CardContent className="space-y-4">
      {loading && <p role="status">{t('loading')}</p>}
      {error && <p role="alert" className="text-destructive">{error}</p>}
      {!config && !loading && <Button onClick={() => { setLoading(true); setReload(value => value + 1) }}>{t('retry')}</Button>}
      {config && <fieldset disabled={busy} className="space-y-3">
        {waiting && <WaitingChecks waiting={waiting} changed={changed} onAccept={() => void accept(waiting.id)} onKeep={() => { setError(''); setSaved(false); void send(waiting.inUse) }} />}
        {renderVerification()}{renderSetup()}
        <div className="sticky bottom-3 flex items-center justify-end gap-3 rounded border bg-card p-2" data-testid="runtime-save-pill" data-unsaved={unsaved}>
          {unsaved && <span>{t('unsavedChanges')}</span>}
          {saved && <p role="status">{t('saved')}</p>}
          <Button disabled={busy} onClick={() => void save()}>{busy ? t('saving') : t('save')}</Button>
        </div>
      </fieldset>}
    </CardContent>
  </Card>
}
