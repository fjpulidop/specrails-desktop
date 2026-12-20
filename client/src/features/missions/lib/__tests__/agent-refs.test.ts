import { describe, it, expect } from 'vitest'
import {
  agentRefHref,
  parseAgentRefHref,
  splitAgentRefs,
  remarkAgentRefs,
  type AgentRefSegment,
} from '../agent-refs'

const UUID = '85d6ab14-1111-4222-8333-444455556666'

function refs(segments: AgentRefSegment[]): AgentRefSegment[] {
  return segments.filter((s) => s.kind !== 'text')
}

describe('agentRefHref / parseAgentRefHref codec', () => {
  it('round-trips a ticket ref', () => {
    const href = agentRefHref({ kind: 'ticket', ticketId: 42 })
    expect(href).toBe('#agentref:ticket:42')
    expect(parseAgentRefHref(href)).toEqual({ kind: 'ticket', ticketId: 42 })
  })

  it('round-trips a pull request ref with and without URL', () => {
    expect(parseAgentRefHref(agentRefHref({ kind: 'pull-request', prNumber: 2147 }))).toEqual({
      kind: 'pull-request',
      prNumber: 2147,
    })
    expect(parseAgentRefHref(agentRefHref({ kind: 'pull-request', prNumber: 2147, prUrl: 'https://github.com/org/repo/pull/2147' }))).toEqual({
      kind: 'pull-request',
      prNumber: 2147,
      prUrl: 'https://github.com/org/repo/pull/2147',
    })
  })

  it('rejects foreign hrefs and malformed payloads', () => {
    expect(parseAgentRefHref('https://example.com')).toBeNull()
    expect(parseAgentRefHref('#anchor')).toBeNull()
    expect(parseAgentRefHref(undefined)).toBeNull()
    expect(parseAgentRefHref(null)).toBeNull()
    expect(parseAgentRefHref('#agentref:ticket:abc')).toBeNull()
    expect(parseAgentRefHref('#agentref:ticket:0')).toBeNull()
    expect(parseAgentRefHref('#agentref:pr:abc')).toBeNull()
    expect(parseAgentRefHref('#agentref:pr:0')).toBeNull()
    // Refs of kinds that no longer exist (a mission from before Specs) are not refs.
    expect(parseAgentRefHref(`#agentref:job:${UUID}`)).toBeNull()
    expect(parseAgentRefHref('#agentref:loop:factory:implement')).toBeNull()
    expect(parseAgentRefHref('#agentref:other:1')).toBeNull()
  })
})

describe('splitAgentRefs — ticket pattern matrix', () => {
  it('matches a bare #N', () => {
    expect(splitAgentRefs('#3')).toEqual([{ kind: 'ticket', ticketId: 3, label: '#3' }])
  })

  it('matches "ticket #N" shapes with surrounding text', () => {
    const segs = splitAgentRefs('done: ticket #12 moved')
    expect(segs).toEqual([
      { kind: 'text', text: 'done: ticket ' },
      { kind: 'ticket', ticketId: 12, label: '#12' },
      { kind: 'text', text: ' moved' },
    ])
  })

  it('matches up to 6 digits, not 7', () => {
    expect(refs(splitAgentRefs('#123456'))).toHaveLength(1)
    expect(refs(splitAgentRefs('#1234567'))).toHaveLength(0)
  })

  it('is word-bounded: no match mid-word, after # or &, or before word chars', () => {
    expect(refs(splitAgentRefs('a#3'))).toHaveLength(0)
    expect(refs(splitAgentRefs('&#39;'))).toHaveLength(0)
    expect(refs(splitAgentRefs('##3'))).toHaveLength(0)
    expect(refs(splitAgentRefs('#3abc'))).toHaveLength(0)
    expect(refs(splitAgentRefs('#123-fix'))).toHaveLength(0)
  })

  it('captures a same-line em-dash title tail into the label', () => {
    expect(splitAgentRefs('#3 — Add dark mode')).toEqual([
      { kind: 'ticket', ticketId: 3, label: '#3 — Add dark mode' },
    ])
  })

  it('keeps trailing punctuation out of the label', () => {
    const segs = splitAgentRefs('closed #3 — Add dark mode.')
    expect(segs).toEqual([
      { kind: 'text', text: 'closed ' },
      { kind: 'ticket', ticketId: 3, label: '#3 — Add dark mode' },
      { kind: 'text', text: '.' },
    ])
  })

  it('a second ref on the line is never swallowed by a title tail', () => {
    const segs = refs(splitAgentRefs('#3 — Add dark mode and #4 — Fix nav'))
    expect(segs).toEqual([
      { kind: 'ticket', ticketId: 3, label: '#3 — Add dark mode and' },
      { kind: 'ticket', ticketId: 4, label: '#4 — Fix nav' },
    ])
  })

  it('does not treat a bare hyphen as a title separator', () => {
    const segs = splitAgentRefs('#3 - 5 files changed')
    expect(segs[0]).toEqual({ kind: 'ticket', ticketId: 3, label: '#3' })
  })

  it('title tail never crosses a newline', () => {
    const segs = splitAgentRefs('#3\n— not a title')
    expect(segs[0]).toEqual({ kind: 'ticket', ticketId: 3, label: '#3' })
  })
})

