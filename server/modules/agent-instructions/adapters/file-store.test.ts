import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { agentInstructionsPath, createFileAgentInstructionsStore, readProjectAgentInstructions } from './file-store'

describe('agent instructions file store', () => {
  let home: string
  beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'agent-instr-')) })
  afterEach(() => fs.rmSync(home, { recursive: true, force: true }))

  it('[spec:project-agent-instructions/instructions-are-stored-outside-repositories] lives in the project app data folder, never in a repository', () => {
    expect(agentInstructionsPath('my-app', home)).toBe(path.join(home, '.specrails', 'projects', 'my-app', 'agent-instructions.md'))
  })

  it('[spec:project-agent-instructions/instructions-are-stored-outside-repositories] refuses unsafe slugs', () => {
    expect(() => agentInstructionsPath('../escape', home)).toThrow(/unsafe/)
    expect(() => agentInstructionsPath('a/b', home)).toThrow(/unsafe/)
    expect(readProjectAgentInstructions('../escape', home)).toBe('')
  })

  it('[spec:project-agent-instructions/instructions-are-stored-outside-repositories] reads empty when unset, writes owner-only, and removes on empty text', () => {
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

  it('[spec:project-agent-instructions/instructions-are-stored-outside-repositories] rejects directory and file links into a repository', () => {
    const store = createFileAgentInstructionsStore('my-app', home)
    const repository = fs.mkdtempSync(path.join(home, 'repository-'))
    const repoFile = path.join(repository, 'agent-instructions.md')
    fs.writeFileSync(repoFile, 'Repository rules')
    const projectDir = path.dirname(store.file)
    fs.mkdirSync(path.dirname(projectDir), { recursive: true })
    fs.symlinkSync(repository, projectDir, 'junction')
    expect(() => store.read()).toThrow('Invalid agent instructions storage directory')
    expect(() => store.write('')).toThrow('Invalid agent instructions storage directory')
    expect(() => store.write('Replacement')).toThrow('Invalid agent instructions storage directory')
    expect(fs.readFileSync(repoFile, 'utf-8')).toBe('Repository rules')
    expect(fs.readdirSync(repository)).toEqual(['agent-instructions.md'])

    fs.unlinkSync(projectDir)
    fs.mkdirSync(projectDir)
    fs.symlinkSync(repoFile, store.file, 'file')
    expect(() => store.read()).toThrow('Invalid agent instructions storage file')
    expect(() => store.write('Replacement')).toThrow('Invalid agent instructions storage file')
    expect(readProjectAgentInstructions('my-app', home)).toBe('')
    expect(fs.readFileSync(repoFile, 'utf-8')).toBe('Repository rules')
  })

  it('[spec:project-agent-instructions/instructions-are-bounded-and-validated] picks up a hand edit (CRLF normalized)', () => {
    const store = createFileAgentInstructionsStore('my-app', home)
    fs.mkdirSync(path.dirname(store.file), { recursive: true })
    fs.writeFileSync(store.file, '  Line one\r\nLine two\r\n')
    expect(store.read().text).toBe('Line one\nLine two')
    expect(readProjectAgentInstructions(null, home)).toBe('')
  })
})
