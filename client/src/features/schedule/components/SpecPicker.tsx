// What to give an hour to: what can be launched now and has none, by project; and, at a press, what cannot yet and why.

import { Search } from 'lucide-react'
import { useEffect, useId, useMemo, useRef, useState, type ReactNode } from 'react'
import { Input } from '../../../components/ui/input'
import { cn } from '../../../lib/utils'
import type { Words } from '../lib/said'
import { keyOf, type Choices, type Outcome, type Scheduled } from '../lib/view'
import { heading } from '../lib/when'
import { sentences } from '../lib/words'

export const choiceKey = (projectId: string, what: Scheduled): string => `${projectId}/${keyOf(what)}`

function Check({ label, state, onChange, className, children }: { label?: string; state: 'all' | 'some' | 'none'; onChange: () => void; className?: string; children: ReactNode }) {
  return (
    <label className={cn('flex cursor-pointer items-center gap-2.5', className)}>
      <input type="checkbox" aria-label={label} checked={state === 'all'} ref={(element) => { if (element) element.indeterminate = state === 'some' }} onChange={onChange} className="h-3.5 w-3.5 shrink-0 accent-[var(--color-accent-primary)]" />
      {children}
    </label>
  )
}
const FACT = 'num ml-auto shrink-0 pl-3 text-label font-normal text-muted-foreground'
const LINK = 'rounded-[4px] font-medium text-foreground underline-offset-4 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring'
const plain = (text: string): string => text.normalize('NFD').replace(/\p{M}/gu, '').toLocaleLowerCase()

