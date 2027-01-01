// How an hour, a day and a while are said: the same for the window, for an assistant and for the card of an agent, so it is of the server.
import { tagFor as tagAmong } from '../../../../../server/modules/schedule/words/when'

export * from '../../../../../server/modules/schedule/words/when'
/** The computer's own tag for the language of the app, or the language alone. */
export const tagFor = (language: string): string => tagAmong(language, navigator.languages)
