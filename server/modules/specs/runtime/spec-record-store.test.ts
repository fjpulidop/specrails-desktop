import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { DEFAULT_SPEC_RULES, SpecRecordError, newIntent, proposeIntent } from '../domain/spec-record'
import { listSpecRecords, readProjectSpecRules, readSpecDocument, readSpecRecord, specRecordDir, specVerificationDir, writeProjectSpecRule, writeSpecRecord } from './spec-record-store'

const homes: string[] = []
afterEach(() => { for (const home of homes.splice(0)) fs.rmSync(home, { recursive: true, force: true }) })
function projectHome(): string { const home = fs.mkdtempSync(path.join(os.tmpdir(), 'spec-records-')); homes.push(home); return home }
const NOW = '2026-12-18T10:00:00.000Z'

describe('the Spec store', () => {
  it('keeps each Spec in its own folder, as a record and as a readable document', () => {
    const home = projectHome()
    const record = proposeIntent(newIntent(3, NOW), { title: 'Export', problem: 'P', outcome: 'O', criteria: [{ text: 'A button exists.' }] }, 'person', NOW)
    writeSpecRecord(home, record)
    expect(readSpecRecord(home, 3)).toEqual(record)
    expect(fs.readdirSync(specRecordDir(home, 3)).sort()).toEqual(['spec.json', 'spec.md'])
    expect(readSpecDocument(home, 3)).toContain('- **C1** A button exists.')
    expect(readSpecRecord(home, 4)).toBeUndefined()
    writeSpecRecord(home, newIntent(11, NOW, { title: 'Later' }))
    expect(listSpecRecords(home).map(item => item.id)).toEqual([3, 11])
    expect(specVerificationDir(home, 3)).toBe(path.join(specRecordDir(home, 3), 'verification'))
    expect(listSpecRecords(home).map(item => item.id)).toEqual([3, 11])
  })

  it('reads the question an earlier version had for the person as a question of the Intent, and writes nothing by reading it', () => {
    const home = projectHome(), record = proposeIntent(newIntent(4, NOW), { title: 'Refused cards', problem: 'P', outcome: 'O', criteria: [{ text: 'It says that the card was refused.' }] }, 'person', NOW)
    writeSpecRecord(home, { ...record, marks: [{ id: 'M1', about: 'question', text: 'Who pays when a card is refused?', state: 'open', at: NOW }] })
    const file = path.join(specRecordDir(home, 4), 'spec.json'), written = fs.readFileSync(file, 'utf8')
    for (const read of [readSpecRecord(home, 4)!, listSpecRecords(home)[0]]) expect(read).toMatchObject({ openQuestions: [{ question: 'Who pays when a card is refused?' }], marks: [{ id: 'M1', state: 'resolved' }] })
    expect(fs.readFileSync(file, 'utf8')).toBe(written)
  })

  it('ignores a file that is not a record', () => {
    const home = projectHome()
    fs.mkdirSync(specRecordDir(home, 5), { recursive: true })
    fs.writeFileSync(path.join(specRecordDir(home, 5), 'spec.json'), '{"schemaVersion":99}')
    expect(readSpecRecord(home, 5)).toBeUndefined()
    expect(listSpecRecords(home)).toEqual([])
  })

  it('holds the project’s own rules and falls back to the built-in ones', () => {
    const home = projectHome()
    expect(readProjectSpecRules(home)).toEqual(DEFAULT_SPEC_RULES)
    expect(writeProjectSpecRule(home, 'budget', { minutes: 120, spendUsd: 15 }).budget).toEqual({ minutes: 120, spendUsd: 15 })
    expect(readProjectSpecRules(home)).toMatchObject({ budget: { minutes: 120, spendUsd: 15 }, keepTheBar: true })
    expect(() => writeProjectSpecRule(home, 'budget', { minutes: 0, spendUsd: null })).toThrow(SpecRecordError)
    expect(writeProjectSpecRule(home, 'budget', undefined).budget).toEqual(DEFAULT_SPEC_RULES.budget)
    // A Spec's document names the project rule it inherits.
    writeProjectSpecRule(home, 'noProgress', { warnAt: 2, stopAt: 4 })
    fs.writeFileSync(path.join(home, 'spec-rules.json'), JSON.stringify({ noProgress: { warnAt: 2, stopAt: 4 }, budget: 'nonsense' }))
    expect(readProjectSpecRules(home)).toMatchObject({ noProgress: { warnAt: 2, stopAt: 4 }, budget: DEFAULT_SPEC_RULES.budget })
  })
})
