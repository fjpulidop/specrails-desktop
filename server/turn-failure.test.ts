// Those of the engines are the words that their installed programs hold.
import { describe, expect, it } from 'vitest'
import { passingFailure, turnFailed } from './turn-failure'

describe('why a turn failed', () => {
  it.each([
    ["You've hit your weekly limit", 'quota'],
    ["You've reached your Opus limit for this week.", 'quota'],
    ["You've hit your monthly spend limit · /usage-credits to raise it", 'quota'],
    ["You're out of usage credits. Run /usage-credits to keep using Claude Code", 'quota'],
    ['Credit balance is too low', 'quota'],
    ["API Error: Can't reach the API server — check your internet or DNS (ENOTFOUND)", 'network'],
    ['API Error: 529 {"type":"error","error":{"type":"overloaded_error","message":"Overloaded"}}', 'provider'],
    ['No provider activity before the inactivity limit', 'provider'],
    ['Selected model is at capacity. Please try a different model.', 'provider'],
    ['Failed to authenticate. API Error: 401 {"type":"error","error":{"type":"authentication_error","message":"OAuth token has expired. Please run /login"}}', 'signin'],
    ['Login expired · Please run /login', 'signin'],
    ['Session expired. Please run /login to sign in again.', 'signin'],
    ['Your access token could not be refreshed because your refresh token has expired. Please log out and sign in again.', 'signin'],
    ['Your authentication session could not be refreshed automatically. Please log out and sign in again.', 'signin'],
    // A session that is there and cannot be read or renewed. Core hides the word after `token:`, whatever it is.
    ["Failed to refresh OAuth token: can't save to the Keychain. If locked, run `security unlock-keychain`. If sandboxed, use `claude setup-token`. Otherwise, retry, then `claude auth login`", 'signin'],
    ["Failed to refresh OAuth token: [REDACTED]'t save to the Keychain. If locked, run `security unlock-keychain`.", 'signin'],
    ["Nothing was sent: can't read the Mac keychain. Run security unlock-keychain in another terminal, then send again.", 'signin'],
    ['Failed to refresh OAuth token: [REDACTED] Claude Code process is refreshing it or exited mid-refresh. This is usually transient; retry in a minute.', 'provider'],
    // What does not pass, or nobody recognises.
    ['Failed to refresh OAuth token: the disk that holds the Claude Code config directory is full.', null],
    ['A tool call produced no provider activity before the tool inactivity limit', null],
    ['Prompt is too long', null],
    ['Something nobody has written down', null],
    ['', null],
  ])('%s', (error, why) => { expect(passingFailure({ error })).toBe(why) })

  it('is its engine when Core refused before any turn began, whatever was said', () => {
    for (const code of ['driver_unavailable', 'host_degraded', 'protocol_mismatch', 'journal_locked', 'flow_sessions_unavailable', 'not_started']) expect(passingFailure({ error: 'x', code })).toBe('engine')
    expect(passingFailure({ error: 'x', code: 'session_not_found' })).toBeNull()
  })

  it('is kept with what was said, in one line of 200 characters', () => {
    expect(turnFailed({ error: '  Login expired\n\n · Please run /login  ' })).toEqual({ why: 'signin', said: 'Login expired · Please run /login' })
    expect(turnFailed({ error: 'x'.repeat(500) }, 'engine')).toEqual({ why: 'engine', said: 'x'.repeat(200) })
    expect(turnFailed({})).toEqual({ why: null, said: '' })
  })

  it.each([
    [{ kind: 'limit' }, 'API Error: Request rejected (429)', 'quota'],
    [{ kind: 'signed_out' }, 'unexpected status 401 Unauthorized: Missing bearer', 'signin'],
    [{ kind: 'not_installed' }, 'The agent did not start this turn (crashed).', 'engine'],
    [{ kind: 'not_started' }, 'The agent did not start this turn (crashed).', 'engine'],
    // It says nothing of whether it would go well another time, whatever else was said.
    [{ kind: 'exited' }, "You've hit your weekly limit", null],
    [{ kind: 'refused' }, 'API Error: 529 Overloaded', null],
    [{ kind: 'provider_unavailable', network: false }, 'x', 'provider'],
    [{ kind: 'provider_unavailable', network: true }, 'x', 'network'],
    // One that is not known yet is read from the words, as the ones of a Core that types nothing.
    [{ kind: 'something_new' }, 'Login expired · Please run /login', 'signin'],
    [{ kind: 'something_new' }, 'x', null],
  ])('is what Core types: %j', (failure, error, why) => {
    expect(passingFailure({ failure, error })).toBe(why)
  })

  it('is what Core types of its engine, when it does', () => {
    expect(passingFailure({ error: 'Could not start codex', code: 'driver_unavailable', failure: { kind: 'signed_out' } })).toBe('signin')
  })
})
