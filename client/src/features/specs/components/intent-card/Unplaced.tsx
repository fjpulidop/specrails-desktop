import { useCallback, useEffect, useRef, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import { writeThere } from '../../../cloud-profiles/hooks/useWrittenThere'
import { cardDrafts, type Unplaced as Words } from '../../lib/card-drafts'
import { specApi } from '../../lib/spec-record-api'
import type { SpecRecord } from '../../lib/spec-record'
import { openConversation } from '../spec-panel/spec-conversation'
import { CHOICE, Detail, Part, QUIET } from './card-parts'
import { useActs, useCardDrafts } from './use-intent-acts'

/** As it is told to somebody else: what it was about, and what they wrote. */
const told = ({ about, text }: Words): string => about ? `${about}\n${text}` : text

/** What the person wrote on the card and is not part of the Spec: it stays theirs until it is sent or thrown away. `send`: what can be done with it. */
function Kept({ projectId, specId, title, send }: { projectId: string; specId: number; title: string; send: (words: Words) => ReactNode }) {
  const { t } = useTranslation('specPanel')
  const { unplaced } = useCardDrafts(projectId, specId)
  if (!unplaced.length) return null
  return (
    // It has the focus itself when they are taken to it: Enter, which they may be about to press, does nothing there.
    <div tabIndex={-1} data-testid="spec-intent-unplaced" className="min-w-0 rounded-control border border-accent-warning/50 px-3 py-2 outline-none focus-visible:ring-2 focus-visible:ring-ring/50">
      <Part title={title}>
        <ul className="flex min-w-0 flex-col gap-2">
          {unplaced.map((words, index) => (
            <li key={index} className="min-w-0">
              {words.about && <Detail>{words.about}</Detail>}
              <p className="whitespace-pre-wrap break-words text-body text-foreground">{words.text}</p>
              <div className="mt-1 flex flex-wrap items-center gap-1.5">
                {send(words)}
                <button type="button" className={QUIET} data-testid="spec-intent-unplaced-drop" onClick={() => cardDrafts.drop(projectId, specId, words)}>{t('card.unplaced.drop')}</button>
              </div>
            </li>
          ))}
        </ul>
      </Part>
    </div>
  )
}

/**
 * What they were writing has just lost its place: they are taken to where it is kept, whatever the card says around it.
 * What it answers takes them there again, for as long as there is something. `inside`: the part of the card it is in.
 */
export function useUnplaced(unplaced: readonly Words[], goTo: (where: string) => void, inside = ''): { go: () => void } | null {
  const before = useRef(unplaced.length), go = useCallback(() => goTo(`${inside} [data-testid="spec-intent-unplaced"]`), [goTo, inside])
  useEffect(() => {
    if (unplaced.length > before.current) go()
    before.current = unplaced.length
  }, [unplaced.length, go])
  return unplaced.length ? { go } : null
}

/** On the card of an Intent: what it was about has gone, and its agent can be told. */
export function Unplaced({ record }: { record: SpecRecord }) {
  const { t } = useTranslation('specPanel')
  const { projectId, specId, act, busy } = useActs()
  const send = (words: Words): void => void act('send', () => specApi.askAgent(projectId, specId, { text: told(words) })).then((sent) => { if (sent) cardDrafts.drop(projectId, specId, words) })
  return <Kept projectId={projectId} specId={specId} title={t('card.unplaced.title')} send={(words) => record.conversationId && <button type="button" className={CHOICE} disabled={busy === 'send'} data-testid="spec-intent-unplaced-send" onClick={() => send(words)}>{t('card.unplaced.send')}</button>} />
}

/** Once it is not an Intent any more: it was agreed to while they were writing. It goes on in the message of its conversation, where they see it before it is sent. `shownIn`: the conversation that is in front. */
export function LeftOut({ projectId, record, shownIn }: { projectId: string; record: SpecRecord; shownIn: string | null }) {
  const { t } = useTranslation('specPanel')
  useEffect(() => cardDrafts.displace(projectId, record, record.id), [projectId, record])
  const conversation = record.conversationId
  const put = (words: Words): void => {
    if (!conversation) return
    writeThere(conversation, (now) => [now, told(words)].filter(Boolean).join('\n\n'))
    cardDrafts.drop(projectId, record.id, words)
    if (conversation !== shownIn) openConversation(conversation)
  }
  return <Kept projectId={projectId} specId={record.id} title={t('card.unplaced.late')} send={(words) => conversation && <button type="button" className={CHOICE} data-testid="spec-intent-unplaced-put" onClick={() => put(words)}>{t('card.unplaced.message')}</button>} />
}
