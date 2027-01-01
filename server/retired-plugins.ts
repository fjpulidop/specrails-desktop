/**
 * The plugins an older Specrails had (Serena, Headroom, Tapflow, Jira) left things on this computer: entries in the files
 * an AI provider reads, tools of several gigabytes, a key. The first start without them takes away what Specrails itself
 * put there, and nothing else: a server of the same name that the person wrote, or what they installed on their own, stays,
 * and no repository is written in (the first move of a legacy project takes Serena out of its `.mcp.json`: legacy-migration.ts).
 * What cannot be taken away now is tried again at the next start.
 */
import fs from 'node:fs'
import path from 'node:path'
import type { DbInstance } from './db'
import { listAdapters } from './providers'
import { workspacePathFor } from './workspace-manager'

const DONE_KEY = 'retired_plugins.cleared'
/** Folders and files of `~/.specrails` that only those plugins used. */
const LEFT_BEHIND = ['tools/uv', 'tools/bin', 'tools/tapflow', 'mobile-build', 'mobile-logs', 'jira-secret.key']
/** What only the entry Specrails wrote for Serena says. */
const SERENA_SOURCE = 'git+https://github.com/oraios/serena'
const SERENA_AGENT = '.claude/agents/custom-serena.md'

type Json = Record<string, unknown>
const isObject = (value: unknown): value is Json => !!value && typeof value === 'object' && !Array.isArray(value)

/** A file of its own: a link leads to one of the person's. */
const isOurs = (file: string): boolean => fs.lstatSync(file, { throwIfNoEntry: false })?.isFile() === true

function writeAtomic(file: string, text: string): void {
  const next = `${file}.${process.pid}.tmp`
  try {
    fs.writeFileSync(next, text, { mode: fs.statSync(file).mode })
    fs.renameSync(next, file)
  } catch (error) { fs.rmSync(next, { force: true }); throw error }
}

/** Takes Serena out of a file of MCP servers, when the entry is the one Specrails wrote. */
export function removeSerenaServer(file: string): boolean {
  if (!isOurs(file)) return false
  let content: unknown
  try { content = JSON.parse(fs.readFileSync(file, 'utf8')) } catch { return false } // Not JSON: it is not ours to mend.
  if (!isObject(content) || !isObject(content.mcpServers)) return false
  const entry = content.mcpServers.serena
  if (!isObject(entry) || entry.command !== 'uvx' || !Array.isArray(entry.args) || !entry.args.includes(SERENA_SOURCE)) return false
  delete content.mcpServers.serena
  writeAtomic(file, `${JSON.stringify(content, null, 2)}\n`)
  return true
}

/** Takes out of an instructions file (CLAUDE.md, AGENTS.md) the block Specrails kept in it for Serena. */
function removeSerenaBlock(file: string): void {
  if (!isOurs(file)) return
  const text = fs.readFileSync(file, 'utf8')
  const without = text.replace(/\n*<!-- specrails-(desktop|hub)-managed:serena:start -->[\s\S]*?<!-- specrails-\1-managed:serena:end -->\n*/g, '\n\n')
  if (without === text) return
  const left = without.trim()
  if (left) writeAtomic(file, `${left}\n`)
  else fs.rmSync(file) // Nothing else was ever in it.
}

/** What Serena left in the workspace of a project, the folder its agents work from. */
function clearWorkspace(root: string): void {
  const state = path.join(root, '.specrails', 'plugins')
  const files = listAdapters()
  for (const file of new Set(files.flatMap((adapter) => adapter.projectMcpPath?.(root) ?? []))) removeSerenaServer(file)
  for (const name of new Set(['CLAUDE.md', 'AGENTS.md', ...files.map((adapter) => adapter.instructionsFilename)])) removeSerenaBlock(path.join(root, name))
  const agent = path.join(root, SERENA_AGENT)
  if (isOurs(agent) && fs.readFileSync(agent, 'utf8').includes('auto-installed by Specrails')) fs.rmSync(agent)
  fs.rmSync(state, { recursive: true, force: true })
}

export interface RetiredPluginsInput {
  db: DbInstance
  /** The folder that holds `.specrails`. */
  home: string
  projects: readonly { slug: string }[]
}

/** Runs once per computer, in the background. Never throws. */
export async function clearRetiredPlugins({ db, home, projects }: RetiredPluginsInput): Promise<{ done: boolean; failed: string[] }> {
  const failed: string[] = []
  const attempt = async (what: string, run: () => unknown): Promise<void> => {
    try { await run() } catch (error) {
      failed.push(what)
      console.warn(`[retired-plugins] ${what} could not be cleared:`, error instanceof Error ? error.message : error)
    }
  }
  try {
    if (db.prepare('SELECT 1 FROM desktop_settings WHERE key = ?').get(DONE_KEY)) return { done: true, failed }
    for (const { slug } of projects) await attempt(`the workspace of ${slug}`, () => clearWorkspace(workspacePathFor(slug, home)))
    const base = path.join(home, '.specrails')
    for (const name of LEFT_BEHIND) await attempt(name, () => fs.promises.rm(path.join(base, name), { recursive: true, force: true, maxRetries: 3 }))
    await fs.promises.rmdir(path.join(base, 'tools')).catch(() => undefined) // Only when nothing is left in it.
    db.prepare("DELETE FROM desktop_settings WHERE key IN ('plugins.headroom.state', 'plugins.tapflow.state') OR key LIKE 'tapflow.%'").run()
    if (!failed.length) db.prepare('INSERT OR REPLACE INTO desktop_settings (key, value) VALUES (?, ?)').run(DONE_KEY, '1')
  } catch (error) {
    failed.push('settings')
    console.warn('[retired-plugins] not finished:', error instanceof Error ? error.message : error)
  }
  return { done: failed.length === 0, failed }
}
