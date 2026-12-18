import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import {
  createFileSlotStore,
  declaredClassNames,
  readAllLedgers,
  readClassDeclaration,
  removeClassDeclaration,
  slotPaths,
  syncProjectShims,
  writeClassDeclaration,
  type SlotPaths,
} from '../adapters/filesystem'
import { SHIM_MARKER } from '../shims'
import { slotLedgerFor } from '../domain'

let home: string
let paths: SlotPaths

beforeEach(() => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'slots-fs-'))
  paths = slotPaths({ home, env: {}, platform: 'darwin' })
})
afterEach(() => { fs.rmSync(home, { recursive: true, force: true }) })

const write = (file: string, value: unknown) => {
  fs.mkdirSync(path.dirname(file), { recursive: true })
  fs.writeFileSync(file, typeof value === 'string' ? value : JSON.stringify(value))
}

describe('paths', () => {
  it('follow the registry home, and SPECRAILS_SLOTS_ROOT moves the store', () => {
    expect(paths.root).toBe(path.join(home, '.specrails', 'execution-slots'))
    expect(paths.binDir).toBe(path.join(home, '.specrails', 'bin'))
    expect(slotPaths({ home, env: { SPECRAILS_SLOTS_ROOT: path.join(home, 'store') } }).root).toBe(path.join(home, 'store'))
  })
})

describe('reading Core\'s store (on-disk fixtures)', () => {
  it('reads holders, tickets and the declaration of a class', () => {
    const dir = path.join(paths.root, 'machine', 'heavy')
    write(path.join(dir, 'class.json'), { name: 'heavy', capacity: 2, scope: 'machine', maxWaitSec: 30 })
    write(path.join(dir, 'slot-0', 'owner.json'), { pid: 101, host: 'h', since: '2026-12-12T10:00:00.000Z', label: 'web · run 3', token: 'aa' })
    fs.mkdirSync(path.join(dir, 'slot-1'))
    write(path.join(dir, 'slot-2.reclaim-1-abcd', 'owner.json'), { pid: 1, host: 'h', since: 'x' })
    write(path.join(dir, 'queue', '000000000000001-0000000201-000001.json'), { pid: 201, host: 'h', since: 't1' })
    write(path.join(dir, 'queue', '.000000000000002.json.1.ab.tmp'), 'partial')
    write(path.join(dir, '.bell'), '1')
    const reading = createFileSlotStore(paths.root, { now: () => Date.now() }).readClass('machine', 'heavy')
    expect(reading.declaration).toEqual({ scope: 'machine', name: 'heavy', capacity: 2, maxWaitSec: 30 })
    expect(reading.slots.map(({ slot, owner }) => ({ slot, pid: owner?.pid ?? null }))).toEqual(expect.arrayContaining([{ slot: 0, pid: 101 }, { slot: 1, pid: null }]))
    expect(reading.slots).toHaveLength(2)
    expect(reading.tickets.map((ticket) => ticket.record?.pid)).toEqual([201])
  })

  it('reads a missing class as empty and an invalid declaration as undeclared', () => {
    const store = createFileSlotStore(paths.root)
    expect(store.readClass('machine', 'none')).toEqual({ declaration: null, slots: [], tickets: [] })
    for (const body of ['{', { name: 'other', capacity: 1, scope: 'machine' }, { name: 'bad', capacity: 0, scope: 'machine' }, { name: 'bad', capacity: 1, scope: 'web' }]) {
      write(path.join(paths.root, 'machine', 'bad', 'class.json'), body)
      expect(readClassDeclaration(paths.root, 'machine', 'bad')).toBeNull()
    }
  })
})

