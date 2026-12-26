import { describe, expect, it } from 'vitest'
import { translator } from './lang'
import { holdsMerge, mergeWords } from './merge-words'

const pr = (state: string) => ({ url: 'https://github.com/acme/app/pull/28', state, base: 'main' }), branch = (state: string, files: string[] = []) => ({ branch: 'feat/7-export', state, base: 'main', files })
const es = translator('es'), en = translator('en')

describe('a merge in words', () => {
  it('says what goes in and where, and that it is in', () => {
    expect(mergeWords(es, { state: 'ready', pullRequests: [], branches: [branch('ready')] })).toBe('feat/7-export se puede fusionar en main')
    // What is already in is not what goes in now.
    expect(mergeWords(en, { state: 'ready', pullRequests: [pr('ready')], branches: [branch('merged')] })).toBe('https://github.com/acme/app/pull/28 can be merged into main')
    expect(mergeWords(en, { state: 'merged', pullRequests: [pr('merged')], branches: [branch('merged')] })).toBe('https://github.com/acme/app/pull/28, feat/7-export merged into main')
  })

  it('says what holds it back as the window does, of a pull request or of a branch of this computer', () => {
    expect(mergeWords(es, { state: 'waiting', reason: 'checks-failing', pullRequests: [pr('checks-failing')] })).toBe('https://github.com/acme/app/pull/28 todavía no se puede fusionar: alguna de sus comprobaciones falla')
    expect(mergeWords(en, { state: 'waiting', reason: 'conflict', pullRequests: [pr('conflict')] })).toMatch(/: it conflicts with main$/)
    expect(mergeWords(en, { state: 'waiting', reason: 'conflict', pullRequests: [], branches: [branch('conflict', ['a.ts', 'b.ts'])] })).toMatch(/^feat\/7-export cannot be merged yet: it conflicts with main in a\.ts, b\.ts$/)
    expect(mergeWords(translator('fr'), { state: 'waiting', reason: 'behind', pullRequests: [pr('behind')] })).toMatch(/ : le dépôt /)
    expect(mergeWords(translator('zh'), { state: 'waiting', reason: 'checks-failing', pullRequests: [pr('checks-failing')] })).toMatch(/合并：有一项检查失败$/)
    // A name keeps its letters.
    expect(holdsMerge(en, { state: 'waiting', reason: 'checking', pullRequests: [pr('checking')] })).toMatch(/^GitHub is still/)
  })

  it('says why there is nothing to merge', () => {
    for (const [reason, words] of [['not-delivered', 'it has not been delivered yet'], ['in-chain', 'it is merged with its chain'], ['chain-not-done', 'the chain has not finished yet'], ['no-pull-request', 'it has no pull request']]) expect(mergeWords(en, { state: 'none', reason, pullRequests: [] })).toBe(words)
  })
})
