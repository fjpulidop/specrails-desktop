import fs from 'fs'
import os from 'os'
import path from 'path'
import { describe, expect, it } from 'vitest'
import { archiveCompanionOpenSpecChange } from './companion-openspec-archive'

describe('archiveCompanionOpenSpecChange', () => {
  it('refuses a change name that could escape openspec/changes', async () => {
    await expect(archiveCompanionOpenSpecChange(os.tmpdir(), '../x')).rejects.toThrow(/Invalid OpenSpec change name/)
    await expect(archiveCompanionOpenSpecChange(os.tmpdir(), 'archive')).rejects.toThrow(/Invalid OpenSpec change name/)
  })

  it('does nothing when the change is no longer active', async () => {
    const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'companion-archive-'))
    try {
      await expect(archiveCompanionOpenSpecChange(dir, 'add-thing')).resolves.toBeUndefined()
    } finally {
      fs.rmSync(dir, { recursive: true, force: true })
    }
  })
})
