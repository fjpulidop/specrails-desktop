// ─── Android signing help (tapflow) ───────────────────────────────────────────
// Shown under a Test in Mobile Device run that stopped because the project's
// signing file is not on this Mac. Three ways on, each saying what it does:
// set the file up from a form (Specrails checks the keystore and writes the file
// git ignores), run with a temporary key of Specrails (the app's signature
// changes), or run again after fixing it by hand. Nothing here runs by itself.

import { useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, FolderOpen, KeyRound, Loader2, RotateCw, ShieldAlert } from 'lucide-react'
import { cn } from '../../../lib/utils'
import { isTauri } from '../../../lib/tauri-shell'
import { canSetUpSigning, runMobileTestAgain, setUpRunSigning, type RunSigning, type SigningValues } from '../lib/mobile-signing'

const EMPTY: SigningValues = { keystorePath: '', storePassword: '', keyAlias: '', keyPassword: '' }
const FIELDS: Array<{ id: keyof SigningValues; role: string; secret: boolean; required: boolean }> = [
  { id: 'keystorePath', role: 'storeFile', secret: false, required: true },
  { id: 'keyAlias', role: 'keyAlias', secret: false, required: true },
  { id: 'storePassword', role: 'storePassword', secret: true, required: true },
  { id: 'keyPassword', role: 'keyPassword', secret: true, required: false },
]

export interface MobileSigningHelpProps {
  projectId: string
  runId: string
  signing: RunSigning
  /** Starts the run again (default: the same target as `runId`); resolves to the new run's id. */
  restart?: (options: { temporarySigning?: boolean }) => Promise<string>
  onRestarted?: (runId: string) => void
}

