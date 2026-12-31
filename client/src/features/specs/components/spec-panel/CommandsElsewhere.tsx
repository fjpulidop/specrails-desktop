// Commands that another computer or a phone wrote and nobody has accepted on this one. The person reads them
// before anything that would run them here: launching accepts the ones it showed, and no other.

import { useEffect, useRef, useState, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../../components/ui/button'
import { ConfirmDialog } from '../../../../components/ui/confirm-dialog'
import { specApi } from '../../lib/spec-record-api'
import type { CommandElsewhere, CommandTarget } from '../../lib/spec-record'
import { useSpecAction } from './spec-actions'

export function CommandList({ commands }: { commands: readonly CommandElsewhere[] }) {
  const { t } = useTranslation('specPanel')
  const about = ({ kind, spec, criterionId, from }: CommandElsewhere): string => {
    const what = kind === 'proof' ? t('commands.proof', { criterion: criterionId, spec }) : t(`commands.${kind}`)
    return from ? `${what} · ${'phone' in from ? t('commands.phone') : from.computer || t('commands.anotherComputer')}` : what
  }
  return (
    <ul className="divide-y divide-border/50 rounded-control border border-border" data-testid="commands-elsewhere">
      {commands.map((command) => (
        <li key={`${command.kind}:${command.spec ?? ''}:${command.criterionId ?? ''}:${command.hash}`} className="px-3 py-2">
          <code className="block whitespace-pre-wrap break-all font-mono text-caption text-foreground">{command.line}</code>
          <span className="text-caption text-muted-foreground">{about(command)}</span>
        </li>
      ))}
    </ul>
  )
}

const idOf = (target: CommandTarget): string => 'chain' in target ? target.chain : String(target.spec)

/** The ones a launch dialog shows, read each time it opens; null while they are read. What could not be read is not shown, and so it is not accepted and does not run. */
export function useCommandsElsewhere(projectId: string, target: CommandTarget, open: boolean): readonly CommandElsewhere[] | null {
  const [commands, setCommands] = useState<readonly CommandElsewhere[] | null>(null)
  const id = idOf(target)
  useEffect(() => {
    if (!open) return
    let live = true
    void specApi.commands(projectId, target).catch(() => []).then((read) => { if (live) setCommands(read) })
    return () => { live = false; setCommands(null) }
  }, [projectId, id, open]) // eslint-disable-line react-hooks/exhaustive-deps
  return open ? commands : []
}

/** In a launch dialog: what will run, and that launching accepts it. */
export function CommandsInLaunch({ commands }: { commands: readonly CommandElsewhere[] | null }) {
  const { t } = useTranslation('specPanel')
  if (!commands?.length) return null
  return (
    <section className="space-y-2 border-b border-border/50 pb-3 pt-1" data-testid="launch-commands">
      <h3 className="text-label text-foreground">{t('commands.heading')}</h3>
      <p className="text-caption text-muted-foreground">{t('commands.launchAccepts')}</p>
      <CommandList commands={commands} />
    </section>
  )
}

/**
 * For what builds with one press, without a dialog of its own. `ask(go)` does it at once when there is nothing to accept,
 * and otherwise once the person has read the commands: accepting them, or going on without them. `review` only shows them.
 */
export function useCommandConsent(projectId: string, target: CommandTarget, onAccepted?: () => void): { ask: (go: () => void) => Promise<void>; review: () => Promise<void>; dialog: ReactNode } {
  const { t } = useTranslation('specPanel')
  const { busy, run } = useSpecAction()
  const [asked, setAsked] = useState<{ commands: readonly CommandElsewhere[]; go?: () => void } | null>(null)
  const reading = useRef(false)
  const show = async (go?: () => void): Promise<void> => {
    if (reading.current) return
    reading.current = true
    const commands = await specApi.commands(projectId, target).catch(() => [])
    reading.current = false
    if (commands.length) setAsked({ commands, ...(go ? { go } : {}) })
    else go?.()
  }
  const accept = (): void => {
    if (!asked) return
    void run('accept-commands', async () => {
      await specApi.acceptCommands(projectId, target, asked.commands.map((command) => command.hash))
      setAsked(null)
      onAccepted?.()
      asked.go?.()
    })
  }
  const dialog = (
    <ConfirmDialog open={asked !== null} onOpenChange={(open) => { if (!open) setAsked(null) }} tone="default" busy={busy !== null} testId="commands-dialog" confirmTestId="commands-accept"
      title={t('commands.heading')} description={t(asked?.go ? 'commands.ask' : 'commands.review')} confirmLabel={t(asked?.go ? 'commands.acceptAndBuild' : 'commands.accept')} onConfirm={accept}
      secondaryAction={asked?.go && <Button type="button" variant="outline" disabled={busy !== null} data-testid="commands-without" onClick={() => { const { go } = asked; setAsked(null); go?.() }}>{t('commands.buildWithout')}</Button>}>
      {asked && <CommandList commands={asked.commands} />}
    </ConfirmDialog>
  )
  return { ask: show, review: () => show(), dialog }
}
