/**
 * What a value of this computer looks like on its way to another one, and back. Folders are different on every computer
 * and name the person: a path inside the project is told from its root, and one of the person's home as `~`.
 */
import fs from 'fs'
import path from 'path'
import type { Json, JsonObject } from '../domain/contract'
import { sameContent } from '../domain/merge'
import { isObject, own } from './kept-values'

/** From the folder a command runs in to the root it is told from. None for a folder that is somewhere else. */
const wayBack = (cwd: string): string => /^(?:[\\/~]|\w:|\.\.)/.test(cwd) ? '' : cwd.split(/[\\/]+/).filter(step => step && step !== '.').map(() => '..').join('/')
/**
 * Every text inside a value. `key`: the field it is in, or the one of the list it is in. `from`: for the program and the
 * arguments of a command, which are read from its own folder, the way back to the root.
 */
export function eachText(value: Json, change: (text: string, key: string, from: string) => string, key = '', from = ''): Json {
  if (typeof value === 'string') return change(value, key, from)
  if (Array.isArray(value)) return value.map(item => eachText(item, change, key, from))
  if (!isObject(value)) return value
  const back = typeof value.cwd === 'string' ? wayBack(change(value.cwd, 'cwd', '')) : ''
  return Object.fromEntries(Object.entries(value).map(([name, item]) => [name, eachText(item, change, name, name === 'command' || name === 'args' ? back : '')]))
}

const escaped = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
/** Written with either slash, and as the system resolves it (on a Mac, /tmp is /private/tmp). */
function waysOf(folder: string): string[] {
  let real = folder
  try { real = fs.realpathSync(folder) } catch { /* it is not there any more: what names it may be */ }
  return [...new Set([folder, real])].map(way => way.replace(/[\\/]+$/, '')).filter(way => /[\\/]./.test(way))
}

/** `from`: what goes before a path of the project, when the text is not read from its root. */
export type PortablePaths = (text: string, from?: string) => string
/** Takes the folders of this computer out of a text. `roots`: what the paths inside are told from. `home`: the person's folder. */
export function createPortablePaths(roots: readonly string[], home: string): PortablePaths {
  const pattern = (folder: string): string => folder.split(/[\\/]+/).map(escaped).join('[\\\\/]+')
  const folders = [...new Set(roots.flatMap(waysOf))].sort((a, b) => b.length - a.length), homes = waysOf(home)
  const inside = folders.map(pattern), person = homes.map(pattern)
  if (!inside.length && !person.length) return text => text
  const flags = process.platform === 'win32' ? 'gi' : 'g'
  // What follows a folder of Windows is told with `/`, which every system reads. After one of the others, `\\` is part of a name.
  const ofWindows = [...folders, ...homes].filter(folder => !folder.startsWith('/')).map(pattern)
  const written = ofWindows.length ? new RegExp(`(?<![\\w.-])(?:${ofWindows.join('|')})[\\\\/][^\\s'"\`<>|:;,=]*`, flags) : null
  const slashed = (text: string): string => written ? text.replace(written, place => place.replace(/\\+/g, '/')) : text
  // Not in the middle of a longer path, and not the beginning of a longer name (`app` in `app-two`).
  const places = new RegExp(`(?<![\\w.-])(?:(${inside.join('|') || '(?!)'})|(?:${person.join('|') || '(?!)'}))(?:([\\\\/]+)|(?![\\w-]|\\.\\w))`, flags)
  return (text, from = '') => !/[\\/]/.test(text) ? text : slashed(text).replace(places, (whole: string, root: string | undefined, slash: string | undefined, at: number, all: string) => {
    const next = all[at + whole.length]
    if (root === undefined) return slash ? '~/' : '~'
    if (from) return slash ? `${from}/` : from
    return slash && next !== undefined && !/[\s'"`)\],;]/.test(next) ? '' : slash ? './' : '.'
  })
}

/** One text of a command or of anything else, `key` and `from` as `eachText` gives them. */
export function portableText(portable: PortablePaths, text: string, key: string, from: string): string {
  const left = portable(text, from), ours = left !== text
  // The whole text is one path, and everybody names those with `/`: also when there are spaces in it.
  const said = key === 'cwd' || key === 'artifact' || (key === 'command' && ours) ? left.split(path.sep).join('/') : left
  // A program without one is looked for among those of the system.
  return key === 'command' && ours && !said.includes('/') ? `./${said}` : said
}

/** What tells one element of a list from the others when their content is not the same. */
const nameOf = (item: Json): Json | undefined => isObject(item) ? item.id ?? item.criterionId ?? item.repositoryId : undefined
/**
 * What arrives, with this computer's own way of saying whatever has not changed: `travelled` is what `local` looks like
 * when it leaves. What never leaves (a conversation, an attachment) stays where it was.
 */
export function keepingLocal(local: Json | undefined, travelled: Json | undefined, incoming: Json): Json {
  if (local === undefined || travelled === undefined) return incoming
  if (sameContent(travelled, incoming)) return local
  if (isObject(local) && isObject(travelled) && isObject(incoming)) {
    const mine = Object.entries(local).filter(([key]) => !Object.hasOwn(travelled, key) && !Object.hasOwn(incoming, key))
    return Object.fromEntries([...Object.entries(incoming).map(([key, value]) => [key, keepingLocal(own(local, key), own(travelled, key), value)] as const), ...mine]) as JsonObject
  }
  if (!Array.isArray(local) || !Array.isArray(travelled) || !Array.isArray(incoming) || local.length !== travelled.length) return incoming
  return incoming.map(item => {
    const name = nameOf(item), same = travelled.findIndex(other => sameContent(other, item))
    const at = same >= 0 || name === undefined ? same : travelled.findIndex(other => nameOf(other) === name)
    return at < 0 ? item : keepingLocal(local[at], travelled[at], item)
  })
}
