// The folder of one Spec cannot be written: a full disk, or a permission that somebody changed. The look at the rails ends
// there every time, and no Spec behind it in the line is ever started.
import { unattended, type Unattended } from '../../__fixtures__/unattended'
import fs from 'fs'
import path from 'path'
import { afterEach, describe, expect, it } from 'vitest'
import { specRecordDir } from '../../../specs/runtime/spec-record-store'

let app: Unattended
afterEach(async () => { await app.ends() })

describe('the state of one rail cannot be written', () => {
  it('leaves the others alone', async () => {
    app = await unattended()
    const broken = app.rail(), fine = app.rail(), { env } = app.projects.get('shop')!
    // A folder where the file goes: nothing can be written over it, in any system.
    const file = path.join(specRecordDir(env.projectHome, broken), 'supervisor.json')
    fs.rmSync(file, { force: true })
    fs.mkdirSync(path.join(file, 'x'), { recursive: true })
    await app.goesBy({ hours: 1 })
    expect(app.standing(fine)).toBe('delivered')
  })
})
