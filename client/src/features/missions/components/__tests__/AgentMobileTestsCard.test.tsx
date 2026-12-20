import { describe, expect, it } from 'vitest'
import { render, screen } from '../../../../test-utils'
import { AgentMobileTestsCard, parseMobileTestsRow } from '../AgentMobileTestsCard'

const row = (over: Record<string, unknown> = {}) => JSON.stringify({
  kind: 'mobile-tests', projectId: 'p1', conversationId: 'c1', runId: 'tests-1', state: 'failed', platforms: ['ios', 'android'], detail: null,
  suites: [
    { kind: 'xctest', platform: 'ios', label: 'XCTest (iOS simulator)', status: 'failed', total: 80, passed: 77, failed: 3, skipped: 0, durationMs: 67000, detail: null,
      failures: [{ name: 'WebRepositoryTests/loadSuccess()', message: 'Caught error: The request timed out.', file: 'WebRepositoryTests.swift', line: 100 }], moreFailures: 2 },
    { kind: 'gradle-unit', platform: 'android', label: 'Android unit tests', status: 'passed', total: 46, passed: 46, failed: 0, skipped: 0, durationMs: 4000, detail: null, failures: [] },
    { kind: 'jest', platform: null, label: 'Jest', status: 'skipped', total: 0, passed: 0, failed: 0, skipped: 0, durationMs: 0, detail: null, failures: [] },
  ],
  ...over,
})

describe('[spec:mobile-app-tests/test-results] app tests card', () => {
  it('parses only test run rows', () => {
    expect(parseMobileTestsRow(row())).toMatchObject({ runId: 'tests-1', state: 'failed', conversationId: 'c1' })
    expect(parseMobileTestsRow(row({ state: 'bogus' }))).toBeNull()
    expect(parseMobileTestsRow('{"kind":"mobile-test-offer"}')).toBeNull()
  })

  it('shows each suite with its counts, and the failures (with file:line) of a failed suite open', () => {
    render(<AgentMobileTestsCard row={parseMobileTestsRow(row())!} />)
    expect(screen.getByText('App tests: 3 of 126 fail')).toBeInTheDocument()
    const suites = screen.getAllByTestId('agent-mobile-tests-suite')
    expect(suites.map((suite) => suite.getAttribute('data-status'))).toEqual(['failed', 'passed', 'skipped'])
    expect(suites[0]).toHaveTextContent('77 of 80')
    expect(suites[0]).toHaveTextContent('3 failed')
    expect(suites[2]).toHaveTextContent('no tests')
    expect(screen.getByTestId('agent-mobile-tests-failure')).toHaveTextContent('WebRepositoryTests.swift:100')
    expect(screen.getByText('2 more failures in the output')).toBeInTheDocument()
  })

  it('says why a run did not run (the agent runs the tests again: the card offers no rerun)', () => {
    render(<AgentMobileTestsCard row={parseMobileTestsRow(row({ state: 'error', suites: [], detail: 'No test suite to run.' }))!} />)
    expect(screen.getByText("The app's tests could not run")).toBeInTheDocument()
    expect(screen.getByText('No test suite to run.')).toBeInTheDocument()
    expect(screen.queryByTestId('agent-mobile-tests-rerun')).toBeNull()
  })
})

describe('[spec:mobile-app-tests/lint-checks] linters on the card', () => {
  it('counts lint errors and warnings apart from tests and marks each issue', () => {
    const lint = JSON.stringify({
      kind: 'mobile-tests', projectId: 'p1', conversationId: 'c1', runId: 'lint-1', state: 'failed', platforms: ['ios'], detail: null,
      suites: [
        { kind: 'swiftlint', platform: 'ios', label: 'SwiftLint', status: 'failed', total: 3, passed: 0, failed: 1, skipped: 0, durationMs: 900, detail: null, issues: { errors: 1, warnings: 2 },
          failures: [{ name: 'force_try', message: 'Force tries should be avoided', file: 'Shop/Cart.swift', line: 52, severity: 'error' }, { name: 'line_length', message: 'Line too long', file: 'Shop/Pay.swift', line: 9, severity: 'warning' }] },
      ],
    })
    render(<AgentMobileTestsCard row={parseMobileTestsRow(lint)!} />)
    expect(screen.getByText('App checks: 1 lint error')).toBeInTheDocument()
    const suite = screen.getByTestId('agent-mobile-tests-suite')
    expect(suite).toHaveTextContent('1 error')
    expect(suite).toHaveTextContent('2 warnings')
    const issues = screen.getAllByTestId('agent-mobile-tests-failure')
    expect(issues[0]).toHaveTextContent('errorforce_try')
    expect(issues[1]).toHaveTextContent('warningline_length')
  })
})
