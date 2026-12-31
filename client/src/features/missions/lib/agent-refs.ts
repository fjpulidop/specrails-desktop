/**
 * Agent-chat reference linkifier (mission mode).
 *
 * Turns two kinds of references inside assistant messages into clickable
 * chips:
 *   1. Spec refs: `#N` (word-bounded, 1-6 digits), optionally carrying a title
 *      tail (`#3 — Add dark mode`), → the Spec's document.
 *   2. Pull request refs: `PR #N`, `pull request #N`, or GitHub `/pull/N`
 *      URLs, → the pull request, opened outside the app.
 *
 * Implemented as a remark plugin (`remarkAgentRefs`) so code blocks and inline
 * code are excluded for free (their content is a `code`/`inlineCode` literal,
 * never a `text` node), plus pure, unit-testable scanning helpers. Ref nodes
 * are emitted as mdast `link` nodes whose url is a `#agentref:` fragment
 * (fragments survive react-markdown's default URL sanitizer, unlike custom
 * protocols) and the message renderer's `a` component maps them to chips.
 */

export type AgentRefTarget =
  | { kind: 'ticket'; ticketId: number }
  | { kind: 'pull-request'; prNumber: number; prUrl?: string }

export type AgentRefSegment =
  | { kind: 'text'; text: string }
  | { kind: 'ticket'; ticketId: number; label: string }
  | { kind: 'pull-request'; prNumber: number; prUrl?: string; label: string }

// ── href codec (fragment form survives defaultUrlTransform) ─────────────────

const HREF_PREFIX = '#agentref:'

export function agentRefHref(ref: AgentRefTarget): string {
  if (ref.kind === 'ticket') return `${HREF_PREFIX}ticket:${ref.ticketId}`
  return `${HREF_PREFIX}pr:${ref.prNumber}${ref.prUrl ? `:${encodeURIComponent(ref.prUrl)}` : ''}`
}

export function parseAgentRefHref(href: string | null | undefined): AgentRefTarget | null {
  if (!href || !href.startsWith(HREF_PREFIX)) return null
  const rest = href.slice(HREF_PREFIX.length)
  if (rest.startsWith('ticket:')) {
    const id = Number.parseInt(rest.slice('ticket:'.length), 10)
    return Number.isInteger(id) && id > 0 ? { kind: 'ticket', ticketId: id } : null
  }
  if (rest.startsWith('pr:')) {
    const [, rawNumber, rawUrl] = /^pr:(\d+)(?::(.+))?$/.exec(rest) ?? []
    const prNumber = Number.parseInt(rawNumber ?? '', 10)
    if (!Number.isInteger(prNumber) || prNumber <= 0) return null
    const prUrl = rawUrl ? decodeURIComponent(rawUrl) : undefined
    return prUrl ? { kind: 'pull-request', prNumber, prUrl } : { kind: 'pull-request', prNumber }
  }
  return null
}

// ── scanning ─────────────────────────────────────────────────────────────────

interface RawMatch {
  start: number
  end: number
  segment: Exclude<AgentRefSegment, { kind: 'text' }>
}

