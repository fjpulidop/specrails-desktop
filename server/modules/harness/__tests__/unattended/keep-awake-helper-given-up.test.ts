// What keeps the computer awake is a program of the system. When it falls four times in a row Specrails gives up for as long
// as there is work, and the computer sleeps in the middle of the night with rails at work.
import { describe, expect, it } from 'vitest'
import { createPowerController } from '../../../power/application'
import type { KeepAwakeMode } from '../../../power/domain'
import type { InhibitorProcess } from '../../../power/ports'

/** The keep-awake program with a clock of its own. `falls` says whether the one that starts now ends at once. */
function helper(falls: () => boolean, mode: KeepAwakeMode = 'runs') {
  let now = 0, started = 0
  const timers: Array<{ at: number; fn: () => void }> = []
  const power = createPowerController({
    platform: 'darwin', serverPid: 1, mode: () => mode,
    timers: { now: () => now, setTimeout: (fn, ms) => { const timer = { at: now + ms, fn }; timers.push(timer); return timer }, clearTimeout: handle => { const at = timers.indexOf(handle as never); if (at >= 0) timers.splice(at, 1) } },
    spawn: (): InhibitorProcess => { started += 1; const ends = falls(); return { pid: started, stop: () => {}, onExit: listener => { if (ends) timers.push({ at: now, fn: () => listener({ code: 1 } as never) }) } } },
  })
  /** The time goes by, with a rail at work that is looked at every ten seconds. */
  const goesBy = (minutes: number): void => {
    for (const end = now + minutes * 60_000; now < end; now += 1_000) {
      if (now % 10_000 === 0) power.setScope('rail', ['shop/1'])
      for (const due of timers.filter(timer => timer.at <= now)) { timers.splice(timers.indexOf(due), 1); due.fn() }
    }
  }
  return { power, goesBy, get started() { return started } }
}

describe('the program that keeps the computer awake falls again and again', () => {
  it('is tried again some minutes later', () => {
    let falls = true
    const { power, goesBy } = helper(() => falls)
    goesBy(2)
    expect(power.status().state).toBe('failed')
    falls = false
    goesBy(20)
    expect(power.status().state).toBe('held')
  })

  it('and never when the person turned it off', () => {
    const off = helper(() => false, 'off')
    off.goesBy(20)
    expect([off.power.status().state, off.started]).toEqual(['disabled', 0])
  })
})