describe('splitAgentRefs — pull request refs', () => {
  it('treats PR #N as a pull-request chip, not a ticket chip', () => {
    expect(refs(splitAgentRefs('review follow-ups from PR #2147'))).toEqual([
      { kind: 'pull-request', prNumber: 2147, label: 'PR #2147' },
    ])
  })

  it('treats pull request #N as a pull-request chip', () => {
    expect(refs(splitAgentRefs('see pull request #2147 before changing code'))).toEqual([
      { kind: 'pull-request', prNumber: 2147, label: 'PR #2147' },
    ])
  })

  it('keeps a ticket ref and PR ref distinct in the same sentence', () => {
    expect(refs(splitAgentRefs('ticket #98 follows up PR #2147'))).toEqual([
      { kind: 'ticket', ticketId: 98, label: '#98' },
      { kind: 'pull-request', prNumber: 2147, label: 'PR #2147' },
    ])
  })

  it('captures GitHub pull request URLs as pull-request refs with URL metadata', () => {
    expect(refs(splitAgentRefs('opened https://github.com/org/repo/pull/2147.'))).toEqual([
      {
        kind: 'pull-request',
        prNumber: 2147,
        prUrl: 'https://github.com/org/repo/pull/2147',
        label: 'PR #2147',
      },
    ])
  })
})

describe('splitAgentRefs — ids that are not refs', () => {
  it('never linkifies a uuid or a loop id, whatever words surround it', () => {
    expect(refs(splitAgentRefs(`Job launched: ${UUID}`))).toHaveLength(0)
    expect(refs(splitAgentRefs(`loop run ${UUID} with factory:implement`))).toHaveLength(0)
    expect(refs(splitAgentRefs(`#7 shipped by run ${UUID}`))).toEqual([{ kind: 'ticket', ticketId: 7, label: '#7' }])
  })
})

// Minimal mdast helpers for direct plugin tests.
interface MdNode {
  type: string
  value?: string
  url?: string
  children?: MdNode[]
}
const text = (value: string): MdNode => ({ type: 'text', value })
const para = (...children: MdNode[]): MdNode => ({ type: 'paragraph', children })
const root = (...children: MdNode[]): MdNode => ({ type: 'root', children })

describe('remarkAgentRefs plugin', () => {
  it('replaces ticket refs in text nodes with #agentref: links', () => {
    const tree = root(para(text('see #3 now')))
    remarkAgentRefs()(tree as never)
    const children = tree.children![0].children!
    expect(children.map((c) => c.type)).toEqual(['text', 'link', 'text'])
    expect(children[1].url).toBe('#agentref:ticket:3')
    expect(children[1].children![0].value).toBe('#3')
  })

  it('renders PR #N as a pull-request #agentref link instead of a ticket link', () => {
    const tree = root(para(text('Review follow-ups from PR #2147')))
    remarkAgentRefs()(tree as never)
    const link = tree.children![0].children!.find((c) => c.type === 'link')
    expect(link?.url).toBe('#agentref:pr:2147')
    expect(link?.children![0].value).toBe('PR #2147')
  })

  it('never touches code blocks or inline code', () => {
    const tree = root(
      { type: 'code', value: '#3' },
      para({ type: 'inlineCode', value: '#4' }, text(' and #5')),
    )
    remarkAgentRefs()(tree as never)
    expect(tree.children![0]).toEqual({ type: 'code', value: '#3' })
    const inline = tree.children![1].children!
    expect(inline[0]).toEqual({ type: 'inlineCode', value: '#4' })
    // ...but the plain-text sibling still linkifies.
    expect(inline.some((c) => c.type === 'link' && c.url === '#agentref:ticket:5')).toBe(true)
  })

  it('never linkifies inside existing links', () => {
    const tree = root(
      para({ type: 'link', url: 'https://x.test', children: [text('#3')] }),
    )
    remarkAgentRefs()(tree as never)
    expect(tree.children![0].children![0].children![0]).toEqual({ type: 'text', value: '#3' })
  })

  it('leaves ref-free trees untouched', () => {
    const tree = root(para(text('nothing here')))
    remarkAgentRefs()(tree as never)
    expect(tree.children![0].children!).toEqual([{ type: 'text', value: 'nothing here' }])
  })
})
