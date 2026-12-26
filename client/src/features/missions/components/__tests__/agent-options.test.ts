import { describe, expect, it } from 'vitest'
import { extractAgentOptions } from '../agent-options'

const BLOCK = '```options\n["CSV","PDF"]\n```'

describe('the choices that the agent offers', () => {
  it('are taken out of its text once they are whole', () => {
    expect(extractAgentOptions(`Which one?\n\n${BLOCK}`)).toEqual({ body: 'Which one?', options: ['CSV', 'PDF'] })
  })

  it('are never seen as text while they are being written', () => {
    const whole = `Which one?\n\n${BLOCK}`
    for (let length = whole.indexOf('```options') + '```options'.length; length < whole.length; length++) {
      expect(extractAgentOptions(whole.slice(0, length), true).body, whole.slice(0, length)).toBe('Which one?')
    }
    // What was only begun when the text ended is what it says.
    expect(extractAgentOptions('Which one?\n\n```options\n["CSV"').body).toBe('Which one?\n\n```options\n["CSV"')
  })

  it('leave alone a block that has ended and is not one, or that is only quoted', () => {
    const wrong = 'So:\n\n```options\nnot a list\n```\n\nand more'
    expect(extractAgentOptions(wrong, true)).toEqual({ body: wrong, options: null })
    const quoted = 'Write it like this:\n\n````options\n["a"'
    expect(extractAgentOptions(quoted, true)).toEqual({ body: quoted, options: null })
  })

  it('are read as fast however many spaces there are among them', () => {
    const began = performance.now()
    expect(extractAgentOptions(`Which one?\n\n\`\`\`options\n["CSV",${' '.repeat(2_000)}"PDF"]\n\`\`\` \n`)).toEqual({ body: 'Which one?', options: ['CSV', 'PDF'] })
    expect(performance.now() - began).toBeLessThan(500)
  })
})
