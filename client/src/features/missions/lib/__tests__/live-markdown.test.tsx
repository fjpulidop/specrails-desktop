import { describe, expect, it } from 'vitest'
import { renderToStaticMarkup } from 'react-dom/server'
import ReactMarkdown from 'react-markdown'
import remarkGfm from 'remark-gfm'
import { paintable } from '../live-markdown'
import cases from './written-text-cases.json'

const HARD = `# What changed

The checkout has **three *new* checks** and a [guide](https://example.com/a_b_c) for \`pay()\`; 2 * 3 * 4 stays, and so do snake_case_names and [1, 2].

- [ ] one **bold item** with \`code **not bold**\`
- [1. Start](#1-start "The *first* step"), **[Go](https://example.com/Go_(game)#rules) and [\`pay.ts\`](/repo/src/pay.ts)**, item[2](the second one)
- [x] two ~~old~~
  1. nested __strong__
  2. \`\`a \` tick\`\`

| Step | Time |
| --- | ---: |
| **Read** | 4 s |
| \`run\` | 12 s |

> quoted *words*

\`\`\`ts
const a = \`\${x}\` // **no**
\`\`\`

---

最後に、**注文**の画面を直しました。支払いは*三つ*の手順です。

42`

/** The words that a person sees, one after another. */
function wordsOf(markdown: string): string {
  const html = renderToStaticMarkup(<ReactMarkdown remarkPlugins={[remarkGfm]}>{markdown}</ReactMarkdown>)
  // Code grows by itself in its own frame: where it is counts, not how much of it there is.
  return html
    .replace(/<pre[\s\S]*?<\/pre>/g, ' [code] ')
    .replace(/<code>([\s\S]*?)<\/code>/g, (_all, inside: string) => inside.replace(/[*_`|#]/g, '·'))
    .replace(/<(?:\/?(?:p|li|ul|ol|h\d|table|thead|tbody|tr|td|th|blockquote)|br|hr)\b[^>]*>/g, ' ')
    .replace(/<[^>]+>/g, '')
    .replace(/\s+/g, ' ')
    .trim()
}

describe('markdown that is still being written', () => {
  it('holds back a mark whose meaning is not known yet and closes one that is open', () => {
    for (const { text, painted } of cases.paintable) expect(paintable(text), JSON.stringify(text)).toBe(painted)
  })

  it('never shows a raw mark, nor a word that has to be taken back when the rest arrives', () => {
    const finished = wordsOf(HARD)
    const wrong: string[] = []
    let before = ''
    for (let end = 1; end < HARD.length; end++) {
      const painted = paintable(HARD.slice(0, end))
      if (painted === before) continue
      before = painted
      const seen = wordsOf(painted)
      if (!finished.startsWith(seen.replace(/ ?\[code\]$/, ''))) wrong.push(`${JSON.stringify(HARD.slice(Math.max(0, end - 20), end))} is seen as ${JSON.stringify(seen.slice(-30))}`)
    }
    expect(wrong).toEqual([])
  })

  it('takes no longer because of how many spaces there are in it', () => {
    const some = ' '.repeat(2_000)
    const many = ' '.repeat(40_000)
    const slow = [`${some}x`, `> ${some}x`, `- ${many}x`, `\`${many}x`, `| a |\n${many}x\nx`, `| a |\n-${many}x\nx`].filter((text) => {
      const began = performance.now()
      paintable(text)
      return performance.now() - began > 500
    })
    expect(slow.map((text) => JSON.stringify(text.replace(/ {9,}/, ' … ')))).toEqual([])
  })
})
