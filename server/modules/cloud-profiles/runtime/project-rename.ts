/**
 * Another computer had already used the number of a Spec, or the id of a chain: the one here takes a free one, everywhere
 * it is named, unless it is under way. What people wrote is not touched.
 *
 * The new name is taken and what is being renamed is noted before anything moves. Every step can be done twice, and the
 * old folder is the last thing to go: if Specrails is closed half-way, both names can be read, and `finish` ends it the
 * next time anybody asks.
 */
import fs from 'fs'
import path from 'path'
import type { DbInstance } from '../../../db'
import { issueCreationStarted, renumberLocalId } from '../../../jira/jira-db'
import { deleteSpecChain, listSpecChains, readSpecChain, readSpecRecord, reserveSpecChain, specRecordDir, writeSpecChain, writeSpecRecord } from '../../specs/runtime/spec-record-store'
import { mutateStore, readStore, type Ticket } from '../../specs/runtime/ticket-store'
import { readTrash, trashPathFor, withTrash } from '../../specs/runtime/ticket-trash'
import { readSpecWorkspace } from '../../harness/runtime/spec-workspace'
import { SAMPLE_SETTING_KEY } from '../../onboarding/domain'
import type { LocalName } from '../domain/contract'
import { moveSpecHistory } from '../../specs/runtime/spec-history'

export interface Renaming { from: LocalName; to: LocalName }
export interface ProjectRenameDeps {
  project: () => { id: string }
  projectHome: string
  ticketStorePath: string
  db: DbInstance
  desktopDb: DbInstance
  stopChecks: (item: { spec: number } | { chain: string }) => void
}
type Refs = Array<{ kind?: string; id?: string; token?: string; detail?: string; scope?: { projectId?: string }; metadata?: Record<string, unknown> }>

