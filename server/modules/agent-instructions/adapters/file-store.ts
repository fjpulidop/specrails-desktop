// Per-project instructions file under the project's app data folder:
// <home>/.specrails/projects/<slug>/agent-instructions.md
// Never inside a project repository. Owner-only permissions; atomic replace.
import { randomUUID } from 'node:crypto'
import fs from 'fs'
import path from 'path'
import { resolveSpecrailsHome } from '../../../util/specrails-home'

export const AGENT_INSTRUCTIONS_FILE = 'agent-instructions.md'

export interface StoredAgentInstructions {
  text: string
  /** ISO time of the last change, null when unset. */
  updatedAt: string | null
}

export interface AgentInstructionsStore {
  /** Absolute path of the file (shown to the person; it may not exist). */
  readonly file: string
  read(): StoredAgentInstructions
  /** Empty text removes the file (the project inherits the app-wide instructions). */
  write(text: string): StoredAgentInstructions
}

const SLUG_RE = /^[A-Za-z0-9][A-Za-z0-9._-]*$/

export function agentInstructionsPath(slug: string, home?: string): string {
  if (!SLUG_RE.test(slug) || slug.includes('..')) throw new Error(`unsafe project slug: ${slug}`)
  return path.join(resolveSpecrailsHome(home), '.specrails', 'projects', slug, AGENT_INSTRUCTIONS_FILE)
}

export function createFileAgentInstructionsStore(slug: string, home?: string): AgentInstructionsStore {
  const file = agentInstructionsPath(slug, home)
  const projectDir = path.dirname(file)
  const projectsDir = path.dirname(projectDir)
  const dataDir = path.dirname(projectsDir)

  function checkStorage(create: boolean): void {
    // Check each app-owned component before reaching the next one.
    for (const dir of [dataDir, projectsDir, projectDir]) {
      let entry = fs.lstatSync(dir, { throwIfNoEntry: false })
      if (!entry && create) {
        try { fs.mkdirSync(dir, { mode: 0o700 }) } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'EEXIST') throw error
        }
        entry = fs.lstatSync(dir)
      }
      if (!entry) return
      if (!entry.isDirectory()) throw new Error('Invalid agent instructions storage directory')
    }
    const entry = fs.lstatSync(file, { throwIfNoEntry: false })
    if (entry && !entry.isFile()) throw new Error('Invalid agent instructions storage file')
  }

  const read = (): StoredAgentInstructions => {
    try {
      checkStorage(false)
      const fd = fs.openSync(file, fs.constants.O_RDONLY | (fs.constants.O_NOFOLLOW ?? 0))
      try {
        const text = fs.readFileSync(fd, 'utf-8').replace(/\r\n?/g, '\n').trim()
        return text ? { text, updatedAt: fs.fstatSync(fd).mtime.toISOString() } : { text: '', updatedAt: null }
      } finally {
        fs.closeSync(fd)
      }
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
      return { text: '', updatedAt: null }
    }
  }
  return {
    file,
    read,
    write(text) {
      checkStorage(Boolean(text))
      if (!text) {
        try { fs.unlinkSync(file) } catch (error) {
          if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
        }
        return { text: '', updatedAt: null }
      }
      const tmp = `${file}.${process.pid}.${randomUUID()}.tmp`
      const fd = fs.openSync(tmp, 'wx', 0o600)
      try {
        try { fs.writeFileSync(fd, `${text}\n`, 'utf-8') } finally { fs.closeSync(fd) }
        fs.renameSync(tmp, file)
      } catch (error) {
        try { fs.unlinkSync(tmp) } catch { /* preserve the original failure */ }
        throw error
      }
      return read()
    },
  }
}

/** The project's stored text ('' when unset or unreadable). Cheap: one small read per turn. */
export function readProjectAgentInstructions(slug: string | null | undefined, home?: string): string {
  if (!slug) return ''
  try { return createFileAgentInstructionsStore(slug, home).read().text } catch { return '' }
}
