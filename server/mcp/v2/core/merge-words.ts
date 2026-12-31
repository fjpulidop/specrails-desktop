/** How the merge of a delivery stands, said as the window says it: what goes in and where, or what holds it back. */
import type { Translate } from './lang'
import type { Row } from './text'

const parts = (value: unknown): Row[] => Array.isArray(value) ? value as Row[] : []
const inTheMiddle = (sentence: string): string => sentence.replace(/[.。]$/, '').replace(/^(?!Git)\p{Lu}(?=[\p{Ll}\s])/u, letter => letter.toLowerCase())

/** Why it cannot be merged now, to go inside a sentence. Of a branch that stayed on this computer the reason is Git's, not GitHub's. */
export function holdsMerge(t: Translate, merge: Row): string {
  if (merge.reason === 'not-opened') return notOpened(t, merge)
  const reason = String(merge.reason ?? 'unknown'), held = [...parts(merge.pullRequests), ...parts(merge.branches)].find(({ state }) => state === reason)
  const values = { base: String(held?.base ?? 'main'), files: parts(held?.files).map(String).join(', ') }
  return inTheMiddle(held?.branch !== undefined && held.url === undefined ? t(`specs.merge.here.${reason}`, values) : t(`specs.merge.reason.${reason}`, values))
}

/** What was pushed and has no pull request, because it could not be opened, and why. */
function notOpened(t: Translate, merge: Row): string {
  const all = parts(merge.unopened), { why, detail } = all.find(part => part.why) ?? {}
  return t('specs.merge.because', { what: t('specs.merge.unopened', { branches: [...new Set(all.map(({ branch }) => String(branch)))].join(', ') }), why: inTheMiddle(t(`specs.merge.notOpened.${String(why ?? 'unknown')}`, { detail: String(detail ?? '') })) })
}

export function mergeWords(t: Translate, merge: Row): string {
  const all = [...parts(merge.pullRequests), ...parts(merge.branches)], out = all.filter(({ state }) => state !== 'merged'), told = out.length ? out : all
  const values = { prs: [...new Set(told.map(({ url, branch }) => String(url ?? branch)))].join(', '), base: [...new Set(told.map(({ base }) => String(base ?? 'main')))].join(', ') }
  if (merge.reason === 'not-opened') return notOpened(t, merge)
  if (merge.state === 'ready') return t('specs.merge.ready', values)
  if (merge.state === 'merged') return t('specs.merge.merged', values).replace(/[.。]$/, '')
  return merge.state === 'waiting' ? t('specs.merge.because', { what: t('specs.merge.waiting', values), why: holdsMerge(t, merge) }) : holdsMerge(t, merge)
}
