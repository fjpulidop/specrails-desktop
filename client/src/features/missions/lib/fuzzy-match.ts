/**
 * Small fzf-like matcher for the composer palette: the query's characters in
 * order (not necessarily adjacent), scored so word starts, runs and short
 * texts win. `agcomp` finds "AgentComposer", `rl2` finds "Rail 2".
 */

const BOUNDARY = new Set(['/', '_', '-', '.', ' ', '#', ':', '·'])

function isWordStart(text: string, index: number): boolean {
  if (index === 0) return true
  const previous = text[index - 1]
  if (BOUNDARY.has(previous)) return true
  const current = text[index]
  return previous === previous.toLowerCase() && current !== current.toLowerCase()
}

/** Score of `query` as a subsequence of `text`, or null when it is not one. Spaces in the query are ignored. */
export function fuzzyScore(query: string, text: string): number | null {
  const needle = query.toLowerCase().replace(/\s+/g, '')
  if (!needle) return 0
  if (!text) return null
  const lower = text.toLowerCase()
  let from = 0
  let previous = -2
  let score = 0
  for (const ch of needle) {
    let at = lower.indexOf(ch, from)
    if (at < 0) return null
    // A word start a little further on reads better than a letter mid-word.
    if (!isWordStart(text, at) && previous !== at - 1) {
      for (let i = at + 1; i < Math.min(lower.length, at + 16); i++) {
        if (lower[i] === ch && isWordStart(text, i)) { at = i; break }
      }
    }
    score += 1
    if (isWordStart(text, at)) score += 8
    if (previous === at - 1) score += 4
    else if (previous >= 0) score -= Math.min(2, (at - previous - 1) * 0.2)
    previous = at
    from = at + 1
  }
  if (lower.startsWith(needle)) score += 12
  else if (lower.includes(needle)) score += 6
  // Shorter texts first among equals.
  return score - Math.min(4, text.length / 40)
}

/** Best score across several fields (title first gets a small edge), or null. */
export function bestFuzzyScore(query: string, fields: ReadonlyArray<string | undefined | null>): number | null {
  let best: number | null = null
  fields.forEach((field, index) => {
    if (!field) return
    const score = fuzzyScore(query, field)
    if (score === null) return
    const weighted = score - index * 0.5
    if (best === null || weighted > best) best = weighted
  })
  return best
}
