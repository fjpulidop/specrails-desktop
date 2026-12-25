import { createContext, useCallback, useContext, useEffect, useMemo, useRef, useState, useSyncExternalStore, type RefObject } from 'react'
import { agreementStore, type AgreedId } from '../../lib/agreement-store'
import { ADD, cardDrafts, changeOf, fieldOf, goesWithOthers, saysNothingEmpty, valueOf, type CardDrafts, type Draft } from '../../lib/card-drafts'
import { cardParts, leftBy, saidBy, withTheirs, type TheirChange } from '../../lib/intent-card'
import { SpecRefusal, specApi, type SpecView } from '../../lib/spec-record-api'
import type { SpecRecord } from '../../lib/spec-record'
import { specStandingStore } from '../../lib/spec-standing-store'
import { useTellRefusal } from '../spec-panel/spec-actions'
import type { FreshParts } from './use-fresh-parts'

export interface IntentActs {
  projectId: string
  specId: number
  /** Changes one part. */
  change: (change: TheirChange) => void
  /** Anything else done from the card, in its turn. */
  act: <T>(name: string, action: () => Promise<T>) => Promise<T | undefined>
  /** They type in a field. `was`: what it says to them. `about`: what it is about, in words. */
  type: (field: string, text: string, from: { was: string; about: string }) => void
  /** They have finished with it. `away`: it was the window they left, and not the field. `now`: whatever else they are writing. */
  say: (field: string, how?: 'away' | 'now') => void
  /** What they typed there is not said. */
  forget: (field: string) => void
  /** Says whatever they typed and still waits: what they press next goes on once it is written. */
  settle: () => void
  busy: string | null
  drafts: CardDrafts
}

const Acts = createContext<IntentActs | null>(null)
/** Gives the fields of a card what they do. */
export const ActsProvider = Acts.Provider
export function useActs(): IntentActs {
  const acts = useContext(Acts)
  if (!acts) throw new Error('A field of an Intent belongs to its card')
  return acts
}
/** What they are writing in one field. With each key, nothing but that field is drawn again. */
export const useDraft = (projectId: string, specId: number, field: string): Draft | undefined => useSyncExternalStore(cardDrafts.subscribe, () => cardDrafts.read(projectId, specId, field))
/** What a card has to know of all they are writing on it. */
export const useCardDrafts = (projectId: string, specId: number): CardDrafts => useSyncExternalStore(cardDrafts.subscribe, () => cardDrafts.of(projectId, specId))

/** What they changed is not where they had it, or is not there any more. */
const isGone = (error: unknown): boolean => error instanceof SpecRefusal && ['changed-since', 'missing-field', 'not-an-intent', 'unknown-decision', 'unknown-criterion'].includes(error.code)
/** The change they `saw`, where what it is about is `now`; null when it is not there. A decision and a criterion keep their name wherever they are; a question is known by what it asks, and its options by what they say. */
function whereItIs(change: TheirChange, saw: SpecRecord, now: SpecRecord): TheirChange | null {
  if (now.state !== 'intent') return null
  if (!('question' in change)) return change
  const question = now.openQuestions.findIndex((asked) => asked.question === change.asked)
  if (question < 0) return null
  if (!('option' in change)) return { ...change, question }
  const words = saw.openQuestions[change.question]?.options?.[change.option]?.text, option = now.openQuestions[question]!.options?.findIndex(({ text }) => text === words) ?? -1
  return option < 0 ? null : { ...change, question, option, chosen: words }
}
function write(projectId: string, specId: number, change: TheirChange): Promise<SpecView> {
  if ('repositories' in change) return specApi.repositories(projectId, specId, change.repositories)
  return 'question' in change || 'decision' in change || 'criterion' in change || 'text' in change || 'small' in change ? specApi.changeItem(projectId, specId, change) : specApi.editIntent(projectId, specId, change)
}

/** What became of a change: it is part of the Intent, what it was about has gone, or it could not be written. */
type Ended = 'written' | 'gone' | 'failed'

/**
 * What the person does on the card, one act after another in the order they did it: pressing two things quickly loses
 * neither. `root` holds the card, to know whether they are still typing in it. `agreed`: what the gesture of that card
 * agrees to, the Intent itself or the plan it is a step of.
 */
