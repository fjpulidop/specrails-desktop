import React from 'react'
import { describe, it, expect, vi } from 'vitest'
import { render, screen, fireEvent } from '../../../../test-utils'
import { hashLabelToTone } from '../SpecLabelFilterStrip'
import type { LocalTicket } from '../../../../types'

function ticket(id: number, labels: string[]): LocalTicket {
  return {
    id,
    title: `t${id}`,
    description: '',
    status: 'todo',
    priority: 'medium',
    labels,
    assignee: null,
    prerequisites: [],
    metadata: {},
    created_at: '2024-01-01T00:00:00Z',
    updated_at: '2024-01-01T00:00:00Z',
    created_by: 'tester',
    source: 'manual',
  }
}

describe('SpecLabelFilterStrip', () => {
  it('hash determinism: same label always maps to same tone', () => {
    const a = hashLabelToTone('auth')
    const b = hashLabelToTone('auth')
    const c = hashLabelToTone('AUTH')
    expect(a).toBe(b)
    expect(a).toBe(c)
  })

  it('hash output is one of the six accent tones', () => {
    const allowed = new Set([
      'accent-primary',
      'accent-info',
      'accent-success',
      'accent-secondary',
      'accent-warning',
      'accent-highlight',
    ])
    for (const l of ['auth', 'api', 'ui', 'perf', 'docs', 'infra', 'tests', 'a', 'b', '']) {
      expect(allowed.has(hashLabelToTone(l))).toBe(true)
    }
  })
})