export function MobileSigningHelp({ projectId, runId, signing, restart, onRestarted }: MobileSigningHelpProps) {
  const { t } = useTranslation('agent')
  const [formOpen, setFormOpen] = useState(false)
  const [values, setValues] = useState<SigningValues>(EMPTY)
  const [busy, setBusy] = useState<'setup' | 'temporary' | 'again' | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [restarted, setRestarted] = useState(false)
  const inFlight = useRef(false)
  const start = restart ?? ((options: { temporarySigning?: boolean }) => runMobileTestAgain(projectId, runId, options))

  const act = async (kind: 'setup' | 'temporary' | 'again', work: () => Promise<string>) => {
    if (inFlight.current) return
    inFlight.current = true
    setBusy(kind); setError(null)
    try {
      const next = await work()
      // The passwords leave this component's memory as soon as they were sent.
      setValues(EMPTY); setFormOpen(false); setRestarted(true)
      onRestarted?.(next)
    } catch (err) {
      setError(err instanceof Error && err.message ? err.message : t('mobileSigning.failed'))
      inFlight.current = false
    } finally {
      setBusy(null)
    }
  }
  // The Mac's own file panel (the desktop app only): the path can still be typed or pasted.
  const native = isTauri()
  const browse = async () => {
    try {
      const { open } = await import('@tauri-apps/plugin-dialog')
      const selected = await open({ directory: false, multiple: false, title: t('mobileSigning.browseTitle') })
      if (typeof selected === 'string' && selected) setValues((current) => ({ ...current, keystorePath: selected }))
    } catch { /* no native panel here: the field stays as typed */ }
  }
  const submit = (event: React.FormEvent) => {
    event.preventDefault()
    void act('setup', async () => { await setUpRunSigning(projectId, runId, values); return start({}) })
  }

  if (restarted) return <p data-testid="mobile-signing-help" data-state="restarted" className="mt-2 text-xs text-muted-foreground">{t('mobileSigning.restarted')}</p>
  const keyOf = (role: string) => signing.keys.find((key) => key.role === role)?.name ?? null
  const setUp = canSetUpSigning(signing)
  const button = 'inline-flex min-h-7 items-center gap-1.5 rounded-md border border-border/60 px-2.5 text-xs text-muted-foreground transition-colors hover:text-foreground disabled:opacity-60'
  const input = 'h-8 w-full rounded-md border border-border/60 bg-background px-2 text-xs text-foreground outline-none focus-visible:ring-1 focus-visible:ring-accent-primary'
  return (
    <div data-testid="mobile-signing-help" data-state={formOpen ? 'form' : 'choices'} className="mt-2 rounded-lg border border-border/60 bg-background/40 px-3 py-2.5 text-xs">
      <p className="font-medium text-foreground">{t('mobileSigning.title')}</p>
      <p className="mt-1 leading-4 text-muted-foreground">
        {signing.exists ? t('mobileSigning.bodyKeystore', { file: signing.file }) : t('mobileSigning.body', { file: signing.file })}
        {signing.doc ? ` ${t('mobileSigning.doc', { file: signing.doc.file, line: signing.doc.line })}` : ''}
      </p>
      {error && <p role="alert" className="mt-1.5 flex items-start gap-1.5 leading-4 text-destructive"><AlertTriangle className="mt-px h-3 w-3 shrink-0" aria-hidden />{error}</p>}
      {formOpen ? (
        <form onSubmit={submit} className="mt-2 flex flex-col gap-2" data-testid="mobile-signing-form">
          {FIELDS.filter((field) => field.id === 'keystorePath' || keyOf(field.role)).map((field) => (
            <label key={field.id} className="flex flex-col gap-1">
              <span className="text-foreground">
                {t(`mobileSigning.field.${field.id}`)}
                {keyOf(field.role) && <span className="ml-1.5 font-mono text-caption text-muted-foreground">{keyOf(field.role)}</span>}
              </span>
              <span className="flex items-center gap-1.5">
                <input data-agent-interactive data-testid={`mobile-signing-${field.id}`} className={input} type={field.secret ? 'password' : 'text'} required={field.required}
                  autoComplete="off" spellCheck={false} autoCapitalize="off" value={values[field.id]} disabled={busy !== null}
                  placeholder={field.id === 'keystorePath' ? '/Users/…/debug.keystore' : field.id === 'keyPassword' ? t('mobileSigning.field.keyPasswordHint') : undefined}
                  onChange={(event) => setValues((current) => ({ ...current, [field.id]: event.target.value }))} />
                {field.id === 'keystorePath' && native && (
                  <button type="button" data-agent-interactive data-testid="mobile-signing-browse" disabled={busy !== null} onClick={() => void browse()}
                    title={t('mobileSigning.browse')} className={cn(button, 'h-8 shrink-0')}>
                    <FolderOpen className="h-3.5 w-3.5" aria-hidden />{t('mobileSigning.browse')}
                  </button>
                )}
              </span>
            </label>
          ))}
          <p className="leading-4 text-muted-foreground">{t('mobileSigning.formNote', { file: signing.file })}</p>
          <div className="flex flex-wrap gap-1.5">
            <button type="submit" data-agent-interactive data-testid="mobile-signing-save" disabled={busy !== null}
              className="inline-flex min-h-7 items-center gap-1.5 rounded-md bg-accent-primary px-2.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60">
              {busy === 'setup' && <Loader2 className="h-3 w-3 animate-spin" aria-hidden />}{t('mobileSigning.save')}
            </button>
            <button type="button" data-agent-interactive disabled={busy !== null} onClick={() => { setFormOpen(false); setValues(EMPTY); setError(null) }} className={button}>{t('mobileSigning.cancel')}</button>
          </div>
        </form>
      ) : (
        <ul className="mt-2 flex flex-col gap-2">
          {setUp && (
            <li>
              <button type="button" data-agent-interactive data-testid="mobile-signing-set-up" disabled={busy !== null} onClick={() => { setFormOpen(true); setError(null) }}
                className="inline-flex min-h-7 items-center gap-1.5 rounded-md bg-accent-primary px-2.5 text-xs font-medium text-primary-foreground transition-opacity hover:opacity-90 disabled:opacity-60">
                <KeyRound className="h-3 w-3" aria-hidden />{t('mobileSigning.setUp')}
              </button>
              <p className="mt-1 leading-4 text-muted-foreground">{t('mobileSigning.setUpDoes', { file: signing.file })}</p>
            </li>
          )}
          {signing.temporary && (
            <li>
              <button type="button" data-agent-interactive data-testid="mobile-signing-temporary" disabled={busy !== null} onClick={() => void act('temporary', () => start({ temporarySigning: true }))} className={button}>
                {busy === 'temporary' ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <ShieldAlert className="h-3 w-3" aria-hidden />}{t('mobileSigning.temporary')}
              </button>
              <p className={cn('mt-1 leading-4 text-muted-foreground')}>{t('mobileSigning.temporaryDoes')}</p>
            </li>
          )}
          <li>
            <button type="button" data-agent-interactive data-testid="mobile-signing-again" disabled={busy !== null} onClick={() => void act('again', () => start({}))} className={button}>
              {busy === 'again' ? <Loader2 className="h-3 w-3 animate-spin" aria-hidden /> : <RotateCw className="h-3 w-3" aria-hidden />}{t('mobileSigning.again')}
            </button>
            <p className="mt-1 leading-4 text-muted-foreground">{t('mobileSigning.againDoes', { file: signing.file })}</p>
          </li>
        </ul>
      )}
    </div>
  )
}
