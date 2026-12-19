// The rules every Spec of a project starts with, in the project's settings. A Spec
// follows them unless the person changed one for that Spec. Only the person changes
// them: the agent that builds a Spec has no way to reach this.

import { useCallback, useEffect, useState } from 'react'
import { toast } from 'sonner'
import { useTranslation } from 'react-i18next'
import { Button } from '../../../../components/ui/button'
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '../../../../components/ui/card'
import { Skeleton } from '../../../../components/ui/skeleton'
import { useDesktop } from '../../../../hooks/useDesktop'
import { specApi } from '../../lib/spec-record-api'
import { SPEC_RULE_NAMES, type SpecRules } from '../../lib/spec-record'
import { rulesAreValid, SpecRulesEditor } from './SpecRulesEditor'
import { useSpecAction } from './spec-actions'

interface ProjectRules { rules: SpecRules; defaults: SpecRules }

const same = (a: unknown, b: unknown): boolean => JSON.stringify(a) === JSON.stringify(b)
const tidy = (lines: readonly string[]): string[] => [...new Set(lines.map((line) => line.trim()).filter(Boolean))]
/** The form as it is sent: lists without blank or repeated lines (a box still being typed in holds them). */
const tidied = (rules: SpecRules): SpecRules => ({ ...rules, machine: { ...rules.machine, allow: tidy(rules.machine.allow) }, personOnly: { provided: tidy(rules.personOnly.provided) } })

/**
 * Writes what moved, one rule at a time: a rule that now says what Specrails starts with
 * loses the project's own value; any other that moved is set for the project.
 */
export async function saveProjectRules(projectId: string, before: SpecRules, after: SpecRules, defaults: SpecRules): Promise<ProjectRules | null> {
  let last: ProjectRules | null = null
  for (const rule of SPEC_RULE_NAMES) {
    if (same(before[rule], after[rule])) continue
    last = await specApi.setProjectRule(projectId, rule, same(after[rule], defaults[rule]) ? undefined : after[rule])
  }
  return last
}

export function ProjectSpecRulesSection() {
  const { t } = useTranslation('specPanel')
  const { activeProjectId } = useDesktop()
  const [read, setRead] = useState<ProjectRules | null>(null)
  const [failed, setFailed] = useState(false)
  const [draft, setDraft] = useState<SpecRules | null>(null)
  // The editor keeps what is being typed in its number boxes: a new revision starts it again from the form.
  const [revision, setRevision] = useState(0)
  const { busy, run } = useSpecAction()

  const load = useCallback(async (projectId: string, signal: { cancelled: boolean }, keepDraft = false) => {
    try {
      const answer = await specApi.projectRules(projectId)
      if (signal.cancelled) return
      setRead({ rules: answer.rules, defaults: answer.defaults })
      setFailed(false)
      if (!keepDraft) { setDraft(answer.rules); setRevision((value) => value + 1) }
    } catch {
      if (!signal.cancelled) setFailed(true)
    }
  }, [])

  useEffect(() => {
    if (!activeProjectId) return
    const signal = { cancelled: false }
    setRead(null)
    setDraft(null)
    setFailed(false)
    void load(activeProjectId, signal)
    return () => { signal.cancelled = true }
  }, [activeProjectId, load])

  if (!activeProjectId) return null
  if (failed && !read) {
    return (
      <Card data-testid="project-spec-rules-section">
        <CardHeader>
          <CardTitle>{t('rules.project.title')}</CardTitle>
          <CardDescription>{t('rules.project.description')}</CardDescription>
        </CardHeader>
        <CardContent className="flex items-center gap-3">
          <p role="alert" className="text-body text-muted-foreground">{t('rules.project.unreachable')}</p>
          <Button size="sm" variant="secondary" className="ml-auto" data-testid="project-spec-rules-retry" onClick={() => { void load(activeProjectId, { cancelled: false }) }}>{t('common:actions.retry')}</Button>
        </CardContent>
      </Card>
    )
  }
  if (!read || !draft) return <Skeleton className="h-32 rounded-lg" data-testid="section-skeleton" />

  const form = tidied(draft)
  const valid = rulesAreValid(draft)
  const dirty = !same(form, read.rules)
  const ownRules = !same(form, read.defaults)

  const save = (): void => {
    void run('project-rules', async () => {
      try {
        const saved = await saveProjectRules(activeProjectId, read.rules, form, read.defaults)
        if (saved) setRead(saved)
        setDraft(saved?.rules ?? form)
        setRevision((value) => value + 1)
        toast.success(t('rules.project.saved'))
      } catch (error) {
        // Some rules may already be written: read what the project holds now, and keep the form.
        await load(activeProjectId, { cancelled: false }, true)
        throw error
      }
    })
  }
  const restore = (): void => { setDraft(read.defaults); setRevision((value) => value + 1) }

  return (
    <Card data-testid="project-spec-rules-section">
      <CardHeader>
        <CardTitle>{t('rules.project.title')}</CardTitle>
        <CardDescription>{t('rules.project.description')}</CardDescription>
      </CardHeader>
      <CardContent>
        <SpecRulesEditor key={revision} scope="project" rules={draft} onChange={setDraft} className="border-t border-border/50" />
        <div className="flex flex-wrap items-center gap-2 border-t border-border/50 pt-3">
          {!valid && <p role="alert" className="text-body text-accent-warning" data-testid="project-spec-rules-invalid">{t('rules.project.invalid')}</p>}
          <div className="ml-auto flex items-center gap-2">
            {ownRules && <Button size="sm" variant="ghost" disabled={busy !== null} data-testid="project-spec-rules-restore" onClick={restore}>{t('rules.project.restore')}</Button>}
            <Button size="sm" disabled={busy !== null || !dirty || !valid} data-testid="project-spec-rules-save" onClick={save}>{busy ? t('common:states.saving') : t('common:actions.save')}</Button>
          </div>
        </div>
      </CardContent>
    </Card>
  )
}
