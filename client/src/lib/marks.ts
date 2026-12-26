/**
 * A line does not begin with a mark that goes apart from its word: the % of a number and, in French,
 * `: ; ? !` and the quotation marks. Everybody types a plain space there, in the locales and in the
 * guide; it is shown with one where a line cannot break.
 */
export function keepMarks(lang: string, text: string): string {
  return text.replace(lang === 'fr' ? / (?=[:;?!»%])|« /g : / (?=%)/g, (found) => found.replace(' ', '\u00a0'))
}
