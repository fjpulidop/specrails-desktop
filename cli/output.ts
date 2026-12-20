


// ---------------------------------------------------------------------------
// ANSI helpers
// ---------------------------------------------------------------------------

export const isTTY = process.stdout.isTTY === true


export function ansi(code: string, text: string): string {
  if (!isTTY) return text
  return `\x1b[${code}m${text}\x1b[0m`
}


export const dim = (t: string) => ansi('2', t)

export const red = (t: string) => ansi('31', t)

export const bold = (t: string) => ansi('1', t)

export const dimCyan = (t: string) => ansi('2;36', t)


export function cliPrefix(): string {
  return dim('[specrails-desktop]')
}


export function cliLog(msg: string): void {
  process.stdout.write(`${cliPrefix()} ${msg}\n`)
}


export function cliError(msg: string): void {
  process.stderr.write(`${cliPrefix()} ${red(`error: ${msg}`)}\n`)
}


export function cliWarn(msg: string): void {
  process.stderr.write(`${cliPrefix()} ${dim(`warning: ${msg}`)}\n`)
}
