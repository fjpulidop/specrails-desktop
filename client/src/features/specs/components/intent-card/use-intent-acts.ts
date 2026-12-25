import { useCallback, useEffect, useMemo, useRef, useState, type RefObject } from 'react'
import { agreementStore, type AgreedId } from '../../lib/agreement-store'
import { cardParts, saidBy, withTheirs, type TheirChange } from '../../lib/intent-card'
import { SpecRefusal, specApi, type IntentItem, type IntentPatch, type SpecView } from '../../lib/spec-record-api'
import type { SpecRecord } from '../../lib/spec-record'
import { useSpecAction } from '../spec-panel/spec-actions'
import type { FreshParts } from './use-fresh-parts'

/** Words of theirs that have no place on the card any more: what they were about, and what they say. */
export interface Unplaced { about: string; text: string }

export interface IntentActs {
  /** Changes one part. `typed`: words of theirs, by the field they are in; they are sent when the person is not typing anywhere on the card. */
  change: (item: IntentItem, typed?: string) => void
  edit: (patch: IntentPatch) => void
  /** The repositories it is built in. */
  buildIn: (repositories: string[]) => void
  /** Anything else done from the card, in its turn. */
  act: <T>(name: string, action: () => Promise<T>) => Promise<T | undefined>
  /** Sends what was typed and still waits: what they press next goes on once it is written. */
  settle: () => void
  busy: string | null
  /** It had changed under the person when they pressed. */
  stale: boolean
  /** What they wrote about something that is gone. It is theirs until they send it to the agent or throw it away. */
  unplaced: readonly Unplaced[]
  drop: (words: Unplaced) => void
}

/** What they typed in it, with what it was about when that is something the agent wrote. */
function wordsIn(item: IntentItem, record: SpecRecord): Unplaced | null {
  if ('question' in item) return 'answer' in item ? { about: item.asked, text: item.answer } : null
  if ('decision' in item) return 'instead' in item ? { about: record.decisions.find((decision) => decision.id === item.decision)?.text ?? '', text: item.instead } : null
  if ('criterion' in item) return 'text' in item && item.text ? { about: record.criteria.find((criterion) => criterion.id === item.criterion)?.text ?? '', text: item.text } : null
  return null
}

/** What they changed is not where they had it, or is not there any more. */
const isGone = (error: unknown): boolean => error instanceof SpecRefusal && ['changed-since', 'missing-field', 'unknown-decision', 'unknown-criterion'].includes(error.code)
/** The same change, where that question is now; null when it is not there. A decision and a criterion keep their name wherever they are. */
function again(item: IntentItem, now: SpecRecord): IntentItem | null {
  if (!('question' in item)) return null
  const question = now.openQuestions.findIndex((asked) => asked.question === item.asked)
  return question < 0 || question === item.question ? null : { ...item, question }
}

/**
 * What the person does on the card, one act after another in the order they did it: pressing two things quickly loses
 * neither. `root` holds the card, to know whether they are still typing in it. `agreed`: what the gesture of that card
 * agrees to, the Intent itself or the plan it is a step of.
 */
export function useIntentActs(projectId: string, record: SpecRecord, root: RefObject<HTMLElement | null>, agreed: AgreedId, on: { changed: () => void } & Pick<FreshParts, 'wrote'>): IntentActs {
  const { busy, run } = useSpecAction(on.changed)
  const [stale, setStale] = useState(false)
  const [unplaced, setUnplaced] = useState<readonly Unplaced[]>([])
  const last = useRef<Promise<unknown>>(Promise.resolve())
  const typed = useRef(new Map<string, IntentItem>())
  const specId = record.id
  const latest = useRef({ wrote: on.wrote, record })
  latest.current = { wrote: on.wrote, record }

  const act = useCallback(<T,>(name: string, action: () => Promise<T>): Promise<T | undefined> => {
    const end = agreementStore.beginChange(projectId, agreed)
    const next = last.current.then(() => run(name, action)).finally(end)
    last.current = next
    return next
  }, [projectId, agreed, run])

  const write = useCallback(<Change extends TheirChange>(name: string, item: Change, send: (item: Change) => Promise<SpecView>, gone?: (now: SpecRecord) => Change | null): void => {
    void act(name, async () => {
      const before = latest.current.record
      let view: SpecView
      try { view = await send(item) }
      catch (error) {
        if (!isGone(error)) throw error
        // It moved while they were at it: the same, where it is now.
        const moved = gone?.((await specApi.standing(projectId, specId)).record)
        if (!moved) { setStale(true); return }
        view = await send(moved)
      }
      const said = saidBy(item, before, view.record), kept = agreementStore.read(projectId, agreed)
      latest.current.wrote(cardParts(view.record).filter(([part]) => said.has(part)))
      // They had pressed already: what they have written since is part of it, and only that.
      if (kept?.state === 'kept') agreementStore.set(projectId, agreed, { ...kept, seen: withTheirs(kept.seen, item, before, view.record) })
      setStale(false)
    })
  }, [act, projectId, specId, agreed])

  const send = useCallback((item: IntentItem): void => {
    const words = wordsIn(item, latest.current.record)
    write('change', item, (change) => specApi.changeItem(projectId, specId, change), (now) => {
      const moved = again(item, now)
      if (!moved && words) setUnplaced((list) => [...list, words])
      return moved
    })
  }, [write, projectId, specId])
  const flush = useCallback((): void => {
    const waiting = [...typed.current.values()]
    typed.current.clear()
    waiting.forEach(send)
  }, [send])
  /** The focus moves after the field they leave says so. */
  const whenNotTyping = useCallback((): void => {
    window.setTimeout(() => {
      const active = document.activeElement
      if (!(active instanceof HTMLTextAreaElement && root.current?.contains(active))) flush()
    }, 0)
  }, [flush, root])
  const change = useCallback((item: IntentItem, field?: string): void => {
    if (field === undefined) { send(item); return }
    typed.current.set(field, item)
    whenNotTyping()
  }, [send, whenNotTyping])
  const edit = useCallback((patch: IntentPatch): void => write('edit', patch, (change) => specApi.editIntent(projectId, specId, change)), [write, projectId, specId])
  const buildIn = useCallback((repositories: string[]): void => write('repositories', { repositories }, () => specApi.repositories(projectId, specId, repositories)), [write, projectId, specId])
  const drop = useCallback((words: Unplaced): void => setUnplaced((list) => list.filter((item) => item !== words)), [])

  // Leaving any field of the card sends what waited, and so does the card going away.
  const typing = useRef({ flush, whenNotTyping })
  typing.current = { flush, whenNotTyping }
  useEffect(() => {
    const node = root.current
    const left = (): void => { if (typed.current.size) typing.current.whenNotTyping() }
    node?.addEventListener('focusout', left)
    return () => { node?.removeEventListener('focusout', left); typing.current.flush() }
  }, [root])

  return useMemo(() => ({ change, edit, buildIn, act, settle: flush, busy, stale, unplaced, drop }), [change, edit, buildIn, act, flush, busy, stale, unplaced, drop])
}
