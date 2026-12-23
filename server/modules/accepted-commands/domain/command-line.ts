/** A command as it is shown to whoever says yes to it: where each word ends is seen, and so is what is written not to be. Pure. */

const PLAIN = /^[\w@%+=:,./~^-]+$/
/** Control characters, marks that turn the text round, and spaces that look like others or like nothing: written out. */
const UNSEEN = /[\p{C}\p{Z}\u115F\u1160\u2800\u3164\uFFA0]/gu
const word = (text: string): string => PLAIN.test(text) ? text : JSON.stringify(text).replace(UNSEEN, character => character === ' ' ? ' ' : [...character].map(one => `\\u{${one.codePointAt(0)!.toString(16)}}`).join(''))

export function commandLine({ command, args = [], cwd, env = [] }: { command: string; args?: readonly string[]; cwd?: string; env?: readonly string[] }): string {
  return `${cwd && cwd !== '.' ? `cd ${word(cwd)} && ` : ''}${[command, ...args].map(word).join(' ')}${env.length ? ` [${env.map(word).join(', ')}]` : ''}`
}