export function createProjectRename({ project, projectHome, ticketStorePath, db, desktopDb, stopChecks }: ProjectRenameDeps) {
  const notes = path.join(projectHome, 'renaming.json')
  const numberOf = (name: LocalName): number | null => name.startsWith('spec/') ? Number(name.slice(5)) : null
  const cardOf = (id: number): Ticket | undefined => readStore(ticketStorePath).tickets[String(id)] ?? readTrash(trashPathFor(ticketStorePath)).items[String(id)]?.ticket
  const attachmentsOf = (id: number): string => path.join(projectHome, 'attachments', String(id))

  /** Whether nobody is working on it: it has not begun, or it is over. */
  function can(name: LocalName): boolean {
    const id = numberOf(name), idle = (spec: number): boolean => {
      const record = readSpecRecord(projectHome, spec)
      if (record?.state === 'closed' || record?.state === 'discarded') return true
      // A record that is there and cannot be read may be of a Spec that somebody has started.
      const untouched = record ? (record.state === 'intent' || record.state === 'saved') && !record.delivery : !fs.existsSync(path.join(specRecordDir(projectHome, spec), 'spec.json'))
      return untouched && !readSpecWorkspace(projectHome, spec)
    }
    if (id === null) { const chain = readSpecChain(projectHome, name.slice(6)); return (chain?.state === 'draft' || chain?.state === 'done') && chain.specs.every(idle) }
    return !!cardOf(id) && idle(id) && !issueCreationStarted(db, id)
  }
  const taken = (name: LocalName): boolean => { const id = numberOf(name); return id === null ? !!readSpecChain(projectHome, name.slice(6)) : !!cardOf(id) || fs.existsSync(specRecordDir(projectHome, id)) }

  function moveSpec(from: number, to: number): void {
    const moved = (id: number): number => id === from ? to : id
    const renumber = (ticket: Ticket): Ticket => ({ ...ticket, id: moved(ticket.id), ...(Array.isArray(ticket.prerequisites) ? { prerequisites: ticket.prerequisites.map(moved) } : {}), ...(ticket.parent_epic_id ? { parent_epic_id: moved(ticket.parent_epic_id) } : {}) })
    const before = specRecordDir(projectHome, from), record = readSpecRecord(projectHome, from)
    // Once its card has moved the folder has been copied, and somebody may have changed the copy.
    if (cardOf(from)) {
      if (fs.existsSync(before)) fs.cpSync(before, specRecordDir(projectHome, to), { recursive: true })
      if (record) writeSpecRecord(projectHome, { ...record, id: to })
    }
    withTrash(ticketStorePath, trash => {
      trash.items = Object.fromEntries(Object.entries(trash.items).map(([key, item]) => [String(moved(Number(key))), { ...item, ticket: renumber(item.ticket), orphaned_child_ids: item.orphaned_child_ids.map(moved) }]))
    })
    mutateStore(null, ticketStorePath, store => {
      store.tickets = Object.fromEntries(Object.entries(store.tickets).map(([key, ticket]) => [String(moved(Number(key))), renumber(ticket)]))
    })
    for (const chain of listSpecChains(projectHome)) {
      const { specs, cancelled } = chain
      if (specs.includes(from) || cancelled?.specs.includes(from)) writeSpecChain(projectHome, { ...chain, specs: specs.map(moved), ...(cancelled ? { cancelled: { ...cancelled, specs: cancelled.specs.map(moved) } } : {}) })
    }
    if (fs.existsSync(attachmentsOf(from)) && !fs.existsSync(attachmentsOf(to))) fs.renameSync(attachmentsOf(from), attachmentsOf(to))
    db.transaction(() => {
      renumberLocalId(db, from, to)
      db.prepare('UPDATE ai_invocations SET ticket_id = ? WHERE ticket_id = ? AND project_id = ?').run(to, from, project().id)
      db.prepare('UPDATE file_provenance SET ticket_id = ? WHERE ticket_id = ?').run(to, from)
      moveSpecHistory(db, from, to)
    })()
    desktopDb.transaction(() => {
      moveEvents('spec', String(from), String(to))
      moveSample(moved)
      moveReferences(from, to)
    })()
    fs.rmSync(before, { recursive: true, force: true })
  }
  function moveChain(from: string, to: string): void {
    const chain = readSpecChain(projectHome, from)
    if (chain && !readSpecChain(projectHome, to)) writeSpecChain(projectHome, { ...chain, id: to })
    moveEvents('chain', from, to)
    deleteSpecChain(projectHome, from)
  }

  /** The journal of what happened is made the first time somebody waits for something. */
  function moveEvents(kind: 'spec' | 'chain', from: string, to: string): void {
    if (desktopDb.prepare("SELECT 1 FROM sqlite_master WHERE type = 'table' AND name = 'events_journal'").get()) desktopDb.prepare('UPDATE events_journal SET ref_id = ? WHERE project_id = ? AND ref_kind = ? AND ref_id = ?').run(to, project().id, kind, from)
  }
  function moveSample(moved: (id: number) => number): void {
    const row = desktopDb.prepare('SELECT value FROM desktop_settings WHERE key = ?').get(SAMPLE_SETTING_KEY) as { value: string } | undefined
    let sample: { projectId?: string; specIds?: number[] } | undefined
    try { sample = JSON.parse(row?.value || 'null') as typeof sample } catch { return }
    if (sample?.projectId === project().id && Array.isArray(sample.specIds)) desktopDb.prepare('UPDATE desktop_settings SET value = ? WHERE key = ?').run(JSON.stringify({ ...sample, specIds: sample.specIds.map(moved) }), SAMPLE_SETTING_KEY)
  }
  /** The Specs a message names as its context: said already, or still waiting for its turn. What came from another computer (`remote_files`) means the number the cloud has, which is not the one that moves here. */
  function moveReferences(from: number, to: number): void {
    const renumbered = (refs: Refs): Refs => refs.map(ref => {
      if ((ref.kind !== 'spec' && ref.kind !== 'trace') || ref.scope?.projectId !== project().id || (ref.metadata?.ticketId ?? Number(ref.id)) !== from) return ref
      return { ...ref, ...(ref.id === String(from) ? { id: String(to) } : {}), ...(ref.token === `#${from}` ? { token: `#${to}` } : {}), ...(ref.metadata?.ticketId === from ? { metadata: { ...ref.metadata, ticketId: to } } : {}) }
    })
    const said = desktopDb.prepare('UPDATE agent_messages SET context_refs = ? WHERE id = ?')
    for (const { id, refs } of desktopDb.prepare('SELECT id, context_refs AS refs FROM agent_messages WHERE remote_files IS NULL AND instr(context_refs, ?) > 0').all(project().id) as Array<{ id: string; refs: string }>) {
      try { const next = JSON.stringify(renumbered(JSON.parse(refs) as Refs)); if (next !== refs) said.run(next, id) } catch { /* nothing in it can be read, so nothing names it */ }
    }
    const waiting = desktopDb.prepare('UPDATE agent_inputs SET options_json = ? WHERE id = ?')
    for (const { id, options } of desktopDb.prepare("SELECT id, options_json AS options FROM agent_inputs WHERE status = 'pending' AND instr(options_json, ?) > 0").all(project().id) as Array<{ id: string; options: string }>) {
      try { const value = JSON.parse(options) as { contextRefs?: Refs }; if (value.contextRefs) waiting.run(JSON.stringify({ ...value, contextRefs: renumbered(value.contextRefs) }), id) } catch { /* the same */ }
    }
  }

  /** Somebody has started it since it was left half-way: it keeps its name, and the copy that was being made of it goes. */
  function leaveIt({ from, to }: Renaming): boolean {
    const id = numberOf(from), copy = numberOf(to)
    if (!(id === null ? readSpecChain(projectHome, from.slice(6)) : cardOf(id)) || can(from)) return false
    if (copy === null) { if (['draft', 'done'].includes(readSpecChain(projectHome, to.slice(6))?.state ?? '')) deleteSpecChain(projectHome, to.slice(6)) }
    else if (!cardOf(copy)) fs.rmSync(specRecordDir(projectHome, copy), { recursive: true, force: true })
    return true
  }
  /** Ends what was left half-way, if anything was. */
  function finish(): Renaming | null {
    if (!fs.existsSync(notes)) return null
    let renaming: Renaming
    try { renaming = JSON.parse(fs.readFileSync(notes, 'utf8')) as Renaming } catch (error) {
      if (!(error instanceof SyntaxError)) throw error
      // A note that was not finished: nothing had moved yet.
      fs.rmSync(notes, { force: true })
      return null
    }
    const from = numberOf(renaming.from), left = leaveIt(renaming)
    if (!left) { if (from === null) moveChain(renaming.from.slice(6), renaming.to.slice(6)); else moveSpec(from, numberOf(renaming.to)!) }
    fs.rmSync(notes, { force: true })
    return left ? null : renaming
  }
  return {
    can,
    finish,
    rename(from: LocalName, to: LocalName): boolean {
      if (!can(from) || taken(to)) return false
      const id = numberOf(from)
      stopChecks(id === null ? { chain: from.slice(6) } : { spec: id })
      // The new name is taken before anything else: what the person creates if this is left half-way does not get it.
      if (id === null) reserveSpecChain(projectHome, to.slice(6)); else mutateStore(null, ticketStorePath, store => { store.next_id = Math.max(store.next_id || 1, numberOf(to)! + 1) })
      fs.writeFileSync(notes, JSON.stringify({ from, to }), { mode: 0o600 })
      return finish() !== null
    },
  }
}
