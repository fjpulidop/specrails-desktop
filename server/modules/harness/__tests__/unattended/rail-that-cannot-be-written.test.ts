// What is remembered of one rail, or its record, cannot be written: it belongs to another user, a folder has its name, or the disk
// is full. Its agent was told to begin again at each look, a whole turn each time; and the others were left alone.
import { unattended, type Unattended } from '../../__fixtures__/unattended'
import fs from 'fs'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { specRecordDir } from '../../../specs/runtime/spec-record-store'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('a Spec that cannot be written', () => {
  it.each([['idles', 2], ['fails', 0.05]] as const)('is not told to begin again and again (%s)', async (kind, minutes) => {
    app = await unattended({ places: 1 })
    const id = app.rail(), file = path.join(specRecordDir(app.projects.get('shop')!.env.projectHome, id), 'supervisor.json')
    fs.rmSync(file, { force: true })
    fs.mkdirSync(path.join(file, 'x'), { recursive: true })
    app.engine.answers = () => kind === 'fails' ? { kind, text: 'Execution error: ENOSPC: no space left on device, write', minutes } : { kind, minutes }
    await app.goesBy({ hours: 3 })
    // Six turns that change nothing are what stops any other Spec.
    expect(app.turnsOf(id).length).toBeLessThan(7)
  })

  it('and that the person left half an hour ago leaves the others alone', async () => {
    app = await unattended({ projects: ['shop', 'blog'], places: 2 })
    const asked = app.rail('shop')
    app.engine.answers = ({ text }) => text.includes('How is it going?') ? { kind: 'idles', minutes: 1 } : { kind: 'works', minutes: 20 }
    await app.goesBy({ minutes: 5 })
    app.writes(asked, 'How is it going?')
    const folder = specRecordDir(app.projects.get('shop')!.env.projectHome, asked)
    // It ends what it had in hand, answers them, and they go.
    await app.goesBy({ minutes: 17 })
    app.engine.answers = () => ({ kind: 'works', minutes: 20, delivers: true })
    fs.chmodSync(folder, 0o500)
    try {
      await app.goesBy({ minutes: 40 })
      const others = [app.rail('blog'), app.rail('blog')]
      await app.goesBy({ hours: 1 })
      expect(others.map(id => app.standing(id, 'blog'))).toEqual(['delivered', 'delivered'])
    } finally { fs.chmodSync(folder, 0o700) }
  })
})
