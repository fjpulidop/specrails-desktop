import { describe, expect, it } from 'vitest'
import { render, screen } from '@testing-library/react'
import { parsePolicyDeniedRow } from '../policy-denial'
import { PolicyDeniedNotice } from '../PolicyDeniedNotice'

describe('policy denial rows', () => {
  it('parses the mission system row', () => {
    expect(parsePolicyDeniedRow(JSON.stringify({ kind: 'policy-denied', rule: 'secret-access', reason: 'No.', tool: 'Read' }))).toEqual({ rule: 'secret-access', reason: 'No.', tool: 'Read' })
    expect(parsePolicyDeniedRow(JSON.stringify({ kind: 'run-failure' }))).toBeNull()
    expect(parsePolicyDeniedRow('not json')).toBeNull()
  })

  it('renders what was blocked and why', () => {
    render(<PolicyDeniedNotice denial={{ rule: 'git-push-protected', reason: 'Pushing to the integration branch "main" is not allowed.', tool: 'Bash' }} />)
    expect(screen.getByRole('note', { name: 'Blocked by Specrails policy' })).toBeInTheDocument()
    expect(screen.getByText(/Push to the integration branch/)).toBeInTheDocument()
    expect(screen.getByText(/"main" is not allowed/)).toBeInTheDocument()
  })
})
