import { describe, expect, it } from 'vitest'
import { documentName, parseDocumentName, type Json, type SealedContent } from '../domain/contract'
import { readSealed, writeSealed } from './sealed'

const PROJECT = '3f0c6a52-0b6e-4a59-9d1c-0a5f3a6f9b10', MISSION = '7a1e2c44-5d60-4d53-8a61-2f3f0f7c1b22'
const mission = documentName(PROJECT, `mission/${MISSION}`), spec = documentName(PROJECT, 'spec/3')
const long = 'The oven has to know which loaves go first. '.repeat(1000)
const sealed = (name: string, content: Json): SealedContent => ({ v: 1, name, content } as unknown as SealedContent)

describe('what goes inside a record', () => {
  it('compresses a long mission and gives it back as it was', () => {
    const document = sealed(mission, { title: 'Ovens ñ 🥖', messages: [{ id: 'a', role: 'user', content: long, at: '2026-12-20 09:00:00' }] }), text = writeSealed(document)
    expect(text.length).toBeLessThan(JSON.stringify(document).length / 4)
    expect(readSealed(text)).toEqual(document)
  })
  it('is still a document with content for a Specrails that does not know missions', () => {
    expect((JSON.parse(writeSealed(sealed(mission, { messages: [long] }))) as SealedContent).content).toBeDefined()
  })
  it.each([['a short mission', mission, { title: 'Ovens' }], ['a deleted mission', mission, null], ['a long Spec', spec, { card: { description: long } }]])('leaves %s as it is', (_what, name, content) => {
    const document = sealed(name, content as Json)
    expect(writeSealed(document)).toBe(JSON.stringify(document))
    expect(readSealed(writeSealed(document))).toEqual(document)
  })
  it('does not take for compressed what is not a mission', () => {
    const document = sealed(spec, { gz: 'H4sIAAAA' })
    expect(readSealed(JSON.stringify(document))).toEqual(document)
  })
  it('throws when what is compressed is broken', () => {
    expect(() => readSealed(JSON.stringify(sealed(mission, { gz: 'bm90IGd6aXA=' })))).toThrow()
  })
})

describe('the names of the documents', () => {
  it('reads them back', () => {
    expect(parseDocumentName(mission)).toMatchObject({ kind: 'mission', key: MISSION, local: `mission/${MISSION}`, cloudProjectId: PROJECT })
    expect(parseDocumentName(documentName(PROJECT, `spend/${MISSION}/2026-12`))).toMatchObject({ kind: 'spend', key: `${MISSION}/2026-12` })
  })
  it.each(['mission/3', 'mission/../../etc', `spend/${MISSION}`, `spend/${MISSION}/2026-1`, `mission/${MISSION}/x`, 'spec/0', 'spec/1000000000', 'chain/K1000000'])('does not know %s', local => {
    expect(parseDocumentName(`project/${PROJECT}/${local}`)).toBeNull()
  })
})
