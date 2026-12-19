import { useTranslation } from 'react-i18next'
import { inboxItemText, type InboxItemText } from '../lib/inbox-item-text'
import type { InboxItem } from '../lib/inbox-model'

export type { InboxItemText } from '../lib/inbox-item-text'

/** How an inbox item reads in React (the inbox row): the one wording of `inboxItemText`, which notifications use too. */
export function useInboxItemText(item: InboxItem): InboxItemText {
  const { t } = useTranslation('inbox')
  return inboxItemText(item, t)
}
