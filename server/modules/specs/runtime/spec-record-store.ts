/**
 * Where Specs live on disk: one folder per Spec under the project's own home
 * (`~/.specrails/projects/<slug>/specs/<id>/`), never inside the repository.
 * `spec.json` is the record; `spec.md` is the same Spec as a readable document,
 * written again on every change; `evidence/` holds what proofs captured.
 *
 * The board's cards stay where they are (the ticket store). A card with no record
 * is a Spec from before criteria existed: it is read as an Intent to complete.
 */
import fs from 'fs'
import path from 'path'
import { randomUUID } from 'crypto'
import { DEFAULT_SPEC_RULES, SPEC_RECORD_SCHEMA_VERSION, SPEC_RULE_NAMES, effectiveRules, validateRule, type SpecQuestion, type SpecRecord, type SpecRuleOverrides, type SpecRules } from '../domain/spec-record'
import { questionsToKeep, withKeptQuestions, withReaderQuestions } from '../domain/intent-card'
import { renderSpecMarkdown } from '../domain/spec-markdown'
import type { SpecChain } from '../domain/spec-chain'

const RECORD_FILE = 'spec.json', DOCUMENT_FILE = 'spec.md', ARRIVAL_FILE = 'arrived.json', RULES_FILE = 'spec-rules.json'

function specRecordsRoot(projectHome: string): string { return path.join(projectHome, 'specs') }
export function specRecordDir(projectHome: string, id: number): string {
  if (!Number.isSafeInteger(id) || id < 0) throw new Error('Invalid spec id')
  return path.join(specRecordsRoot(projectHome), String(id))
}
/** Where verification keeps its receipts and scratch files for a Spec. Outside every repository by construction. */
export function specVerificationDir(projectHome: string, id: number): string {
  const directory = path.join(specRecordDir(projectHome, id), 'verification')
  fs.mkdirSync(directory, { recursive: true, mode: 0o700 })
  return directory
}

/** Writes a file of the project's own home whole or not at all, for its owner only. */
export function writeAtomic(file: string, text: string): void {
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const temp = `${file}.${randomUUID()}.tmp`
  try { fs.writeFileSync(temp, text, { flag: 'wx', mode: 0o600 }); fs.renameSync(temp, file) }
  finally { fs.rmSync(temp, { force: true }) }
}
function readJson(file: string): unknown {
  try { return JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return undefined }
}

/** The project's own rules: the defaults, with what the person changed for the whole project. */
export function readProjectSpecRuleOverrides(projectHome: string): SpecRuleOverrides {
  const value = readJson(path.join(projectHome, RULES_FILE))
  if (!value || typeof value !== 'object' || Array.isArray(value)) return {}
  const overrides: Record<string, unknown> = {}
  for (const name of SPEC_RULE_NAMES) {
    const candidate = (value as Record<string, unknown>)[name]
    if (candidate === undefined) continue
    try { validateRule(name, candidate); overrides[name] = candidate } catch { /* an entry that is no longer valid is ignored */ }
  }
  return overrides as SpecRuleOverrides
}
export function readProjectSpecRules(projectHome: string): SpecRules { return effectiveRules(DEFAULT_SPEC_RULES, readProjectSpecRuleOverrides(projectHome)) }
/** Changes one of the project's rules (`undefined` goes back to the built-in default). */
export function writeProjectSpecRule(projectHome: string, rule: string, value: unknown): SpecRules {
  if (value !== undefined) validateRule(rule, value)
  else if (!SPEC_RULE_NAMES.includes(rule as (typeof SPEC_RULE_NAMES)[number])) throw new Error(`There is no rule "${rule}"`)
  const overrides: Record<string, unknown> = { ...readProjectSpecRuleOverrides(projectHome) }
  if (value === undefined) delete overrides[rule]
  else overrides[rule] = value
  writeAtomic(path.join(projectHome, RULES_FILE), JSON.stringify(overrides, null, 2) + '\n')
  return readProjectSpecRules(projectHome)
}

function isRecord(value: unknown): value is StoredRecord {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const record = value as Partial<StoredRecord>
  return record.schemaVersion === SPEC_RECORD_SCHEMA_VERSION && Number.isSafeInteger(record.id) && typeof record.state === 'string' && Array.isArray(record.criteria) && Array.isArray(record.decisions)
    && Array.isArray(record.amendments) && Array.isArray(record.proofs) && Array.isArray(record.findings) && Array.isArray(record.reviews) && Array.isArray(record.marks) && !!record.counters && typeof record.counters === 'object'
}

/** A record as it is written, and as it travels between computers. `keptQuestions`: what an earlier version would not write again of its questions. */
export type StoredRecord = SpecRecord & { keptQuestions?: SpecQuestion[] }
/** What a record says, whichever version wrote it last. */
const asWritten = ({ keptQuestions, ...record }: StoredRecord): SpecRecord => withReaderQuestions(withKeptQuestions(record, Array.isArray(keptQuestions) ? keptQuestions : []))

