import type { TFunction } from 'i18next'
import i18n from '../../../lib/i18n'
import { ownershipWords } from '../../cloud-profiles/lib/cloud-words'
import type { NotStartedWhy } from './spec-record'

/** What a refusal says, in the person's language, when it is one of those the app knows how to put. Null: any other. `said`: the server's own words. */
export function refusalWords(t: TFunction<never>, code: string, details: readonly string[], said: string): string | null {
  switch (code) {
    case 'repository_has_no_commits': return t('specPanel:errors.noCommits')
    case 'closed-before-start': return t('specPanel:errors.closedBeforeStart')
    // How much fits comes only in what the server says.
    case 'too-long': { const most = /(\d+) characters/.exec(said)?.[1]; return most ? t('specPanel:errors.tooLong', { most: Number(most).toLocaleString(i18n.language) }) : null }
    // A Spec that does not say where it is built: which ones; they choose on the Spec.
    case 'no-repository': return details.length ? t('specPanel:errors.noRepository', { count: details.length, specs: details.map((id) => `#${id}`).join(', ') }) : t('specPanel:errors.noGitRepository')
    default: return ownershipWords(t, code, details, said)
  }
}
/** Why a building could not start: as it came, when the app has no words of its own for it. */
export const notStartedWords = (t: TFunction<never>, { reason, code = '', details = [] }: NotStartedWhy): string => refusalWords(t, code, details, reason) ?? reason