/** With more rows than these, they can be searched and taken all at once. */
const FEW = 6
/** `left`: how many of the ones that were marked cannot be given an hour yet. */
export function SpecPicker({ choices, chosen, onChoose, words, left = 0 }: { choices: Choices; chosen: ReadonlySet<string>; onChoose: (keys: ReadonlySet<string>) => void; words: Words; left?: number }) {
  const { s, language } = words, [query, setQuery] = useState(''), [isWhy, setWhy] = useState(false), id = useId(), search = useRef<HTMLInputElement>(null)
  const all = useMemo(() => choices.projects.flatMap((project) => project.items.map((item) => ({ key: choiceKey(project.id, item.what), item, count: item.count, project: [project.name, project.profile && s('fact.profile', { profile: project.profile })].filter(Boolean).join(' · ') }))), [choices, s]), isMany = all.length > FEW
  // The search takes the focus when it comes, unless the person went somewhere else while it was loading.
  useEffect(() => { const box = search.current, at = document.activeElement; if (box && (at === document.body || at === box.closest('[role=dialog]'))) box.focus() }, [])
  const wanted = plain(query.trim().replace(/^#/, ''))
  const shown = useMemo(() => (wanted ? all.filter(({ item: { title, what }, project }) => plain(title).includes(wanted) || plain(project).includes(wanted) || ('spec' in what && String(what.spec).startsWith(wanted))) : all), [all, wanted])
  const stateOf = (keys: string[]): 'all' | 'some' | 'none' => { const on = keys.filter((key) => chosen.has(key)).length; return !on ? 'none' : on === keys.length ? 'all' : 'some' }
  const toggle = (keys: string[]): void => { const next = new Set(chosen), isOn = stateOf(keys) === 'all'; for (const key of keys) { if (isOn) next.delete(key); else next.add(key) } onChoose(next) }
  const seen = shown.map(({ key }) => key), sumOf = (keys: (key: string) => boolean): number => all.reduce((sum, { key, count }) => (keys(key) ? sum + count : sum), 0)
  // As high as its rows, up to 280 px, also while something is searched; and it is the first to give way, down to three rows and a half: the half says that there are more.
  const tall = Math.min(17.5, all.length * 2.25)
  return (
    <section className="contents" aria-labelledby={`${id}-title`}>
      <div className="flex shrink-0 flex-wrap items-center justify-between gap-x-4 gap-y-2 pb-1.5 pt-2">
        <h3 id={`${id}-title`} className="text-label font-normal text-muted-foreground">{s('dialog.which')}</h3>
        {isMany && <span className="relative w-[14.5rem] max-w-full"><Search className="pointer-events-none absolute left-2.5 top-1/2 h-3.5 w-3.5 -translate-y-1/2 text-muted-foreground" aria-hidden />
          <Input ref={search} type="search" value={query} onChange={(event) => setQuery(event.target.value)} placeholder={s('dialog.search')} aria-label={s('dialog.search')} className="h-7 pl-[1.875rem] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" /></span>}
      </div>
      {isMany && seen.length > 0 && <div className="flex shrink-0 items-center px-3"><Check state={stateOf(seen)} onChange={() => toggle(seen)} className="h-7 text-body text-foreground">{s('dialog.all')}</Check><span className={FACT} aria-live="polite">{s('dialog.chosen', { chosen: sumOf((key) => chosen.has(key)), total: sumOf(() => true) })}</span></div>}
      <div className="shrink overflow-y-auto rounded-control border border-border px-3" style={{ flexBasis: `calc(${tall}rem + 2px)`, minHeight: `${Math.min(7.875, tall)}rem` }}>
        {shown.map(({ key, item, project }) => (
          <Check key={key} state={chosen.has(key) ? 'all' : 'none'} onChange={() => toggle([key])} className="h-9 border-t border-border/50 text-body text-foreground first:border-t-0">
            <span className="min-w-0 truncate" title={item.title}>{'spec' in item.what && <span className="num">#{item.what.spec} </span>}{item.title}</span>
            <span className={FACT}>{'chain' in item.what && `${s('fact.inChain', { count: item.count })} · `}{project}</span>
          </Check>
        ))}
        {!shown.length && <p className="py-2 text-body text-muted-foreground">{s('dialog.noMatch', { query: query.trim() })}</p>}
      </div>
      {(left > 0 || choices.notYet.length > 0) && <p className="shrink-0 pb-3 pt-2 text-caption text-muted-foreground">
        {sentences([left > 0 && s('board.someLeft', { count: left }), choices.notYet.length > 0 && s('dialog.notYet', { count: choices.notYet.length })], language)}{choices.notYet.length > 0 && <> <button type="button" aria-expanded={isWhy} aria-controls={`${id}-why`} onClick={() => setWhy(!isWhy)} className={LINK}>{s('dialog.seeWhy')}</button></>}
      </p>}
      {isWhy && <NotYet id={`${id}-why`} rows={choices.notYet} projects={choices.projects} words={words} className="mb-3 shrink-0" />}
    </section>
  )
}

/** What cannot be given an hour, and why each one. The same rows in the agent's proposal. */
export function NotYet({ id, rows, projects = [], words: { s, clock }, className }: { id?: string; rows: Outcome['not']; projects?: Choices['projects']; words: Words; className?: string }) {
  const nameOf = (projectId: string): string => projects.find((project) => project.id === projectId)?.name ?? ''
  return (
    <ul id={id} className={cn('max-h-40 space-y-1 overflow-y-auto text-label font-normal text-muted-foreground', className)}>
      {rows.map((one) => <li key={choiceKey(one.projectId, one.what)} className="flex gap-x-3"><span className="min-w-0 truncate" title={one.title}><span className="num font-mono">#{one.id}</span> <span className="text-foreground">{one.title}</span>{nameOf(one.projectId) && ` · ${nameOf(one.projectId)}`}</span>
        <span className="ml-auto shrink-0">{s(`dialog.why.${one.why}`, { when: one.at ? heading(clock, Date.parse(one.at)) : '', computer: one.detail })}</span></li>)}
    </ul>
  )
}
/** There is nothing to give an hour to: what has to be done before, and what each one waits for. */
export const NothingYet = ({ choices, words }: { choices: Choices; words: Words }) => (
  <section className="space-y-3 py-3"><p className="text-body text-foreground">{words.s('empty.noSpecs')}</p>{choices.notYet.length > 0 && <NotYet rows={choices.notYet} projects={choices.projects} words={words} />}</section>
)