/** Chars that must NOT immediately precede a ref (mid-word / entity / anchor). */
const BAD_BEFORE_RE = /[\w#&$-]/
/** Chars that must NOT immediately follow a ref (mid-token). */
const BAD_AFTER_RE = /[\w-]/

function scanPullRequests(text: string, out: RawMatch[]): void {
  const phraseRe = /\b(?:PR|pull request)\s*#?(\d{1,10})\b/gi
  let phrase: RegExpExecArray | null
  while ((phrase = phraseRe.exec(text)) !== null) {
    const before = text[phrase.index - 1]
    const after = text[phrase.index + phrase[0].length]
    if (before !== undefined && BAD_BEFORE_RE.test(before)) continue
    if (after !== undefined && BAD_AFTER_RE.test(after)) continue
    const prNumber = Number.parseInt(phrase[1], 10)
    if (!Number.isInteger(prNumber) || prNumber <= 0) continue
    out.push({
      start: phrase.index,
      end: phrase.index + phrase[0].length,
      segment: { kind: 'pull-request', prNumber, label: `PR #${prNumber}` },
    })
  }

  const urlRe = /https?:\/\/[^\s<>)]+\/pull\/(\d{1,10})(?:[/?#][^\s<>)]*)?/gi
  let url: RegExpExecArray | null
  while ((url = urlRe.exec(text)) !== null) {
    const prNumber = Number.parseInt(url[1], 10)
    if (!Number.isInteger(prNumber) || prNumber <= 0) continue
    const prUrl = url[0].replace(/[.,;:!?…]+$/u, '')
    out.push({
      start: url.index,
      end: url.index + prUrl.length,
      segment: { kind: 'pull-request', prNumber, prUrl, label: `PR #${prNumber}` },
    })
  }
}

function parsePullRequestUrl(url: string | null | undefined): { prNumber: number; prUrl: string } | null {
  if (!url) return null
  const match = /^https?:\/\/[^\s<>)]+\/pull\/(\d{1,10})(?:[/?#][^\s<>)]*)?$/i.exec(url)
  if (!match) return null
  const prNumber = Number.parseInt(match[1], 10)
  if (!Number.isInteger(prNumber) || prNumber <= 0) return null
  return { prNumber, prUrl: url }
}

function scanTickets(text: string, out: RawMatch[]): void {
  const re = /#(\d{1,6})/g
  let m: RegExpExecArray | null
  while ((m = re.exec(text)) !== null) {
    const before = text[m.index - 1]
    const afterIdx = m.index + m[0].length
    const after = text[afterIdx]
    if (before !== undefined && BAD_BEFORE_RE.test(before)) continue
    if (after !== undefined && BAD_AFTER_RE.test(after)) continue
    const ticketId = Number.parseInt(m[1], 10)
    if (!Number.isInteger(ticketId) || ticketId <= 0) continue

    let end = afterIdx
    let label = `#${ticketId}`
    // Optional title tail on the SAME line: `#3 — Add dark mode`. Em/en dash
    // only (a bare hyphen is too ambiguous); stops at the next `#` so a second
    // ref on the line is never swallowed; trailing punctuation stays as text.
    const tail = /^([ \t]*[—–][ \t]*)([^\n#]{1,80})/.exec(text.slice(end))
    if (tail) {
      const title = tail[2].replace(/[\s.,;:!?…]+$/u, '')
      if (title.length > 0) {
        end += tail[1].length + title.length
        label = `#${ticketId} — ${title}`
      }
    }
    out.push({ start: m.index, end, segment: { kind: 'ticket', ticketId, label } })
  }
}

/** Pure segmentation of one plain-text run into text + ref segments. */
export function splitAgentRefs(text: string): AgentRefSegment[] {
  const matches: RawMatch[] = []
  scanPullRequests(text, matches)
  scanTickets(text, matches)
  if (matches.length === 0) return [{ kind: 'text', text }]
  matches.sort((a, b) => a.start - b.start)

  const segments: AgentRefSegment[] = []
  let cursor = 0
  for (const match of matches) {
    if (match.start < cursor) continue // overlap safety: keep the earlier ref
    if (match.start > cursor) segments.push({ kind: 'text', text: text.slice(cursor, match.start) })
    segments.push(match.segment)
    cursor = match.end
  }
  if (cursor < text.length) segments.push({ kind: 'text', text: text.slice(cursor) })
  return segments
}

// ── remark plugin ─────────────────────────────────────────────────────────────

/** Minimal structural mdast node — avoids a hard dep on @types/mdast. */
interface MdNode {
  type: string
  value?: string
  url?: string
  children?: MdNode[]
  [key: string]: unknown
}

/**
 * Subtrees never linkified: code (block + inline) per the locked constraints,
 * existing links/images (no nested interactive elements), raw html.
 */
const SKIP_SUBTREES = new Set([
  'code',
  'inlineCode',
  'link',
  'linkReference',
  'image',
  'imageReference',
  'definition',
  'html',
])

function segmentToNode(segment: AgentRefSegment): MdNode {
  if (segment.kind === 'text') return { type: 'text', value: segment.text }
  const ref: AgentRefTarget =
    segment.kind === 'ticket'
      ? { kind: 'ticket', ticketId: segment.ticketId }
      : { kind: 'pull-request', prNumber: segment.prNumber, prUrl: segment.prUrl }
  return {
    type: 'link',
    url: agentRefHref(ref),
    children: [{ type: 'text', value: segment.label }],
  }
}

function walk(node: MdNode): void {
  const children = node.children
  if (!children) return
  for (let i = children.length - 1; i >= 0; i--) {
    const child = children[i]
    if (child.type === 'link' && typeof child.url === 'string') {
      const pullRequest = parsePullRequestUrl(child.url)
      if (pullRequest) {
        children.splice(
          i,
          1,
          segmentToNode({
            kind: 'pull-request',
            prNumber: pullRequest.prNumber,
            prUrl: pullRequest.prUrl,
            label: `PR #${pullRequest.prNumber}`,
          }),
        )
      }
      continue
    }
    if (SKIP_SUBTREES.has(child.type)) continue
    if (child.type === 'text' && typeof child.value === 'string') {
      const segments = splitAgentRefs(child.value)
      if (segments.some((s) => s.kind !== 'text')) {
        children.splice(i, 1, ...segments.map(segmentToNode))
      }
    } else {
      walk(child)
    }
  }
}

/**
 * remark plugin: replaces Spec and pull request refs in text nodes with
 * `#agentref:` link nodes, also in a message that is being written: a ref that
 * became a chip only at the end would move what is around it.
 */
export function remarkAgentRefs() {
  return (tree: MdNode) => { walk(tree) }
}
