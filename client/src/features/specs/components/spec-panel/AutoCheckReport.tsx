// What Auto Check settled in the person's place: how many readings it made, how it ended, and
// every change, so they can look at what they never read. It stays with the Spec once saved.

import { useId } from 'react'
import { WandSparkles } from 'lucide-react'
import type { AutoCheck, AutoCheckChange } from '../../lib/spec-record'
import type { SpecT } from './spec-words'

const KINDS: readonly AutoCheckChange['kind'][] = ['reworded', 'added', 'delegated', 'accepted']

export function AutoCheckReport({ run, t }: { run: AutoCheck; t: SpecT }) {
  const headingId = useId()
  const groups = KINDS.map((kind) => ({ kind, changes: run.changes.filter((change) => change.kind === kind) })).filter((group) => group.changes.length > 0)
  return (
    <section aria-labelledby={headingId} data-testid="spec-auto-check-report" data-state={run.state} className="rounded-control border border-border px-3 py-2">
      <h4 id={headingId} className="flex items-center gap-1.5 text-body font-medium text-foreground">
        <WandSparkles className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />{t('autoCheck.passes', { count: run.pass })}
      </h4>
      <p className="mt-0.5 break-words text-body text-muted-foreground">{t(run.state === 'saved' ? 'autoCheck.end.saved' : `autoCheck.end.${run.reason ?? 'marks'}`, { count: run.maxPasses })}{run.state === 'failed' && run.detail ? ` ${run.detail}` : ''}</p>
      {groups.length > 0 && (
        <details className="mt-1">
          <summary className="cursor-pointer rounded-control text-body text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
            {groups.map(({ kind, changes }) => t(`autoCheck.count.${kind}`, { count: changes.length })).join(' · ')}
          </summary>
          {groups.map(({ kind, changes }) => (
            <div key={kind} className="mt-2">
              <p className="text-label text-muted-foreground">{t(`autoCheck.count.${kind}`, { count: changes.length })}</p>
              <ul className="mt-0.5 space-y-1">
                {changes.map((change, index) => (
                  <li key={index} className="flex gap-2 text-body text-foreground">
                    {change.criterionId && <span className="mt-0.5 shrink-0 font-mono text-caption text-muted-foreground">{change.criterionId}</span>}
                    <span className="min-w-0 break-words">
                      {change.text}
                      {change.before && <span className="block text-muted-foreground"><span className="sr-only">{t('autoCheck.before')}: </span><del>{change.before}</del></span>}
                    </span>
                  </li>
                ))}
              </ul>
            </div>
          ))}
        </details>
      )}
    </section>
  )
}
