/**
 * The commands that read a folder with all it has: which folders, and whether they get to one file of them, with what each
 * program has to leave things out. Pure.
 */
import { opensInto } from './globs'

/** A file under one of the folders: its path from there, folder by folder, and the whole of it. */
export interface FileUnder {
  under: readonly string[]
  whole: string
}

export interface Reading {
  /** Which of its words are the folders. */
  folders: number[]
  /** With none, it is the one it runs in. */
  here: boolean
  gets(file: FileUnder): boolean
}

export const LISTS_FILES = new Set(['find', 'fd', 'ls', 'tree'])
export const SEARCHES = new Set(['grep', 'egrep', 'fgrep', 'rg', 'ag'])
export const COPIES = new Set(['cp', 'ditto', 'rsync', 'scp'])

/** The options that take the next word. */
const TAKES: Record<string, RegExp> = {
  grep: /^-[a-zA-Z]*[ABCmefdD]$|^--(?:(?:after-|before-)?context|max-count|regexp|file|include|exclude|exclude-dir|exclude-from|directories|devices|binary-files|label)$/,
  rg: /^-[a-zA-Z]*[ABCmefgtTjMEdr]$|^--(?:(?:after-|before-)?context|max-count|regexp|file|i?glob|type|type-not|type-add|type-clear|threads|max-columns|encoding|replace|max-depth|max-filesize|sort|sortr|ignore-file|pre|pre-glob|engine|colors|color)$/,
  ag: /^-[a-zA-Z]*[ABCGmp]$|^--(?:after|before|context|ignore|ignore-dir|depth|max-count|path-to-ignore|pager|workers|file-search-regex)$/,
  cp: /^-[a-zA-Z]*[St]$|^--(?:suffix|target-directory)$/,
  scp: /^-[a-zA-Z0-9]*[cDFiJloPSX]$/,
  rsync: /^-[a-zA-Z]*[efBTM]$|^--(?:exclude|include|filter|exclude-from|include-from|files-from|rsh|rsync-path|bwlimit|chmod|chown|usermap|groupmap|max-size|min-size|max-delete|timeout|contimeout|port|password-file|log-file|log-file-format|out-format|backup-dir|suffix|compare-dest|copy-dest|link-dest|partial-dir|temp-dir|info|debug|block-size|modify-window|compress-level|skip-compress|remote-option|sockopts|address)$/,
  tar: /^-[a-zA-Z]*[CfTXbK]$|^--(?:directory|file|exclude|exclude-from|files-from|strip-components|transform|use-compress-program|owner|group|mode)$/,
}
/** What a search looks for, when an option gives it. */
const GIVES_PATTERN = /^-[a-zA-Z]*[ef]$|^-[ef]|^--(?:regexp|file)\b|^--files$/

const has = (words: readonly string[], flag: RegExp): boolean => words.some((word) => flag.test(word))
/** The values of an option, `--name value` or `--name=value`. */
function valuesOf(words: readonly string[], option: string, short = ''): string[] {
  const alone = new RegExp(`^(?:--(?:${option})${short && `|-[a-zA-Z]*${short}`})$`), joined = new RegExp(`^(?:--(?:${option})=${short && `|-${short}=?`})(.+)$`, 's')
  return words.flatMap((word, index) => alone.test(words[index - 1] ?? '') ? [word] : joined.exec(word)?.[1] ?? [])
}

