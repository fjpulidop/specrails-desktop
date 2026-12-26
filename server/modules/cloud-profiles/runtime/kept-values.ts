/**
 * What another computer decided and this one cannot apply: a setting that only a newer Specrails knows, a provider that
 * is not installed here, a command of a repository this computer does not have. It is remembered beside what this computer
 * has in its place, so what is read here goes on saying it and publishing does not erase it for everybody. Once the person
 * changes here what stands in its place, theirs is what counts.
 */
import type { Json, JsonObject } from '../domain/contract'
import { sameContent } from '../domain/merge'

/** `value` absent: the others have nothing there. `here` absent: this computer has nothing there. */
export interface KeptValue { path: string[]; value?: Json; here?: Json }

export const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value)
export const own = (value: Json | undefined, key: string): Json | undefined => isObject(value) && Object.hasOwn(value, key) ? value[key] : undefined
export const without = (value: JsonObject, keys: readonly string[]): JsonObject => Object.fromEntries(Object.entries(value).filter(([key]) => !keys.includes(key)))

/** Every place where `here` does not say what `wanted` says. `inside`: the objects whose fields stand each on its own; any other is one value. */
export function keptValues(wanted: JsonObject, here: JsonObject, inside: (path: string[]) => boolean, path: string[] = []): KeptValue[] {
  return [...new Set([...Object.keys(wanted), ...Object.keys(here)])].flatMap(key => {
    const place = [...path, key], value = own(wanted, key), mine = own(here, key)
    if (sameContent(value, mine)) return []
    if (inside(place) && (isObject(value) || isObject(mine)) && [value, mine].every(side => side === undefined || isObject(side))) return keptValues((value ?? {}) as JsonObject, (mine ?? {}) as JsonObject, inside, place)
    return [{ path: place, ...(value !== undefined ? { value } : {}), ...(mine !== undefined ? { here: mine } : {}) }]
  })
}

function put(content: JsonObject, [step, ...rest]: string[], value: Json | undefined): JsonObject {
  const { [step!]: before, ...others } = content
  const after = rest.length ? put(isObject(before) ? before : {}, rest, value) : value
  // An object that is left with nothing is one that nobody has set.
  return after === undefined || (rest.length && value === undefined && !Object.keys(after as JsonObject).length) ? others : { ...others, [step!]: after }
}
/** What this computer has, with what it could not apply in its place. */
export function withKept(here: JsonObject, kept: readonly KeptValue[]): JsonObject {
  return kept.reduce((content, { path, value, here: before }) => sameContent(path.reduce<Json | undefined>(own, content), before) ? put(content, path, value) : content, here)
}