export function readSpecRecord(projectHome: string, id: number): SpecRecord | undefined {
  const value = readJson(path.join(specRecordDir(projectHome, id), RECORD_FILE))
  return isRecord(value) && value.id === id ? asWritten(value) : undefined
}
export function writeSpecRecord(projectHome: string, record: SpecRecord): SpecRecord {
  const keptQuestions = questionsToKeep(record)
  writeStoredRecord(projectHome, { ...record, ...(keptQuestions.length ? { keptQuestions } : {}) })
  return record
}
/** The same as another computer has it, to the letter. */
export function writeStoredRecord(projectHome: string, record: StoredRecord): void {
  const directory = specRecordDir(projectHome, record.id)
  writeAtomic(path.join(directory, RECORD_FILE), JSON.stringify(record, null, 2) + '\n')
  writeAtomic(path.join(directory, DOCUMENT_FILE), renderSpecMarkdown(asWritten(record), readProjectSpecRules(projectHome)))
}
/** Another computer wrote this Spec's record here: what the person had said on this one before then was not about what it says now. */
export function noteArrival(projectHome: string, id: number, at: string): void { writeAtomic(path.join(specRecordDir(projectHome, id), ARRIVAL_FILE), JSON.stringify({ at }) + '\n') }
export function arrivalOf(projectHome: string, id: number): string | undefined {
  const value = readJson(path.join(specRecordDir(projectHome, id), ARRIVAL_FILE)) as { at?: unknown } | null | undefined
  return typeof value?.at === 'string' ? value.at : undefined
}
export function listSpecRecords(projectHome: string): SpecRecord[] {
  let entries: string[]
  try { entries = fs.readdirSync(specRecordsRoot(projectHome)) } catch { return [] }
  return entries.filter(entry => /^\d+$/.test(entry)).map(entry => readSpecRecord(projectHome, Number(entry))).filter((record): record is SpecRecord => !!record).sort((a, b) => a.id - b.id)
}
/** The readable document of a Spec, or undefined when it has no record. */
export function readSpecDocument(projectHome: string, id: number): string | undefined {
  try { return fs.readFileSync(path.join(specRecordDir(projectHome, id), DOCUMENT_FILE), 'utf8') } catch { return undefined }
}

// ── Chains: several Specs built one after another ──────────────────────────────────────────
// One file per chain under `<home>/chains/`, named by its id (K1, K2…). The Specs stay
// where they are: a chain only names them, in order.

const CHAIN_ID = /^K[1-9]\d{0,5}$/
function specChainsRoot(projectHome: string): string { return path.join(projectHome, 'chains') }
function chainFile(projectHome: string, id: string): string {
  if (!CHAIN_ID.test(id)) throw new Error('Invalid chain id')
  return path.join(specChainsRoot(projectHome), `${id}.json`)
}
function isChain(value: unknown): value is SpecChain {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false
  const chain = value as Partial<SpecChain>
  return typeof chain.id === 'string' && CHAIN_ID.test(chain.id) && typeof chain.name === 'string' && Array.isArray(chain.specs) && chain.specs.every(id => Number.isSafeInteger(id) && id > 0)
    && (chain.state === 'draft' || chain.state === 'running' || chain.state === 'held' || chain.state === 'done') && typeof chain.createdAt === 'string' && typeof chain.updatedAt === 'string'
}
export function readSpecChain(projectHome: string, id: string): SpecChain | undefined {
  if (!CHAIN_ID.test(id)) return undefined
  const value = readJson(chainFile(projectHome, id))
  return isChain(value) && value.id === id ? value : undefined
}
export function writeSpecChain(projectHome: string, chain: SpecChain): SpecChain {
  writeAtomic(chainFile(projectHome, chain.id), JSON.stringify(chain, null, 2) + '\n')
  return chain
}
/** Every chain of the project, in the order they were created. */
export function listSpecChains(projectHome: string): SpecChain[] {
  let entries: string[]
  try { entries = fs.readdirSync(specChainsRoot(projectHome)) } catch { return [] }
  return entries.filter(entry => entry.endsWith('.json')).map(entry => readSpecChain(projectHome, entry.slice(0, -5))).filter((chain): chain is SpecChain => !!chain)
    .sort((a, b) => Number(a.id.slice(1)) - Number(b.id.slice(1)))
}
/** Forgets a chain. Its Specs are untouched. */
export function deleteSpecChain(projectHome: string, id: string): void { fs.rmSync(chainFile(projectHome, id), { force: true }) }
const reservedFile = (projectHome: string): string => path.join(specChainsRoot(projectHome), 'reserved')
/** The highest chain that was ever here, or that another computer of the person gave: 0 when nobody has noted any. */
export function reservedSpecChain(projectHome: string): number {
  try { return Number(fs.readFileSync(reservedFile(projectHome), 'utf8')) || 0 } catch { return 0 }
}
/** Its id is not given again, even when the chain is gone: another computer may still know it by that name. */
export function reserveSpecChain(projectHome: string, id: string): void {
  const number = Number(id.slice(1))
  if (number > reservedSpecChain(projectHome)) writeAtomic(reservedFile(projectHome), String(number))
}
/** The id a new chain gets: one more than any that is still there or was reserved. */
export function nextSpecChainId(projectHome: string): string {
  return `K${listSpecChains(projectHome).reduce((highest, chain) => Math.max(highest, Number(chain.id.slice(1))), reservedSpecChain(projectHome)) + 1}`
}
