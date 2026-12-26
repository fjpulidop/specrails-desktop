// Launching a chain: the agent builds its Specs alone, one after another. The rules are
// set here once, by the person, and go for every Spec that has not started; so does who
// builds them (provider, model, effort), the mission's agent that planned it to begin with. On another computer of the
// person it is an order to that one: the rules go to it first, and its agents are the ones that can be chosen.

import { useEffect, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { Loader2 } from 'lucide-react'
import { Button } from '../../../../components/ui/button'
import { Dialog, DialogBody, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '../../../../components/ui/dialog'
import type { AgreeResult } from '../../hooks/useAgreement'
import { specApi, type AgreeNeeds } from '../../lib/spec-record-api'
import { AgentRuntimeSelector } from '../../../missions/components/AgentRuntimeSelector'
import { useAgentProviderCatalog } from '../../../missions/components/useAgentProviderCatalog'
import { useAvailableProviders } from '../../../providers/hooks/useAvailableProviders'
import { defaultReasoningEffortForProvider, isPublicProvider, reasoningEffortsForProvider } from '../../../providers/lib/provider-capabilities'
import { SPEC_RULE_NAMES, type SpecChain, type SpecRuleName, type SpecRules } from '../../lib/spec-record'
import { FixButton } from '../intent-card/CardGesture'
import { CommandsInLaunch, useCommandsElsewhere } from '../spec-panel/CommandsElsewhere'
import { applyRules, rulesAreValid, SpecRulesEditor } from '../spec-panel/SpecRulesEditor'
import { useSpecAction } from '../spec-panel/spec-actions'
import { useWhere, WhereToBuild } from '../spec-panel/WhereToBuild'
import { useChainCannotBuild } from './use-chain-cannot-build'

const REST: readonly SpecRuleName[] = ['machine', 'keepTheBar', 'personOnly', 'noProgress', 'specrailsFailure']
const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)

/** What is sent: a rule that says what the project says goes back to the project's (null), the rest as set. */
export function chainRules(rules: SpecRules, project: SpecRules): Partial<Record<SpecRuleName, unknown>> {
  return Object.fromEntries(SPEC_RULE_NAMES.map((name) => [name, same(rules[name], project[name]) ? null : rules[name]]))
}

/** `place`: no rail is free, how many work and of how many. `onAgree`: it is still a plan, and launching it saves its Intents first. */
export function ChainLaunchDialog({ open, onOpenChange, projectId, chain, place, onAgree, onLaunched }: { open: boolean; onOpenChange: (open: boolean) => void; projectId: string; chain: SpecChain; place?: AgreeNeeds['place']; onAgree?: () => Promise<AgreeResult>; onLaunched?: () => void }) {
  const { t } = useTranslation('specPanel')
  const [project, setProject] = useState<SpecRules | null>(null)
  const [rules, setRules] = useState<SpecRules | null>(null)
  const { t: tAgent } = useTranslation('agent')
  const { busy, run } = useSpecAction()
  // Who builds its Specs: chosen here, starting from the agent that would build them now.
  const [engine, setEngine] = useState<{ provider: string; model?: string; effort?: string } | null>(null)
  const { availableIds, labels } = useAvailableProviders()
  // While the catalogs load (or when one cannot be read), what is known so far is used.
  const known = availableIds ?? []
  const provider = engine?.provider ?? chain.builtBy?.provider ?? known.find(isPublicProvider) ?? 'claude'
  const catalog = useAgentProviderCatalog(provider)
  const models = catalog.models ?? []
  const model = engine?.model ?? models.find((entry) => entry.default)?.value ?? models[0]?.value ?? ''
  const modelEfforts = reasoningEffortsForProvider(provider, model) as readonly string[]
  const efforts = (catalog.efforts ?? []).filter((level) => modelEfforts.includes(level))
  // The effort asked for stays while the catalog loads or names no tiers; once it does, only one the model offers.
  const effort = engine?.effort && (catalog.status !== 'ready' || !efforts.length || efforts.includes(engine.effort)) ? engine.effort : defaultReasoningEffortForProvider(provider, model) ?? ''
  const providers = [provider, ...known].filter((id, index, all) => isPublicProvider(id) && all.indexOf(id) === index)
  // Each opening starts from the project's rules.
  useEffect(() => {
    if (!open) return
    let live = true
    setRules(null)
    setEngine(chain.builtBy ?? null)
    void specApi.projectRules(projectId).then((read) => { if (live) { setProject(read.rules); setRules(read.rules) } }, () => undefined)
    return () => { live = false }
  }, [open, projectId])

  const commands = useCommandsElsewhere(projectId, { chain: chain.id }, open), where = useWhere(projectId, `chain/${chain.id}`, open)
  // Of the repositories of this computer: another one of theirs has its own.
  const { off: cannotBuild } = useChainCannotBuild(projectId, chain, open && !where.computer)
  const confirm = (): void => {
    void run('launch-chain', async () => {
      if (commands?.length) await specApi.acceptCommands(projectId, { chain: chain.id }, commands.map((command) => command.hash))
      const agreed = onAgree ? await onAgree() : 'done'
      if (agreed !== 'done') { if (agreed === 'stopped') onOpenChange(false); return }
      if (where.computer) {
        // Each of its Specs that has not started carries them, as when it is launched here.
        if (rules && project) for (const { id } of chain.members.filter(({ state }) => state === 'saved' || state === 'intent')) {
          const { record, rules: before } = await specApi.standing(projectId, id)
          await applyRules(projectId, id, before, rules, project, new Set(Object.keys(record.rules)))
        }
        if (await where.launch()) { onOpenChange(false); onLaunched?.() }
        return
      }
      await specApi.launchChain(projectId, chain.id, rules && project ? chainRules(rules, project) : undefined, { provider, ...(model ? { model } : {}), ...(effort ? { effort } : {}) })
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
          <WhereToBuild where={where} />
          <CommandsInLaunch commands={commands} />
          {place && <p className="pb-2 text-body text-foreground" data-testid="chain-launch-place">{t('card.noPlace', place)}</p>}
          {cannotBuild && <p className="pb-2 text-body text-foreground" data-testid="chain-cannot-build">{cannotBuild.why}{cannotBuild.fix && <> <FixButton {...cannotBuild.fix} /></>}</p>}
          {!where.computer && <div className="flex min-w-0 flex-wrap items-center justify-between gap-x-3 gap-y-1 border-b border-border/50 pb-2.5 pt-1" data-testid="chain-launch-engine">
            <div className="min-w-[12rem] flex-1">
              <p className="text-label text-foreground">{t('chain.launchDialog.engine')}</p>
              <p className="text-caption text-muted-foreground">{t('chain.launchDialog.engineHint')}</p>
            </div>
            <AgentRuntimeSelector provider={provider} providers={providers.map((value) => ({ value, label: tAgent(`provider.${value}`, { defaultValue: labels?.[value] ?? value }) }))}
              models={models} model={model} efforts={efforts} effort={effort} defaultEffort={defaultReasoningEffortForProvider(provider, model) ?? ''}
              status={catalog.status} customModelAliases={catalog.customModelAliases}
              onProvider={(value) => setEngine({ provider: value })}
              onModel={(value) => setEngine({ provider, model: value })}
              onEffort={(value) => setEngine({ provider, ...(model ? { model } : {}), ...(value ? { effort: value } : {}) })} />
          </div>}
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
          <Button type="button" disabled={busy !== null || !commands || !where.canLaunch || !!cannotBuild || (rules !== null && !rulesAreValid(rules))} data-testid="chain-launch-confirm" onClick={confirm}>
            {busy && <Loader2 className="mr-1.5 h-3 w-3 animate-spin" aria-hidden />}{where.computer ? t('cloudProfiles:orders.where.confirm', { computer: where.computer.name }) : t('chain.launchDialog.confirm')}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
