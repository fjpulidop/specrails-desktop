// Launching a Spec on a rail: the agent builds it with nobody present, until it is
// delivered or a rule stops it. The rules are set here, by the person, before it goes.

import { useEffect, useMemo, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { Button } from '../../../../components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../../../components/ui/dialog'
import { specApi } from '../../lib/spec-record-api'
import type { SpecRuleName, SpecRules, SpecStanding } from '../../lib/spec-record'
import { Switch } from '../../../../components/ui/switch'
import { applyRules, applyRulesToProject, rulesAreValid, SpecRulesEditor } from './SpecRulesEditor'
import { CommandsInLaunch, useCommandsElsewhere } from './CommandsElsewhere'
import { startInConversation } from './spec-conversation'
import { useSpecAction } from './spec-actions'

const REST: readonly SpecRuleName[] = ['machine', 'keepTheBar', 'personOnly', 'noProgress', 'specrailsFailure']

export function SpecLaunchDialog({ open, onOpenChange, projectId, standing, conversationId, purpose = 'launch', onStarted }: {
  open: boolean
  onOpenChange: (open: boolean) => void
  projectId: string
  standing: SpecStanding
  /** The conversation the panel is shown in, when it is shown in one. */
  conversationId?: string | null
  /** `relaunch`: a rail that stopped goes again, usually with more margin. `rules`: only the rules change. */
  purpose?: 'launch' | 'relaunch' | 'rules'
  onStarted?: (conversationId: string) => void
}) {
  const { t } = useTranslation('specPanel')
  const { record } = standing
  const [rules, setRules] = useState<SpecRules>(standing.rules)
  const [project, setProject] = useState<SpecRules | null>(null)
  const [forProject, setForProject] = useState(false)
  const { busy, run } = useSpecAction()
  // Each opening starts from the rules as they stand.
  useEffect(() => { if (open) { setRules(standing.rules); setForProject(false) } }, [open]) // eslint-disable-line react-hooks/exhaustive-deps
  useEffect(() => {
    if (!open) return
    let live = true
    void specApi.projectRules(projectId).then((read) => { if (live) setProject(read.rules) }, () => undefined)
    return () => { live = false }
  }, [open, projectId])
  const changed = useMemo(() => new Set(Object.keys(record.rules)), [record.rules])
  const valid = rulesAreValid(rules)
  const commands = useCommandsElsewhere(projectId, { spec: record.id }, open && purpose !== 'rules')

  const confirm = (): void => {
    void run(purpose, async () => {
      if (forProject && project) await applyRulesToProject(projectId, record.id, rules, project, changed)
      // Without the project's rules there is nothing to go back to: what moved is set for this Spec.
      else await applyRules(projectId, record.id, standing.rules, rules, project ?? standing.rules, project ? changed : new Set())
      if (purpose === 'rules') { onOpenChange(false); return }
      if (commands?.length) await specApi.acceptCommands(projectId, { spec: record.id }, commands.map((command) => command.hash))
      const conversation = await startInConversation(projectId, record, 'alone', conversationId)
      onOpenChange(false)
      onStarted?.(conversation)
    })
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next) }}>
      <DialogContent size="form" data-testid="spec-launch-dialog">
        <DialogHeader>
          <DialogTitle>{t(`launch.title.${purpose}`)}</DialogTitle>
          <DialogDescription>{t(`launch.description.${purpose}`)}</DialogDescription>
        </DialogHeader>
        <DialogBody className="py-1">
          <CommandsInLaunch commands={commands} />
          <SpecRulesEditor rules={rules} onChange={setRules} show={['budget']} />
          <details className="border-t border-border/50" data-testid="spec-launch-more">
            <summary className="cursor-pointer rounded-control py-2.5 text-label text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">{t('launch.moreRules')}</summary>
            <SpecRulesEditor rules={rules} onChange={setRules} show={REST} className="border-t border-border/50" />
          </details>
          <label className="flex items-center justify-between gap-3 border-t border-border/50 py-2.5 text-body text-foreground">
            <span className="min-w-0">{t('launch.forProject')}</span>
            <Switch checked={forProject} disabled={!project} aria-label={t('launch.forProject')} data-testid="spec-launch-for-project" onCheckedChange={setForProject} />
          </label>
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy !== null} onClick={() => onOpenChange(false)}>{t('common:actions.cancel')}</Button>
          <Button type="button" disabled={busy !== null || !valid || !commands} data-testid="spec-launch-confirm" onClick={confirm}>
            {busy && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden />}{t(`launch.confirm.${purpose}`)}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
