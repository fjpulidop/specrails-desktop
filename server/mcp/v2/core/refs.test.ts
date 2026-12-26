import { describe, expect, it } from 'vitest'
import type { ProjectRow } from '../../../desktop-db'
import { translator } from './lang'
import os from 'os'
import path from 'path'
import { formatRef, parseRef, resolveProject, resolveProjectSelector, resolveTarget, writtenPath } from './refs'

const t = translator('en')
const row = (id: string, slug: string, name: string, path: string) => ({ id, slug, name, path }) as ProjectRow
const ROWS = [row('p1', 'shop-api', 'Shop API', '/work/shop-api'), row('p2', 'shop-web', 'Shop Web', '/work/shop-web'), row('p3', 'billing', 'Billing', '/work/billing')]

describe('global refs', () => {
  it('formats and parses project-scoped and app-global refs', () => {
    expect(formatRef('chain', '8f3c', 'shop-api')).toBe('chain:shop-api/8f3c')
    expect(formatRef('spec', 142, 'shop-api')).toBe('spec:shop-api/142')
    expect(formatRef('mission', 'c_91')).toBe('mission:c_91')
    expect(parseRef('chain:shop-api/8f3c')).toEqual({ kind: 'chain', project: 'shop-api', id: '8f3c' })
    expect(parseRef('mission:c_91')).toEqual({ kind: 'mission', id: 'c_91' })
    expect(parseRef('inbox:item-7')).toEqual({ kind: 'inbox', id: 'item-7' })
    // Kinds of the retired world are not refs any more.
    for (const value of ['run:shop-api/8f3c', 'delivery:shop-api/d1', 'step:shop-api/k3x', 'intent:shop-api/f1', 'blueprint:b1', 'loop:l1']) expect(parseRef(value), value).toBeNull()
  })

  it('percent-encodes ids that would break the shape', () => {
    const ref = formatRef('attachment', 'docs/a b.png', 'shop-api')
    expect(ref).toBe('attachment:shop-api/docs%2Fa%20b.png')
    expect(parseRef(ref)).toEqual({ kind: 'attachment', project: 'shop-api', id: 'docs/a b.png' })
  })

  it('rejects strings that are not refs', () => {
    for (const value of ['8f3c', 'chain:8f3c', 'chain:shop/a/b', 'unknown:x/1', 'mission:a/b', '', 42]) expect(parseRef(value), String(value)).toBeNull()
    expect(() => formatRef('chain', 'x')).toThrow(/needs a project/)
  })
})

describe('a path as somebody writes it', () => {
  it('starts at their folder with ~, in both ways of writing one, and nowhere else', () => {
    expect(writtenPath('~')).toBe(path.resolve(os.homedir()))
    expect(writtenPath('~/notes/a.md')).toBe(path.join(os.homedir(), 'notes', 'a.md'))
    expect(writtenPath('~\\notes.md')).toBe(path.resolve(`${os.homedir()}\\notes.md`))
    expect(writtenPath('~somebody/a.md')).toBe(path.resolve('~somebody/a.md'))
    expect(writtenPath(path.join(os.homedir(), 'a~b', '~'))).toBe(path.join(os.homedir(), 'a~b', '~'))
  })
})

