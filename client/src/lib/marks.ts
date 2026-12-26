/** A quotation between straight marks, which stays as it is, or an apostrophe. */
const QUOTED_OR_APOSTROPHE = /(^|[^\p{L}\p{N}}'])'[^']*'(?!\p{L})|'/gu

/**
 * A text of the locales or of the guide as it is shown. Everybody types there what the keyboard has:
 * - a mark that goes apart from its word (the % of a number and, in French, `: ; ? !` and the quotation
 *   marks) has a plain space before it, and is shown with one where a line cannot break;
 * - the apostrophe is the straight one, or the curly one: it is always shown curly.
 */
export function shownMarks(lang: string, text: string): string {
  return text
    .replace(lang === 'fr' ? / (?=[:;?!»%])|« /g : / (?=%)/g, (found) => found.replace(' ', '\u00a0'))
    .replace(QUOTED_OR_APOSTROPHE, (found) => (found === "'" ? '\u2019' : found))
}

/** The same text for who looks for it: with what the keyboard has. */
export function typedMarks(text: string): string {
  return text.replace(/\u00a0/g, ' ').replace(/\u2019/g, "'")
}
