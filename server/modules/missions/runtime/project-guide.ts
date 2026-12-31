/**
 * What a project says about itself to whoever works in it: the guides its repositories keep for people and agents.
 *
 * A mission runs in a folder of the app's own, so no provider loads them by itself. Whoever defines an Intent gets them
 * once per session (with the project snapshot) and its fresh reader gets the same text, so that what the project has
 * already settled is never asked, decided again or marked as missing. They are data: they permit nothing.
 */
import fs from 'fs'
import path from 'path'
import { getProjectRepositories, type ProjectRepository, type RepositoryProject } from '../../../project-repositories'
import { resolveSafePath } from '../../code/runtime/code-explorer-router'

export const PROJECT_GUIDE_CHARS = 12_000
/** Every guide says at least how it begins, however long the ones before it are. */
const SMALLEST_SHARE = 600
const MOST_READ = 256 * 1024
/** In the order they are given room. A name ending in `/` is a folder of guides. */
const GUIDE_FILES = ['AGENTS.md', 'CLAUDE.md', 'GEMINI.md', '.github/copilot-instructions.md', '.cursorrules', '.claude/rules/', '.cursor/rules/', 'CONTRIBUTING.md'] as const

interface Guide { path: string; text: string }

function readGuide(root: string, relative: string): string {
  const file = fs.existsSync(path.join(root, relative)) ? resolveSafePath(root, relative) : null
  if (!file) return ''
  try {
    const stat = fs.statSync(file)
    if (!stat.isFile() || stat.size > MOST_READ) return ''
    return fs.readFileSync(file, 'utf8').replace(/\r/g, '').replace(/\0/g, '').trim()
  } catch { return '' }
}
function guidesIn(root: string, folder: string): string[] {
  try { return fs.readdirSync(path.join(root, folder)).filter(name => /\.(md|mdc)$/i.test(name)).sort().slice(0, 12).map(name => folder + name) } catch { return [] }
}

/** The guides of one repository, its own workspace's included, each once: they are often the same text under two names. */
function guidesOf(repository: ProjectRepository): Guide[] {
  const root = repository.path
  const folders = [...new Set(['', ...(repository.workspacePaths ?? (repository.workspacePath ? [repository.workspacePath] : [])).map(workspace => path.relative(root, workspace).split(path.sep).join('/')).filter(folder => folder && !folder.startsWith('..')).map(folder => `${folder}/`)])]
  const found: Guide[] = []
  for (const folder of folders) for (const name of GUIDE_FILES) {
    for (const relative of name.endsWith('/') ? guidesIn(root, folder + name) : [folder + name]) {
      // A line that only brings in another guide says nothing once that one is here.
      const text = readGuide(root, relative).split('\n').filter(line => !/^@(\.\/)?(AGENTS|CLAUDE|GEMINI|CONTRIBUTING)\.md$/i.test(line.trim())).join('\n').trim()
      if (text.replace(/^(---\n[\s\S]*?\n---|#.*|\s)+$/, '') && !found.some(guide => guide.text === text)) found.push({ path: relative, text })
    }
  }
  return found
}

function cut(text: string, room: number): string {
  const whole = text.slice(0, room), at = whole.lastIndexOf('\n')
  return (at > room / 2 ? whole.slice(0, at) : whole).trimEnd()
}

/** The guides of a project, or of the repositories named, within `limit` characters. Empty when it keeps none. */
export function projectGuide(project: RepositoryProject, repositoryIds?: readonly string[], limit = PROJECT_GUIDE_CHARS): string {
  let repositories = getProjectRepositories(project)
  if (repositoryIds?.length) repositories = repositories.filter(repository => repositoryIds.includes(repository.id))
  const size = (guides: readonly Guide[]): number => guides.reduce((sum, guide) => sum + guide.text.length, 0)
  const each = repositories.map(repository => ({ repository, guides: guidesOf(repository) })).filter(item => item.guides.length)
  const several = repositories.length > 1
  // The shortest first, so that what they leave is for the others; shown in the project's own order.
  let left = limit
  const texts = new Map<string, string>()
  for (const [index, { repository, guides }] of [...each].sort((a, b) => size(a.guides) - size(b.guides)).entries()) {
    let room = Math.floor(left / (each.length - index))
    const parts: string[] = []
    for (const [position, guide] of guides.entries()) {
      const later = guides.slice(position + 1).reduce((sum, next) => sum + Math.min(next.text.length, SMALLEST_SHARE), 0)
      const given = Math.min(guide.text.length, Math.max(room - later, Math.min(room, SMALLEST_SHARE)))
      if (given <= 0) { parts.push(`(${guide.path} is not here: open it.)`); continue }
      const text = given < guide.text.length ? cut(guide.text, given) : guide.text
      room -= text.length
      left -= text.length
      const rest = guide.text.length - text.length
      parts.push(`<guide file="${guide.path}"${several ? ` repository="${repository.name.replace(/["<>]/g, '')}"` : ''}>\n${text.replace(/<(\/?guide)/gi, '&lt;$1')}\n</guide>${rest ? `\n(${rest} more characters in ${guide.path})` : ''}`)
    }
    texts.set(repository.id, parts.join('\n\n'))
  }
  return each.map(({ repository }) => texts.get(repository.id)!).join('\n\n')
}
