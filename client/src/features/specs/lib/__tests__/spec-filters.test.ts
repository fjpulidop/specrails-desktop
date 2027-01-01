import { describe, it, expect, beforeEach } from 'vitest'
import { loadSpecFilters, saveSpecFilters, isEmptySpecFilters, type SpecFilters } from '../spec-filters'

const KEY = (p: string) => `specrails-desktop:spec-filters:${p}`

function mk(partial: Partial<SpecFilters> = {}): SpecFilters {
  return { labels: new Set(), ...partial }
}

describe('spec-filters', () => {
  beforeEach(() => {
    localStorage.clear()
  })

  it('returns empty filters when projectId is null', () => {
    const f = loadSpecFilters(null)
    expect(f.labels.size).toBe(0)
  })

  it('returns empty filters when nothing stored', () => {
    const f = loadSpecFilters('p1')
    expect(isEmptySpecFilters(f)).toBe(true)
  })

  it('round-trips labels', () => {
    saveSpecFilters('p1', mk({ labels: new Set(['bug', 'ui']) }))
    const f = loadSpecFilters('p1')
    expect([...f.labels].sort()).toEqual(['bug', 'ui'])
  })

  it('scopes storage per projectId', () => {
    saveSpecFilters('p1', mk({ labels: new Set(['A']) }))
    saveSpecFilters('p2', mk({ labels: new Set(['B']) }))
    expect([...loadSpecFilters('p1').labels]).toEqual(['A'])
    expect([...loadSpecFilters('p2').labels]).toEqual(['B'])
  })

  it('removes the key (and reads as empty) when all filters cleared', () => {
    saveSpecFilters('p1', mk({ labels: new Set(['l']) }))
    expect(localStorage.getItem(KEY('p1'))).not.toBeNull()
    saveSpecFilters('p1', mk())
    expect(localStorage.getItem(KEY('p1'))).toBeNull()
    expect(isEmptySpecFilters(loadSpecFilters('p1'))).toBe(true)
  })

  it('save no-ops when projectId is null', () => {
    saveSpecFilters(null, mk({ labels: new Set(['A']) }))
    expect(localStorage.length).toBe(0)
  })

  it('returns empty on malformed JSON', () => {
    localStorage.setItem(KEY('p1'), '{not json')
    expect(isEmptySpecFilters(loadSpecFilters('p1'))).toBe(true)
  })

  it('returns empty when stored value is not an object', () => {
    localStorage.setItem(KEY('p1'), '"a string"')
    expect(isEmptySpecFilters(loadSpecFilters('p1'))).toBe(true)
  })

  it('ignores labels that are not text, and what an earlier version stored beside them', () => {
    localStorage.setItem(
      KEY('p1'),
      JSON.stringify({ labels: ['ok', 3, null], epic: 'E-1', sprint: 'S-1', jiraStatus: 'Code Review' }),
    )
    const f = loadSpecFilters('p1')
    expect(f).toEqual({ labels: new Set(['ok']) })
  })

  it('survives localStorage throwing on read', () => {
    const orig = Storage.prototype.getItem
    Storage.prototype.getItem = () => {
      throw new Error('denied')
    }
    try {
      expect(isEmptySpecFilters(loadSpecFilters('p1'))).toBe(true)
    } finally {
      Storage.prototype.getItem = orig
    }
  })

  it('survives localStorage throwing on write', () => {
    const orig = Storage.prototype.setItem
    Storage.prototype.setItem = () => {
      throw new Error('quota')
    }
    try {
      expect(() => saveSpecFilters('p1', mk({ labels: new Set(['A']) }))).not.toThrow()
    } finally {
      Storage.prototype.setItem = orig
    }
  })

  it('isEmptySpecFilters reflects the labels', () => {
    expect(isEmptySpecFilters(mk())).toBe(true)
    expect(isEmptySpecFilters(mk({ labels: new Set(['a']) }))).toBe(false)
  })
})
