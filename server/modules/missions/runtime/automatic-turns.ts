/**
 * What a turn that Specrails starts by itself is about. It only reads, so a page takes it too: the window and the phone
 * name them alike, each with its own words (`agent:automaticTurn` in the window).
 */
export type AutomaticTurn = 'network' | 'continued' | 'session' | 'workspace' | 'intent' | 'agreement' | 'build' | 'delivery' | 'checks' | 'merge' | 'rail' | 'automatic'

/** By the name its key begins with (`startAutomaticTurn`). `auto-continue` only in conversations from before. */
const NAMED: ReadonlyMap<string, AutomaticTurn> = new Map([
  ['network', 'network'], ['auto-continue', 'continued'], ['session-renewal', 'session'], ['workspace', 'workspace'],
  ['intent', 'intent'], ['agree-kept', 'agreement'], ['spec-live-start', 'build'], ['spec-delivery', 'delivery'],
  ['rail', 'rail'], ['rail-note', 'rail'],
])
/** `<name>:<project>:<Spec>:<reason>:…`: what is said of a build and of its pull request, on a rail or not. */
const GIVES_ITS_REASON: ReadonlySet<string> = new Set(['rail', 'delivered', 'resolve'])
const REASONED: ReadonlyMap<string, AutomaticTurn> = new Map([
  ['start', 'build'], ['ci', 'checks'], ['checks-failing', 'checks'], ['conflict', 'merge'], ['behind', 'merge'],
])

/** `key`: the one that the turn was started with, which is the id of its first reference. */
export function automaticTurnAbout(key: unknown): AutomaticTurn {
  const [name, , , reason] = String(key).split(':')
  return (GIVES_ITS_REASON.has(name) && REASONED.get(reason)) || NAMED.get(name) || 'automatic'
}