describe('project resolution', () => {
  it('matches id, slug, project ref, name, path and a unique prefix', () => {
    expect(resolveProjectSelector(ROWS, 'p3', t).id).toBe('p3')
    expect(resolveProjectSelector(ROWS, 'shop-web', t).id).toBe('p2')
    expect(resolveProjectSelector(ROWS, 'project:billing', t).id).toBe('p3')
    expect(resolveProjectSelector(ROWS, 'shop api', t).id).toBe('p1')
    expect(resolveProjectSelector(ROWS, '/work/billing/', t).id).toBe('p3')
    expect(resolveProjectSelector(ROWS, 'bill', t).id).toBe('p3')
  })

  it('returns choices when ambiguous or unknown', () => {
    expect(() => resolveProjectSelector(ROWS, 'shop', t)).toThrow(expect.objectContaining({ code: 'ambiguous', extra: expect.objectContaining({ choices: [expect.objectContaining({ slug: 'shop-api' }), expect.objectContaining({ slug: 'shop-web' })] }) }))
    expect(() => resolveProjectSelector(ROWS, 'nothing', t)).toThrow(expect.objectContaining({ code: 'not_found' }))
  })

  it('prefers the explicit project, then the mission pin, then the session default', () => {
    expect(resolveProject(ROWS, { project: 'billing', pinnedProjectId: 'p1', sessionProjectId: 'p2' }, t)?.id).toBe('p3')
    expect(resolveProject(ROWS, { pinnedProjectId: 'p1', sessionProjectId: 'p2' }, t)?.id).toBe('p1')
    expect(resolveProject(ROWS, { sessionProjectId: 'p2' }, t)?.id).toBe('p2')
    expect(resolveProject(ROWS, {}, t)).toBeNull()
  })
})

describe('resolveTarget', () => {
  const base = { defaultKind: 'chain' as const, label: 'specrails_specs(record)' }

  it('takes the project from a full ref, over every default', () => {
    expect(resolveTarget(ROWS, { ...base, ref: 'chain:billing/r1', sessionProjectId: 'p1' }, t)).toEqual({ kind: 'chain', id: 'r1', project: ROWS[2], ref: 'chain:billing/r1' })
  })

  it('scopes a bare id by project, pin or session default', () => {
    expect(resolveTarget(ROWS, { ...base, ref: 'r1', project: 'shop-web' }, t).ref).toBe('chain:shop-web/r1')
    expect(resolveTarget(ROWS, { ...base, ref: 'r1', sessionProjectId: 'p1' }, t).ref).toBe('chain:shop-api/r1')
    expect(() => resolveTarget(ROWS, { ...base, ref: 'r1' }, t)).toThrow(expect.objectContaining({ code: 'ambiguous' }))
  })

  it('reads kind:id next to a project as that project\'s entity', () => {
    expect(resolveTarget(ROWS, { ...base, defaultKind: 'spec', ref: 'spec:9', project: 'billing' }, t)).toEqual({ kind: 'spec', id: '9', project: ROWS[2], ref: 'spec:billing/9' })
    expect(resolveTarget(ROWS, { ...base, ref: 'chain:r1', sessionProjectId: 'p1' }, t).ref).toBe('chain:shop-api/r1')
    expect(() => resolveTarget(ROWS, { ...base, ref: 'spec:9', project: 'billing' }, t)).toThrow(/takes a chain ref/)
  })

  it('resolves app-global kinds without a project', () => {
    expect(resolveTarget(ROWS, { ...base, defaultKind: 'mission', ref: 'mission:c_1' }, t)).toEqual({ kind: 'mission', id: 'c_1', project: null, ref: 'mission:c_1' })
  })

  it('refuses a wrong kind, a malformed ref and a ref/project disagreement', () => {
    expect(() => resolveTarget(ROWS, { ...base, ref: 'spec:billing/4' }, t)).toThrow(/takes a chain ref/)
    expect(() => resolveTarget(ROWS, { ...base, ref: 'chain:billing' }, t)).toThrow(/not a valid ref\. Refs look like chain:<project>\/<id>/)
    expect(() => resolveTarget(ROWS, { ...base, defaultKind: 'spec', ref: 'spec:9' }, t)).toThrow(/Refs look like spec:<project>\/<id>/)
    expect(() => resolveTarget(ROWS, { ...base, ref: 'chain:billing/r1', project: 'shop-api' }, t)).toThrow(/belongs to billing/)
    expect(() => resolveTarget(ROWS, { ...base }, t)).toThrow(expect.objectContaining({ code: 'invalid_input' }))
    expect(resolveTarget(ROWS, { ...base, kinds: ['chain', 'spec'], ref: 'spec:billing/4' }, t).kind).toBe('spec')
  })
})
