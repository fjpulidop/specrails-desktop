import { useTranslation } from 'react-i18next'
import { specApi } from '../../lib/spec-record-api'
import type { SpecRecord } from '../../lib/spec-record'
import { CHOICE, Detail, Part, QUIET } from './card-parts'
import type { IntentActs } from './use-intent-acts'

/** What the person was writing when the agent took away what it was about: it stays theirs, to be sent or thrown away. */
export function Unplaced({ projectId, record, acts }: { projectId: string; record: SpecRecord; acts: IntentActs }) {
  const { t } = useTranslation('specPanel')
  if (!acts.unplaced.length) return null
  return (
    <Part title={t('card.unplaced.title')} testId="spec-intent-unplaced">
      <ul className="flex min-w-0 flex-col gap-2">
        {acts.unplaced.map((words, index) => (
          <li key={index} className="min-w-0">
            {words.about && <Detail>{words.about}</Detail>}
            <p className="whitespace-pre-wrap break-words text-body text-foreground">{words.text}</p>
            <div className="mt-1 flex flex-wrap items-center gap-1.5">
              {record.conversationId && <button type="button" className={CHOICE} disabled={acts.busy === 'send'} data-testid="spec-intent-unplaced-send"
                onClick={() => void acts.act('send', () => specApi.askAgent(projectId, record.id, { text: words.about ? `${words.about}\n${words.text}` : words.text })).then((sent) => { if (sent) acts.drop(words) })}>{t('card.unplaced.send')}</button>}
              <button type="button" className={QUIET} data-testid="spec-intent-unplaced-drop" onClick={() => acts.drop(words)}>{t('card.unplaced.drop')}</button>
            </div>
          </li>
        ))}
      </ul>
    </Part>
  )
}