export function useIntentActs(projectId: string, record: SpecRecord, root: RefObject<HTMLElement | null>, agreed: AgreedId, on: { changed: () => void } & Pick<FreshParts, 'wrote'>): IntentActs {
  const tell = useTellRefusal(), specId = record.id, drafts = useCardDrafts(projectId, specId)
  /** From the moment they do each until it is done: with one on its way, whatever is worked out from what the card says waits. */
  const [under, setUnder] = useState<readonly string[]>([])
  const latest = useRef({ on, record })
  latest.current = { on, record }

  const act = useCallback(<T,>(name: string, action: () => Promise<T>): Promise<T | undefined> => {
    const end = agreementStore.beginChange(projectId, agreed)
    setUnder((names) => [...names, name])
    return agreementStore.inTurn(projectId, agreed, async () => {
      try { return await action() }
      catch (error) {
        tell(name, error)
        // What they have pressed since counted on it.
        agreementStore.notWritten(projectId, agreed)
        return undefined
      } finally {
        setUnder(([, ...names]) => names)
        latest.current.on.changed()
        end()
      }
    })
  }, [projectId, agreed, tell])

  /** Writes what `made` says of the Intent, as it is when its turn comes. `ended` hears it at the same moment as the card says it. */
  const send = useCallback((made: (now: SpecRecord) => TheirChange | null, ended: (how: Ended) => void): void => {
    void act('change', async () => {
      let how: Ended = 'failed'
      try {
        // It may move while they are at it: then once more, where it is by now.
        for (const isLast of [false, true]) {
          const before = specStandingStore.read(projectId, specId).standing?.record ?? latest.current.record, change = made(before)
          if (!change) break
          try {
            const view = await write(projectId, specId, change), says = cardParts(view.record), said = saidBy(change, before, view.record), left = leftBy(change, before, view.record)
            how = 'written'
            specStandingStore.apply(projectId, specId, view)
            latest.current.on.wrote(says.filter(([part]) => said.has(part)), says.filter(([part]) => left.has(part)))
            // They may have pressed already: what they have written since is part of it, and only that.
            agreementStore.theyWrote(projectId, agreed, (seen) => withTheirs(seen, change, before, view.record))
            cardDrafts.setStale(projectId, specId, false)
            return
          } catch (error) {
            if (!isGone(error)) throw error
            if (!isLast) await specStandingStore.refresh(projectId, specId)
          }
        }
        how = 'gone'
        cardDrafts.setStale(projectId, specId, true)
        agreementStore.notWritten(projectId, agreed)
      } finally { ended(how) }
    })
  }, [act, projectId, specId, agreed])

  const read = useCallback((field: string): Draft | undefined => cardDrafts.read(projectId, specId, field), [projectId, specId])
  const put = useCallback((field: string, draft: Draft | null): void => cardDrafts.put(projectId, specId, agreed, field, draft), [projectId, specId, agreed])
  const writeDraft = useCallback((typedIn: string): void => {
    const draft = read(typedIn)
    if (!draft) return
    const mine: Draft = { ...draft, state: 'writing' }, text = draft.text.trim()
    const field = typedIn === ADD ? cardDrafts.add(projectId, specId, agreed, mine) : typedIn
    if (field === typedIn) put(field, mine)
    send((now) => changeOf(field, text, now), (how) => {
      const now = read(field), isMine = now?.state === 'writing' && now.text === mine.text
      // They have gone on typing there meanwhile: from what has just been written.
      if (now && !isMine) { if (how === 'written') put(field, { ...now, was: text }); return }
      if (how === 'gone') cardDrafts.keep(projectId, specId, { about: mine.about, text })
      put(field, how === 'failed' ? { ...mine, state: 'failed' } : null)
    })
  }, [projectId, specId, agreed, read, put, send])
  const flush = useCallback((): void => { for (const [field, state] of cardDrafts.of(projectId, specId).fields) if (state === 'said') writeDraft(field) }, [projectId, specId, writeDraft])
  /** The focus moves after the field they leave says so. */
  const whenNotTyping = useCallback((): void => {
    window.setTimeout(() => {
      const active = document.activeElement
      if (!(active instanceof HTMLTextAreaElement && root.current?.contains(active))) flush()
    }, 0)
  }, [flush, root])

  const type = useCallback((field: string, text: string, { was, about }: { was: string; about: string }): void => {
    const draft = read(field)
    put(field, { text, state: 'typing', was: draft?.was ?? was, about: draft?.about ?? about })
  }, [read, put])
  const forget = useCallback((field: string): void => { const draft = read(field); if (draft && draft.state !== 'writing') put(field, null) }, [read, put])
  const say = useCallback((field: string, how?: 'away' | 'now'): void => {
    const draft = read(field)
    if (!draft || draft.state === 'writing' || (draft.state === 'failed' && how !== 'now')) return
    // Half a sentence is not what they agreed to: it waits for them to come back.
    if (how === 'away' && agreementStore.read(projectId, agreed)?.state === 'kept') return
    const text = draft.text.trim()
    if (text === draft.was.trim() || text === valueOf(field, latest.current.record).trim() || (!text && saysNothingEmpty(field))) { put(field, null); return }
    if (!goesWithOthers(field)) { writeDraft(field); return }
    put(field, { ...draft, state: 'said' })
    if (how === 'now') flush(); else whenNotTyping()
  }, [projectId, agreed, read, put, writeDraft, flush, whenNotTyping])
  const settle = useCallback((): void => { for (const [field, state] of cardDrafts.of(projectId, specId).fields) if (state === 'typing' || state === 'said') say(field, 'now') }, [projectId, specId, say])

  const change = useCallback((change: TheirChange): void => {
    // Settled another way: what they were writing there is not said.
    if ('question' in change) forget(fieldOf.answer(change.asked))
    if ('decision' in change) forget(fieldOf.instead(change.decision))
    const saw = latest.current.record, isAnswer = 'question' in change && ('option' in change || 'delegated' in change)
    const end = isAnswer ? cardDrafts.answering(projectId, specId, change.asked) : undefined
    send((now) => whereItIs(change, saw, now), () => end?.())
  }, [projectId, specId, forget, send])

  // What was about something that has gone since goes to where they can send it, or throw it away.
  useEffect(() => cardDrafts.displace(projectId, record, agreed), [projectId, record, agreed])
  // That something was not as they had it is said for as long as the card says what it said then.
  const says = useMemo(() => JSON.stringify(cardParts(record)), [record])
  useEffect(() => () => cardDrafts.setStale(projectId, specId, false), [projectId, specId, says])

  // Leaving any field of the card says what waited in the others.
  useEffect(() => {
    const node = root.current
    node?.addEventListener('focusout', whenNotTyping)
    return () => node?.removeEventListener('focusout', whenNotTyping)
  }, [root, whenNotTyping])

  const busy = under[0] ?? null
  return useMemo(() => ({ projectId, specId, change, act, type, say, forget, settle, busy, drafts }), [projectId, specId, change, act, type, say, forget, settle, busy, drafts])
}