/** Whether a pattern of names is one of the folders of a file or the file itself; one with folders is of the whole path. */
function isOf(pattern: string, { under, whole }: FileUnder): boolean {
  const own = pattern.replace(/^(?:\.?\/)+|\/+$/g, '')
  return own.includes('/') ? opensInto(own, whole, '(?:.*/)?') || opensInto(`${own}/*`, whole, '(?:.*/)?') : under.some((name) => opensInto(own, name))
}
const isLast = (pattern: string, file: FileUnder): boolean => pattern.includes('/') ? opensInto(pattern.replace(/^\//, ''), file.whole, '(?:.*/)?') : opensInto(pattern, file.under[file.under.length - 1] ?? '')

/** Whether some filters let a file through: any of them is enough, and `!name` leaves it out. */
export function letThrough(filters: readonly string[], file: FileUnder): boolean {
  if (filters.some((filter) => filter.startsWith('!') && isOf(filter.slice(1), file))) return false
  const wanted = filters.filter((filter) => !filter.startsWith('!'))
  return !wanted.length || wanted.some((filter) => isLast(filter, file))
}

function readsWithFind(words: readonly string[]): Reading {
  // `find [-L] <folders> <tests>`
  const first = words.findIndex((word) => !/^-(?:[EHLPXdsx]+|O\d?|-)$/.test(word)), tests = words.findIndex((word, index) => index >= first && /^(?:-|!$|\($)/.test(word))
  const folders = first === -1 ? [] : words.slice(first, tests === -1 ? undefined : tests).map((_, index) => first + index)
  const depth = Number(words[words.indexOf('-maxdepth') + 1])
  return {
    folders, here: true,
    gets({ under, whole }) {
      if (words.includes('-maxdepth') && under.length > depth) return false
      const last = under.length
      /** A test on the file, or on the first `of` folders on its way. */
      const is = ([test, pattern]: readonly [string, string], of = last): boolean => {
        if (test === 'name') return opensInto(pattern, under[of - 1] ?? '')
        const rest = under.slice(of).reduce((length, name) => length + name.length + 1, 0)
        return opensInto(pattern, whole.slice(0, whole.length - rest)) || opensInto(pattern, `./${under.slice(0, of).join('/')}`)
      }
      const onItsWay = (test: readonly [string, string]): boolean => under.some((_, index) => is(test, index + 1))
      const groups: Array<{ out: boolean; tests: Array<readonly [string, string]> }> = [{ out: false, tests: [] }]
      const wanted: boolean[] = []
      for (const [index, word] of words.entries()) {
        const out = /^(?:!|-not)$/.test(words[index - 1] ?? '')
        const test = /^-i?(name|path|wholename)$/.exec(word)?.[1], pattern = words[index + 1]
        if (word === '(') groups.push({ out, tests: [] })
        else if (word === ')' && groups.length > 1) {
          const group = groups.pop()!
          if (words[index + 1] === '-prune' ? group.tests.some(onItsWay) : group.out && group.tests.some((one) => is(one))) return false
          if (words[index + 1] !== '-prune' && !group.out) wanted.push(...group.tests.map((one) => is(one)))
        } else if (test && pattern !== undefined) {
          const one = [test, pattern] as const
          if (words[index + 2] === '-prune') { if (onItsWay(one)) return false }
          else if (out) { if (is(one)) return false }
          else groups[groups.length - 1]!.tests.push(one)
        }
      }
      wanted.push(...groups.flatMap((group) => group.tests.map((one) => is(one))))
      // All of them have to let it through, unless it says `-o`.
      return has(words, /^-or?$/) ? !wanted.length || wanted.includes(true) : !wanted.includes(false)
    },
  }
}

function readsWithSearch(head: string, words: readonly string[]): Reading | null {
  const grep = head.endsWith('grep'), takes = TAKES[grep ? 'grep' : head]!
  if (grep && !has(words, /^-[a-zA-Z]*[rR]|^--(?:dereference-)?recursive$|^--directories=recurse$/) && !valuesOf(words, 'directories', 'd').includes('recurse')) return null
  const operands = words.flatMap((word, index) => word.startsWith('-') || takes.test(words[index - 1] ?? '') ? [] : [index])
  // The first one is what it looks for, unless an option gave it.
  const folders = head !== 'ag' && has(words, GIVES_PATTERN) ? operands : operands.slice(1)
  const hidden = grep || has(words, head === 'ag' ? /^(?:--hidden|--unrestricted|-[a-zA-Z]*u[a-zA-Z]*)$/ : /^(?:--hidden|--unrestricted|-[a-zA-Z.]*(?:\.|u[a-zA-Z]*u)[a-zA-Z.]*)$/)
  const out = grep ? [...valuesOf(words, 'exclude-dir'), ...valuesOf(words, 'exclude')] : head === 'ag' ? valuesOf(words, 'ignore|ignore-dir') : []
  const types = head === 'rg' ? valuesOf(words, 'type', 't') : []
  const filters = [...(grep ? valuesOf(words, 'include') : head === 'rg' ? valuesOf(words, 'i?glob', 'g') : []), ...out.map((name) => `!${name}`)]
  const depth = head === 'rg' ? valuesOf(words, 'max-depth', 'd')[0] : undefined
  return {
    folders, here: true,
    gets(file) {
      if (!hidden && file.under.some((name) => name.startsWith('.'))) return false
      if (depth !== undefined && file.under.length > Number(depth)) return false
      return letThrough(filters, file) && (!types.length || (types.includes('json') && isLast('*.json', file)))
    },
  }
}

/** `null`: it reads no folder. */
export function readingOf(head: string, words: readonly string[]): Reading | null {
  if (head === 'find') return readsWithFind(words)
  if (SEARCHES.has(head)) return readsWithSearch(head, words)
  const operands = words.flatMap((word, index) => word.startsWith('-') || TAKES[head]?.test(words[index - 1] ?? '') ? [] : [index])
  const out = valuesOf(words, 'exclude')
  const gets = (file: FileUnder): boolean => !out.some((name) => isOf(name, file))
  // With `-t <folder>` it has said where it goes; without it, that is the last one.
  if (COPIES.has(head)) return { folders: head === 'cp' && has(words, /^-[a-zA-Z]*t$|^--target-directory/) ? operands : operands.slice(0, -1), here: false, gets }
  if (head === 'zip') {
    const left = words.findIndex((word) => word === '-x' || word === '--exclude')
    return { folders: left === -1 ? operands : operands.filter((index) => index < left), here: false, gets: (file) => left === -1 || !words.slice(left + 1).some((name) => isOf(name, file)) }
  }
  if (head === 'tar') return /^-?[a-zA-Z]*x/.test(words[0] ?? '') || has(words, /^-[a-zA-Z]*x|^--(?:extract|get)$/) ? null : { folders: operands, here: false, gets }
  return null
}

/** Where `tar` goes for what comes after it: the word that says it, and the folder. */
export function changesFolder(words: readonly string[], index: number): string | null {
  const joined = /^--directory=(.+)$/s.exec(words[index] ?? '')?.[1]
  return joined ?? (/^(?:-[a-zA-Z]*C|--directory)$/.test(words[index - 1] ?? '') || (index === 1 && /^[a-zA-Z]*C$/.test(words[0] ?? '')) ? words[index]! : null)
}
/** What an option leaves out, or where a copy goes: it reads nothing from there. */
export function isLeftOut(words: readonly string[], index: number): boolean {
  return /^--(?:exclude|ignore)[\w-]*=/.test(words[index] ?? '') || /^--(?:exclude|ignore)[\w-]*$/.test(words[index - 1] ?? '')
}
