import fs from 'fs'
import path from 'path'

const COMMAND_RE = /^\/([A-Za-z0-9_:-]+)(?:\s+([\s\S]*))?$/

export function detectSlashCommand(prompt: string): { name: string; args: string } | null {
  const m = COMMAND_RE.exec(prompt.trim())
  if (!m) return null
  return { name: m[1], args: (m[2] ?? '').trim() }
}

export function commandFilePath(cwd: string, name: string): string {
  return path.join(cwd, '.claude', 'commands', ...name.split(':')) + '.md'
}

type SlashResolution =
  | { kind: 'none' }
  | { kind: 'unknown'; name: string }
  | { kind: 'expanded'; name: string; systemTail: string }

export function resolveSlashCommand(cwd: string, prompt: string): SlashResolution {
  const cmd = detectSlashCommand(prompt)
  if (!cmd) return { kind: 'none' }
  const file = commandFilePath(cwd, cmd.name)
  let body: string
  try {
    body = fs.readFileSync(file, 'utf8')
  } catch {
    return { kind: 'unknown', name: cmd.name }
  }
  return { kind: 'expanded', name: cmd.name, systemTail: expandCommand(body, cmd.args) }
}

/** Strips YAML frontmatter and substitutes `$ARGUMENTS`. */
export function expandCommand(body: string, args: string): string {
  let text = body
  if (text.startsWith('---')) {
    const end = text.indexOf('\n---', 3)
    if (end !== -1) text = text.slice(end + 4).replace(/^\r?\n/, '')
  }
  return text.replace(/\$ARGUMENTS/g, args)
}