describe('class.json writer', () => {
  it('writes Core\'s shape once, lists and removes only declarations', () => {
    expect(writeClassDeclaration(paths.root, { scope: 'web', name: 'e2e', capacity: 1, maxWaitSec: 5 })).toBe(true)
    expect(writeClassDeclaration(paths.root, { scope: 'web', name: 'e2e', capacity: 1, maxWaitSec: 5 })).toBe(false)
    const file = path.join(paths.root, 'web', 'e2e', 'class.json')
    expect(JSON.parse(fs.readFileSync(file, 'utf8'))).toEqual({ name: 'e2e', capacity: 1, scope: 'web', maxWaitSec: 5 })
    if (process.platform !== 'win32') expect(fs.statSync(file).mode & 0o777).toBe(0o600)
    write(path.join(paths.root, 'web', 'e2e', 'slot-0', 'owner.json'), { pid: 1, host: 'h', since: 'x' })
    expect(declaredClassNames(paths.root, 'web')).toEqual(['e2e'])
    removeClassDeclaration(paths.root, 'web', 'e2e')
    expect(declaredClassNames(paths.root, 'web')).toEqual([])
    // Holders are Core's: they stay.
    expect(fs.existsSync(path.join(paths.root, 'web', 'e2e', 'slot-0', 'owner.json'))).toBe(true)
  })
})

describe('forced release', () => {
  const holder = (slot: number, owner: Record<string, unknown>) => write(path.join(paths.root, 'machine', 'heavy', `slot-${slot}`, 'owner.json'), owner)

  it('frees the slot the confirmed holder still holds and wakes the waiters', () => {
    holder(0, { pid: 4242, host: 'h', since: 'x', token: 't1' })
    const store = createFileSlotStore(paths.root)
    expect(store.forceRelease('machine/heavy', 0, 4242)).toBe('released')
    const dir = path.join(paths.root, 'machine', 'heavy')
    expect(fs.readdirSync(dir).filter((entry) => entry.startsWith('slot-'))).toEqual([])
    expect(fs.existsSync(path.join(dir, '.bell'))).toBe(true)
    expect(store.forceRelease('machine/heavy', 0, 4242)).toBe('not_found')
  })

  it('leaves a slot that changed hands', () => {
    holder(1, { pid: 7, host: 'h', since: 'x' })
    const store = createFileSlotStore(paths.root)
    expect(store.forceRelease('machine/heavy', 1, 8)).toBe('changed')
    expect(fs.existsSync(path.join(paths.root, 'machine', 'heavy', 'slot-1', 'owner.json'))).toBe(true)
    expect(store.forceRelease('../etc/heavy', 1, 7)).toBe('not_found')
  })
})

describe('project shims and ledger', () => {
  it('writes the ledger and shims, and removes only files that carry the shim marker', () => {
    const dir = path.join(paths.binDir, 'projects', 'web')
    const ledger = slotLedgerFor('web', [{ name: 'heavy', capacity: 1, scope: 'machine', commands: ['tool-a', 'tool-b'] }])
    syncProjectShims(paths, 'web', ledger, [
      { file: 'tool-a', content: `#!/bin/sh\n# ${SHIM_MARKER}: a\n` },
      { file: 'tool-b', content: `#!/bin/sh\n# ${SHIM_MARKER}: b\n` },
    ])
    write(path.join(dir, 'notes.txt'), 'the person\'s own file')
    expect(fs.readdirSync(dir).sort()).toEqual(['.slot-classes.json', 'notes.txt', 'tool-a', 'tool-b'])
    if (process.platform !== 'win32') expect(fs.statSync(path.join(dir, 'tool-a')).mode & 0o111).not.toBe(0)
    expect(readAllLedgers(paths)).toEqual([ledger])

    syncProjectShims(paths, 'web', ledger, [{ file: 'tool-a', content: `#!/bin/sh\n# ${SHIM_MARKER}: a\n` }])
    expect(fs.readdirSync(dir).sort()).toEqual(['.slot-classes.json', 'notes.txt', 'tool-a'])

    syncProjectShims(paths, 'web', null, [])
    expect(fs.readdirSync(dir)).toEqual(['notes.txt'])
    expect(readAllLedgers(paths)).toEqual([])
    fs.rmSync(path.join(dir, 'notes.txt'))
    syncProjectShims(paths, 'web', null, [])
    expect(fs.existsSync(dir)).toBe(false)
  })
})
