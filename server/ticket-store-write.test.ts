import { describe, it, expect, beforeEach, afterEach } from 'vitest'
import fs from 'fs'
import os from 'os'
import path from 'path'

import {
  mutateStore,
  readStore,
  type Ticket,
  type TicketStatus,
} from './modules/specs/runtime/ticket-store'

// ─── Helpers ──────────────────────────────────────────────────────────────────

function makeTicket(id: number, status: TicketStatus, extra: Partial<Ticket> = {}): Ticket {
  return {
    id,
    title: `Ticket ${id}`,
    description: '',
    status,
    priority: status === 'draft' ? null : 'medium',
    labels: [],
    assignee: null,
    prerequisites: [],
    metadata: {},
    origin_conversation_id: null,
    is_epic: false,
    parent_epic_id: null,
    execution_order: null,
    short_summary: null,
    created_at: '2026-01-01T00:00:00.000Z',
    updated_at: '2026-01-01T00:00:00.000Z',
    created_by: 'test',
    source: 'manual',
    ...extra,
  }
}

// ─── Atomic writeStore + needs_review round-trip ────────────────────────────────

describe('writeStore atomicity + needs_review persistence', () => {
  let dir: string
  let file: string

  beforeEach(() => {
    dir = fs.mkdtempSync(path.join(os.tmpdir(), 'ticket-store-write-'))
    file = path.join(dir, '.specrails', 'local-tickets.json')
  })

  afterEach(() => {
    fs.rmSync(dir, { recursive: true, force: true })
  })

  it('persists needs_review through a mutate → read round-trip', () => {
    mutateStore(null, file, (store) => {
      store.tickets['1'] = makeTicket(1, 'done', { needs_review: true })
    })
    const reloaded = readStore(file)
    expect(reloaded.tickets['1'].needs_review).toBe(true)
  })

  it('leaves no temp file behind after a write', () => {
    mutateStore(null, file, (store) => {
      store.tickets['1'] = makeTicket(1, 'todo')
    })
    expect(fs.existsSync(file)).toBe(true)
    expect(fs.existsSync(file + '.tmp')).toBe(false)
    // The persisted file is valid JSON (never half-written).
    const parsed = JSON.parse(fs.readFileSync(file, 'utf-8'))
    expect(parsed.tickets['1'].id).toBe(1)
  })

  it('bumps revision on each atomic write', () => {
    const s1 = mutateStore(null, file, (store) => { store.tickets['1'] = makeTicket(1, 'todo') })
    const s2 = mutateStore(null, file, (store) => { store.tickets['1'].status = 'done' })
    expect(s2.revision).toBe(s1.revision + 1)
    expect(readStore(file).revision).toBe(s2.revision)
  })
})
