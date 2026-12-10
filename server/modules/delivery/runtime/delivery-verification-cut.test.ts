import { describe, expect, it } from 'vitest'
import { deliveryVerificationCut } from './delivery-verification-cut'

const scope = (nodePath: string, visits = 1, output?: unknown, scopeId = 'root') => ({ nodePath, scopeId, kind: 'x', status: 'succeeded', attemptId: 'a', visits, ...(output === undefined ? {} : { output }) })
const archive = (carried: unknown) => scope('archive', 1, { change: 'c', archived: true, carried, carry: { mode: 'trusted' } })

describe('where a settled run is forked to verify its delivery again', () => {
  it('repeats the verification after the archive when the run made one, at its latest visit', () => {
    expect(deliveryVerificationCut('factory:implement', [scope('verify', 4), scope('archive-carried'), scope('verify-archive', 2)])).toEqual({ fromNodePath: 'verify-archive', scopeId: 'root', visit: 2 })
    expect(deliveryVerificationCut('factory:flow-spec', [scope('check', 3), scope('verify')])).toEqual({ fromNodePath: 'verify', scopeId: 'root', visit: 1 })
    expect(deliveryVerificationCut('factory:flow-spec', [scope('check', 3), scope('verify-configured')])).toMatchObject({ fromNodePath: 'verify-configured' })
  })

  it.each(['factory:implement', 'factory:flow-spec'])('withdraws the carry of a %s run that skipped it, keeping the rest of the archive output', (loopId) => {
    expect(deliveryVerificationCut(loopId, [scope(loopId === 'factory:implement' ? 'verify' : 'check', 2), archive(true), scope('archive-carried')])).toEqual({
      fromNodePath: 'archive-carried', scopeId: 'root', visit: 1, state: { $outputs: { archive: { change: 'c', archived: true, carried: false, carry: { mode: 'trusted' } } } } })
  })

  it('finds nothing to repeat without one, never falling back to the verification before the archive', () => {
    for (const scopes of [undefined, [], [scope('verify', 2)], [archive(true)], [archive(false), scope('archive-carried')], [scope('archive-carried')], [scope('verify-archive', 1, undefined, 'child')], [scope('verify-archive', 0)]]) {
      expect(deliveryVerificationCut('factory:implement', scopes)).toBeNull()
    }
    expect(deliveryVerificationCut('my-loop', [scope('verify'), scope('verify-archive')])).toBeNull()
    expect(deliveryVerificationCut(null, [scope('verify-archive')])).toBeNull()
  })
})
