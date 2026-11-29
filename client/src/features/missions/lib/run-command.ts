// A shell command an agent reply offers the person to run (a fenced `bash`/`sh`/`zsh`/`shell`/`console`
// block with exactly one command): the Run button types it into a new terminal of the mission's project.

const SHELL_LANGUAGES = new Set(['bash', 'sh', 'zsh', 'shell', 'console', 'shell-session'])

/**
 * The command of a fenced block, or null when it is not one command a person would run as is: another
 * language, empty, several lines (a script to read, not a button), or a continuation left open.
 */
export function runnableCommand(language: string | null, text: string): string | null {
  if (!language || !SHELL_LANGUAGES.has(language.toLowerCase())) return null
  const lines = text.replace(/\r\n/g, '\n').split('\n').map((line) => line.trim()).filter(Boolean)
  if (lines.length !== 1) return null
  // A pasted prompt (`$ brew install swiftlint`) is not part of the command.
  const command = lines[0]!.replace(/^[$%#]\s+/, '').trim()
  if (!command || command.endsWith('\\') || command.length > 2000) return null
  return command
}

/** A terminal's name for a command: the command itself, shortened. */
export function commandTerminalName(command: string): string {
  return command.length > 60 ? `${command.slice(0, 59)}…` : command
}
