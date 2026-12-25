import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { describe, expect, it } from 'vitest'
import { isReadWhole, rehypeSteadyText, splitStreamedMarkdown } from '../stream-markdown-blocks'

const para = (i: number) => `Paragraph ${i}: ${'lorem ipsum dolor sit amet '.repeat(12)}\n\n`

describe('splitStreamedMarkdown', () => {
  it('leaves short streams whole', () => {
    expect(splitStreamedMarkdown('hello\n\nworld')).toEqual({ stable: [], tail: 'hello\n\nworld' })
  })

  it('reassembles to the exact input and keeps earlier chunks unchanged as the stream grows', () => {
    let text = ''
    let previous: string[] = []
    for (let i = 0; i < 40; i++) {
      text += para(i)
      const { stable, tail } = splitStreamedMarkdown(text)
      expect([...stable, tail].join('')).toBe(text)
      expect(stable.slice(0, previous.length)).toEqual(previous) // append-only prefix
      previous = stable
    }
    expect(previous.length).toBeGreaterThan(3)
  })

  it('never splits inside a fenced code block, even across blank lines', () => {
    const code = `\`\`\`ts\n${'const a = 1\n\nconst b = 2\n\n'.repeat(120)}\`\`\`\n\n`
    const text = `${para(0)}${para(1)}${code}${para(2)}${para(3)}`
    const { stable, tail } = splitStreamedMarkdown(text)
    for (const chunk of stable) expect((chunk.match(/^```/gm) ?? []).length % 2).toBe(0)
    expect([...stable, tail].join('')).toBe(text)
  })

  it('keeps a quote and a table in one piece', () => {
    for (const block of ['> said so\n>\n> and so\n'.repeat(90), `| a | b |\n| - | - |\n${'| 1 | 2 |\n'.repeat(200)}`]) {
      const { stable, tail } = splitStreamedMarkdown(`${para(0)}${para(1)}${block}\n${para(2)}`)
      expect([...stable, tail].filter((chunk) => /^(?:> said|\| 1)/m.test(chunk))).toHaveLength(1)
    }
  })

  const item = (mark: string, i: number) => `${mark} **Step ${i}**: ${'lorem ipsum dolor sit amet '.repeat(6)}`
  const items = (markOf: (i: number) => string, between = '\n', count = 40) => Array.from({ length: count }, (_, i) => item(markOf(i), i)).join(between)
  const numbered = (i: number) => `${i + 1}.`

  it('ends a chunk also between two items, so a long list is not read whole again for each word', () => {
    for (const list of [items(() => '-'), items(() => '*', '\n\n'), `The steps:\n${items(numbered)}`]) {
      let before: string[] = []
      for (let end = 1; end <= list.length; end += 11) {
        const { stable, tail } = splitStreamedMarkdown(list.slice(0, end))
        expect([...stable, tail].join('')).toBe(list.slice(0, end))
        expect(stable.slice(0, before.length)).toEqual(before)
        expect(tail.length).toBeLessThan(1_600)
        before = stable
      }
      expect(before.length).toBeGreaterThan(3)
    }
  })

  /** Two lists that touch are seen as one; an item with a paragraph of its own looks as one without it. */
  const seen = (text: string): string => renderToStaticMarkup(createElement(ReactMarkdown, { remarkPlugins: [remarkGfm] }, text)).replace(/\n(?=<)/g, '').replace(/(<li[^>]*>)<p>([^]*?)<\/p>/g, '$1$2')
  const joined = (parts: string[]): string => parts.map(seen).join('').replace(/<\/ul><ul>|<\/ol><ol(?: start="\d+")?>/g, '')
  it.each([
    ['a tight list', items(() => '-')],
    ['a list with room between', items(() => '-', '\n\n')],
    ['a numbered list', items(numbered)],
    ['a numbered list right under its words', `The steps:\n${items(numbered)}\n\nThat is all.`],
    ['items with items', items((i) => (i % 3 ? '  -' : '-'))],
    ['items with paragraphs and code', items(numbered, '\n\n   And then:\n\n   ```sh\n   npm test\n\n   - not an item\n   ```\n\n')],
    ['a list after another', `${items(() => '-')}\n\n${items(numbered)}\n${items(() => '-')}`],
    ['lines that go on without a mark', items(() => '-', '\nand this goes on\n')],
    ['a rule between items', items(() => '*', '\n* * *\n')],
    ['numbers that are words of a paragraph', `${items(numbered)}\n\nIn all\n41. That was the year\n\n${items((i) => `${i + 41}.`)}\n\n   In all\n81. That was the year`],
    ['marks inside HTML', `${para(0)}${para(1)}<details>\n${items(() => '-')}\n</details>\n\n${para(2)}`],
  ])('reads %s as if it was whole', (_name, text) => {
    const { stable, tail } = splitStreamedMarkdown(text)
    expect(stable.length).toBeGreaterThan(0)
    expect(joined([...stable, tail])).toBe(joined([text]))
  })

  it('does not cut a list whose numbers are not the ones that are seen, for the ones after would change', () => {
    expect(splitStreamedMarkdown(items(() => '1.')).stable).toEqual([])
    const { stable } = splitStreamedMarkdown(items((i) => `${i + 5}.`))
    let next = 5
    for (const chunk of stable) {
      expect(seen(chunk)).toContain(`<ol start="${next}">`)
      next += chunk.match(/^\d+\./gm)!.length
    }
    expect(stable.length).toBeGreaterThan(3)
  })

  it('puts a paragraph in its own chunk from its first letter on, so it never changes place', () => {
    const before = `${para(0)}${para(1)}${para(2)}${para(3)}`
    const chunkOf = (line: string) => {
      const { stable, tail } = splitStreamedMarkdown(before + line)
      return { index: stable.length, tail }
    }
    const { index } = chunkOf('S')
    for (const line of ['Str', 'Streaming now', 'Streaming now\n\nMore']) expect(chunkOf(line)).toEqual({ index, tail: line })
  })

  it('does not begin a chunk with what can still be something else, nor with a table, a quote or a link definition', () => {
    const before = `${para(0)}${para(1)}${para(2)}${para(3)}`
    const { stable } = splitStreamedMarkdown(before)
    for (const line of ['-', '- ', '- -', '* *', '1', '1.', '2026 was', '> said', '| a | b |', '[1]: https://example.com', '  more', '**', '`', '<div>', '===']) expect(splitStreamedMarkdown(before + line).stable, line).toEqual(stable)
  })

  it('a 4-backtick fence is not closed by a 3-backtick line inside it', () => {
    const inner = '```ts\nconst x = 1\n```\n\n\nstill inside the outer fence\n\n'
    const outer = `\`\`\`\`md\n${inner.repeat(40)}\`\`\`\`\n\n`
    const text = `${para(0)}${para(1)}${outer}${para(2)}${para(3)}`
    const { stable, tail } = splitStreamedMarkdown(text)
    expect([...stable, tail].join('')).toBe(text)
    // No chunk may start or end inside the 4-backtick fence.
    for (const chunk of [...stable, tail]) expect((chunk.match(/^`{4}/gm) ?? []).length % 2).toBe(0)
  })
})

describe('isReadWhole', () => {
  it('is so when one part gives its meaning to another', () => {
    expect(isReadWhole('See [the notes][1].\n\n[1]: https://example.com')).toBe(true)
    expect(isReadWhole('See [the notes](https://example.com).\n\n- [x] done')).toBe(false)
  })
})

describe('rehypeSteadyText', () => {
  const runsOf = (text: string): string[] => {
    const tree = { type: 'root', children: [{ type: 'element', children: [{ type: 'text', value: text }] }] }
    rehypeSteadyText()(tree)
    return tree.children[0].children.map(({ value }) => value)
  }

  it('changes only the last run of a text that grows', () => {
    const texts = [`${'The agent explains what it changed and why. '.repeat(12)}`, '猫が庭で寝ています。'.repeat(40), `https://example.com/${'a'.repeat(400)} 👩‍👩‍👧 done`]
    for (const text of texts) {
      let before: string[] = []
      for (let end = 1; end <= text.length; end += 7) {
        const runs = runsOf(text.slice(0, end))
        expect(runs.join('')).toBe(text.slice(0, end))
        expect(runs.slice(0, Math.max(0, before.length - 1))).toEqual(before.slice(0, -1))
        before = runs
      }
      expect(before.length).toBeGreaterThan(3)
    }
  })

  it('leaves what is not text as it is', () => {
    const tree = { type: 'root', children: [{ type: 'element', tagName: 'br', children: [] }] }
    rehypeSteadyText()(tree)
    expect(tree).toEqual({ type: 'root', children: [{ type: 'element', tagName: 'br', children: [] }] })
  })
})
