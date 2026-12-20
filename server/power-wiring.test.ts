import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { DbInstance } from './db'
import { initDesktopDb } from './desktop-db'
import { getPowerController, type PowerController } from './modules/power'
import { readPowerHolders, startPowerManagement } from './power-wiring'

let desktopDb: DbInstance

const sources = (missions: string[] = []) => ({ desktopDb, missionTurns: () => missions })

beforeEach(() => { desktopDb = initDesktopDb(':memory:') })
afterEach(() => { vi.restoreAllMocks() })

describe('what keeps the machine awake', () => {
  it('nothing when nothing is active', () => {
    expect(readPowerHolders(sources())).toEqual([])
  })

  it('every mission with work in flight, once each: a Spec on a rail is one of them', () => {
    expect(readPowerHolders(sources(['c1', 'c2', 'c1'])).sort()).toEqual(['mission:c1', 'mission:c2'])
  })

  it('a mission host that is not ready contributes nothing', () => {
    expect(readPowerHolders({ desktopDb, missionTurns: () => { throw new Error('not started') } })).toEqual([])
  })
})

describe('the process wiring', () => {
  it('binds the controller, feeds it at once and unbinds it on dispose', () => {
    const scopes: Array<[string, readonly string[]]> = []
    const controller = { setScope: (scope: string, keys: readonly string[]) => { scopes.push([scope, keys]) }, dispose: vi.fn() } as unknown as PowerController
    const power = startPowerManagement({ ...sources(['c1']), powerSource: () => 'ac' }, { controller })
    expect(getPowerController()).toBe(controller)
    expect(scopes).toEqual([['work', ['mission:c1']]])
    power.dispose()
    expect(controller.dispose).toHaveBeenCalledTimes(1)
    expect(getPowerController()).toBeNull()
  })
})
