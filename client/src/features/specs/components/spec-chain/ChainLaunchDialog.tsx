// Launching a chain: the agent builds its Specs alone, one after another. The rules are
// set here once, by the person, and go for every Spec that has not started.

import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { Button } from '../../../../components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../../../components/ui/dialog'
import { specApi } from '../../lib/spec-record-api'
import { SPEC_RULE_NAMES, type SpecChain, type SpecRuleName, type SpecRules } from '../../lib/spec-record'
import { rulesAreValid, SpecRulesEditor } from '../spec-panel/SpecRulesEditor'
import { useSpecAction } from '../spec-panel/spec-actions'

const REST: readonly SpecRuleName[] = ['machine', 'keepTheBar', 'personOnly', 'noProgress', 'specrailsFailure']
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/** What is sent: a rule that says what the project says goes back to the project's (null), the rest as set. */
export function chainRules(rules: SpecRules, project: SpecRules): Partial<Record<SpecRuleName, unknown>> {
  return Object.fromEntries(SPEC_RULE_NAMES.map((name) => [name, same(rules[name], project[name]) ? null : rules[name]]))
}

export function ChainLaunchDialog({ open, onOpenChange, projectId, chain, onLaunched }: { open: boolean; onOpenChange: (open: boolean) => void; projectId: string; chain: SpecChain; onLaunched?: () => void }) {
  const { t } = useTranslation('specPanel')
  const [project, setProject] = useState<SpecRules | null>(null)
  const [rules, setRules] = useState<SpecRules | null>(null)
  const { busy, run } = useSpecAction()
  // Each opening starts from the project's rules.
  useEffect(() => {
    if (!open) return
    let live = true
    setRules(null)
    void specApi.projectRules(projectId).then((read) => { if (live) { setProject(read.rules); setRules(read.rules) } }, () => undefined)
    return () => { live = false }
  }, [open, projectId])

  const confirm = (): void => {
    void run('launch-chain', async () => {
      await specApi.launchChain(projectId, chain.id, rules && project ? chainRules(rules, project) : undefined)
      onOpenChange(false)
      onLaunched?.()
    })
  }

  return (
    <Dialog open={open} onOpenChange={(next) => { if (!busy) onOpenChange(next) }}>
      <DialogContent size="form" data-testid="chain-launch-dialog">
        <DialogHeader>
          <DialogTitle>{t('chain.launchDialog.title')}</DialogTitle>
          <DialogDescription>{t('chain.launchDialog.description')}</DialogDescription>
        </DialogHeader>
        <DialogBody className="py-1">
          {rules && (
            <>
              {/* The limit is each Spec's own, not the chain's: worded as the project's rule is, "on each Spec". */}
              <SpecRulesEditor rules={rules} onChange={setRules} show={['budget']} scope="project" />
              <details className="border-t border-border/50" data-testid="chain-launch-more">
                <summary className="cursor-pointer rounded-control py-2.5 text-label text-muted-foreground hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">{t('launch.moreRules')}</summary>
                <SpecRulesEditor rules={rules} onChange={setRules} show={REST} className="border-t border-border/50" />
              </details>
            </>
          )}
        </DialogBody>
        <DialogFooter>
          <Button type="button" variant="ghost" disabled={busy !== null} onClick={() => onOpenChange(false)}>{t('common:actions.cancel')}</Button>
          <Button type="button" disabled={busy !== null || (rules !== null && !rulesAreValid(rules))} data-testid="chain-launch-confirm" onClick={confirm}>
            {busy && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden />}{t('chain.launchDialog.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
