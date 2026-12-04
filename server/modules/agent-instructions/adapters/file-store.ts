// Per-project instructions file under the project's app data folder:
// <home>/.specrails/projects/<slug>/agent-instructions.md
// Never inside a project repository. Owner-only permissions; atomic replace.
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
  const read = (): StoredAgentInstructions => {
    try {
      const text = fs.readFileSync(file, 'utf-8').replace(/\r\n?/g, '\n').trim()
      if (!text) return { text: '', updatedAt: null }
      return { text, updatedAt: fs.statSync(file).mtime.toISOString() }
    } catch {
      return { text: '', updatedAt: null }
    }
  }
  return {
    file,
    read,
    write(text) {
      if (!text) {
        try { fs.unlinkSync(file) } catch { /* already absent */ }
        return { text: '', updatedAt: null }
      }
      fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
      const tmp = `${file}.${process.pid}.${Date.now()}.tmp`
      fs.writeFileSync(tmp, `${text}\n`, { encoding: 'utf-8', mode: 0o600 })
      fs.renameSync(tmp, file)
      try { fs.chmodSync(file, 0o600) } catch { /* best-effort on platforms without chmod */ }
      return read()
    },
  }
}

/** The project's stored text ('' when unset or unreadable). Cheap: one small read per turn. */
export function readProjectAgentInstructions(slug: string | null | undefined, home?: string): string {
  if (!slug) return ''
  try { return createFileAgentInstructionsStore(slug, home).read().text } catch { return '' }
}
