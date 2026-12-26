import { describe, expect, it } from 'vitest'
import { automaticTurnAbout } from './automatic-turns'

// The keys as whoever starts each turn writes them.
describe('what a turn that Specrails starts by itself is about', () => {
  it.each([
    ['network:c1:1734516000000:resume:1', 'network'],
    ['auto-continue:s1:t1:limit', 'continued'],
    ['session-renewal:m1', 'session'],
    ['workspace:m1:0', 'workspace'],
    ['intent:7-9:1734516000000', 'intent'],
    ['agree-kept:7:m1', 'agreement'],
    ['spec-live-start:p1:7:2026-12-12T11:53:00.000Z', 'build'],
    ['spec-delivery:p1:7:1734516000000', 'delivery'],
    ['rail:p1:7:start:0::', 'build'],
    ['rail:p1:7:ci:2:c0ffee:2026-12-12T11:53:00.000Z', 'checks'],
    ['resolve:p1:7:checks-failing:c0ffee', 'checks'],
    ['rail:p1:7:conflict:2:c0ffee:', 'merge'],
    ['delivered:p1:7:conflict:c0ffee', 'merge'],
    ['resolve:p1:7:behind:c0ffee', 'merge'],
    ['rail:p1:7:noProgress:4::', 'rail'],
    ['rail:p1:7:stopped:4', 'rail'],
    ['rail-note:c1:20:start', 'rail'],
    ['one-of-a-newer-version:p1:7:start', 'automatic'],
    ['constructor', 'automatic'],
    [undefined, 'automatic'],
  ])('%s', (key, about) => { expect(automaticTurnAbout(key)).toBe(about) })
})
