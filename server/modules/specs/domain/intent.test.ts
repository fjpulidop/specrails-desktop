import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import { describe, expect, it } from 'vitest'
import { INTENT_LIST_MAX_ITEMS, INTENT_TEXT_MAX_CHARS, normalizeSpecIntent, validateSpecIntent, type SpecIntent } from './intent'

const INTENT: SpecIntent = {
  problem: 'New users abandon setup because it asks for an API key before showing anything.',
  outcome: 'A new user sees a working project before any credential is requested.',
  hypothesis: 'We believe a credential-free first run will raise setup completion; we will know when completion passes 70%.',
  successSignals: ['A new user finishes setup in under 2 minutes', 'Setup completion above 70%'],
  affects: ['First-run users', 'The onboarding wizard'],
  constraints: ['No new runtime dependency', 'Works offline'],
  openQuestions: [{ question: 'Does the sample need network access?' }, { question: 'Which locale is the default?', answer: 'The OS locale.' }],
}

describe('validateSpecIntent', () => {
  it('accepts and normalizes a valid intent', () => {
    const result = validateSpecIntent({ ...INTENT, successSignals: ['- A new user finishes setup in under 2 minutes', 'A new user finishes setup in under 2 minutes', '  '] })
    expect(result).toEqual({ ok: true, intent: { ...INTENT, successSignals: ['A new user finishes setup in under 2 minutes'] } })
  })

  it('names the missing section', () => {
    expect(validateSpecIntent({ ...INTENT, problem: '  ' })).toEqual({ ok: false, error: 'intent.problem is required' })
    expect(validateSpecIntent({ ...INTENT, outcome: undefined })).toEqual({ ok: false, error: 'intent.outcome is required' })
    expect(validateSpecIntent({ ...INTENT, constraints: 'none' })).toEqual({ ok: false, error: 'intent.constraints must be an array' })
    expect(validateSpecIntent('text')).toEqual({ ok: false, error: 'intent must be an object' })
  })

  it('clears with null', () => {
    expect(validateSpecIntent(null)).toEqual({ ok: true, intent: null })
  })

  it('bounds oversized input instead of failing', () => {
    const intent = normalizeSpecIntent({ ...INTENT, problem: 'é'.repeat(INTENT_TEXT_MAX_CHARS + 50), affects: Array.from({ length: 40 }, (_, i) => `item ${i}`) })!
    expect(Array.from(intent.problem)).toHaveLength(INTENT_TEXT_MAX_CHARS)
    expect(intent.affects).toHaveLength(INTENT_LIST_MAX_ITEMS)
  })

  it('accepts open questions as strings and drops empty or duplicate ones', () => {
    expect(normalizeSpecIntent({ ...INTENT, openQuestions: ['Why?', { question: 'Why?' }, { answer: 'orphan' }, ''] })!.openQuestions).toEqual([{ question: 'Why?' }])
  })
})

describe('client copy', () => {
  it('client/src/features/specs/lib/spec-intent.ts is byte-identical', () => {
    const server = readFileSync(join(__dirname, 'intent.ts'), 'utf8')
    const client = readFileSync(join(__dirname, '../../../../client/src/features/specs/lib/spec-intent.ts'), 'utf8')
    expect(client).toBe(server)
  })
})

