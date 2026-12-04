import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { agentInstructionsPath, createFileAgentInstructionsStore, readProjectAgentInstructions } from './file-store'

describe('agent instructions file store', () => {
  let home: string
  beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-instr-')) })
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }))

  it('lives in the project app data folder, never in a repository', () => {
    expect(agentInstructionsPath('my-app', home)).toBe(path.join(home, '.specrails', 'projects', 'my-app', 'agent-instructions.md'))
  })

  it('refuses unsafe slugs', () => {
    expect(() => agentInstructionsPath('../escape', home)).toThrow(/unsafe/)
    expect(() => agentInstructionsPath('a/b', home)).toThrow(/unsafe/)
    expect(readProjectAgentInstructions('../escape', home)).toBe('')
  })

  it('reads empty when unset, writes owner-only, and removes on empty text', () => {
    const store = createFileAgentInstructionsStore('my-app', home)
    expect(store.read()).toEqual({ text: '', updatedAt: null })
    const written = store.write('Prefer small PRs.')
    expect(written.text).toBe('Prefer small PRs.')
    expect(written.updatedAt).toMatch(/^\d{4}-/)
    expect(fs.readFileSync(store.file, 'utf-8')).toBe('Prefer small PRs.\n')
    if (process.platform !== 'win32') expect(fs.statSync(store.file).mode & 0o777).toBe(0o600)
    expect(readProjectAgentInstructions('my-app', home)).toBe('Prefer small PRs.')
    expect(fs.readdirSync(path.dirname(store.file))).toEqual(['agent-instructions.md'])
    expect(store.write('')).toEqual({ text: '', updatedAt: null })
    expect(fs.existsSync(store.file)).toBe(false)
    expect(store.write('')).toEqual({ text: '', updatedAt: null })
  })

  it('picks up a hand edit (CRLF normalized)', () => {
    const store = createFileAgentInstructionsStore('my-app', home)
    fs.mkdirSync(path.dirname(store.file), { recursive: true })
    fs.writeFileSync(store.file, '  Line one\r\nLine two\r\n')
    expect(store.read().text).toBe('Line one\nLine two')
    expect(readProjectAgentInstructions(null, home)).toBe('')
  })
})
